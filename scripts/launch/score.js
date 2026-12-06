#!/usr/bin/env node
// Scores the Show HN prediction in launch.json against the daily
// snapshots that scripts/launch/traffic.js saved.
//
//   node scripts/launch/score.js --day 7 [--points N | --hn-id ID]
//   node scripts/launch/score.js --day 14
//
// Reads launch.json and the snapshots from the launch folder, which is kept out
// of git: OPENSTREAM_LAUNCH_DIR, default ~/openstream-launch (snapshots in data/).
//
// Conventions, so two readers get one answer:
//  - GitHub's reading lags about two days, so each score refuses until a snapshot
//    holds the traffic bucket for the window's last day.
//  - Day 1 is the post date (UTC). Days 1-7 are post..post+6, days 8-14 post+7..post+13.
//  - "Visitors" and "cloners" are the sum of GitHub's daily uniques. A person who
//    returns on another day counts again, so the sum is an upper bound.
//  - Daily buckets are merged across every snapshot; where two snapshots cover
//    the same day, the later one wins, because a bucket can still change until
//    GitHub's reading catches up, about two days. One missing snapshot therefore costs nothing while a neighbour holds
//    the same days.
//  - Own clones count. CI and crew clones inflated the pre-launch baseline, so
//    keep pushes and pull requests quiet during the window.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DAY_MS = 86_400_000;

function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

// Finds <owner_repo>/<date>.json at any depth: `gh run download` puts each
// workflow artifact in a folder of its own (data/launch-traffic-<run>/...),
// while a manual snapshot lands directly in data/.
function loadSnapshots(dataDir, repo) {
  const slug = repo.replace("/", "_");
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (path.basename(dir) === slug && /^\d{4}-\d{2}-\d{2}\.json$/.test(entry.name)) found.push(JSON.parse(fs.readFileSync(full, "utf8")));
    }
  };
  walk(dataDir);
  return found.sort((a, b) => a.captured_at.localeCompare(b.captured_at));
}

function mergeDaily(snapshots, kind) {
  const days = new Map();
  for (const snap of snapshots) {
    for (const row of snap[kind][kind]) days.set(row.timestamp.slice(0, 10), { count: row.count, uniques: row.uniques });
  }
  return days;
}

function sumUniques(days, from, to) {
  let total = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) total += (days.get(d) || { uniques: 0 }).uniques;
  return total;
}

function isOutsider(login, team) {
  return Boolean(login) && !team.includes(login) && !login.endsWith("[bot]");
}

function countOutsideIssues(snap, from, to, team) {
  const inWindow = (iso) => iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;
  const issues = snap.issues.filter((i) => !i.pull_request && inWindow(i.created_at) && isOutsider(i.author, team));
  const discussions = snap.discussions.filter((d) => inWindow(d.created_at) && isOutsider(d.author, team));
  return issues.length + discussions.length;
}

function countStars(snap, from, to) {
  return snap.stargazers.filter((s) => s.starred_at.slice(0, 10) >= from && s.starred_at.slice(0, 10) <= to).length;
}

// GitHub lists only the top 10 paths over a rolling 14 days, so a missing path
// means "not in the top 10", which is not the same as zero visits.
function itWorkedCount(snap, itWorkedPath) {
  const row = snap.paths.find((p) => p.path === itWorkedPath);
  return row ? row.count : null;
}

// GitHub's reading lags about two days, so a snapshot taken on day 8 may not hold
// day 7's bucket yet. Zero days are listed as zero rows, so a missing bucket
// means "not reported yet", never "no traffic".
function requireDay(snapshots, day, label) {
  const have = (kind) => mergeDaily(snapshots, kind).has(day);
  if (!have("views") || !have("clones")) throw new Error(`${label} is not complete yet: no snapshot holds GitHub's traffic bucket for ${day}`);
}

function firstSnapshotOnOrAfter(snapshots, date) {
  return snapshots.find((s) => s.captured_at.slice(0, 10) >= date);
}

function pass(actual, target) {
  return { actual, target, met: actual >= target };
}

function scoreDay7({ config, snapshots, points }) {
  const post = config.postDate;
  const from = post;
  const to = addDays(post, 6);
  const snap = firstSnapshotOnOrAfter(snapshots, addDays(post, 7));
  if (!snap) throw new Error(`no snapshot captured on or after ${addDays(post, 7)}: day 7 is not complete yet`);
  requireDay(snapshots, to, "day 7");
  const t = config.targets.days1to7;
  const visitors = sumUniques(mergeDaily(snapshots, "views"), from, to);
  const cloners = sumUniques(mergeDaily(snapshots, "clones"), from, to);
  const rows = {
    visitors: pass(visitors, t.visitors),
    cloners: pass(cloners, t.cloners),
    stars: pass(countStars(snap, from, to), t.stars),
    outsideIssues: pass(countOutsideIssues(snap, from, to, config.team), t.outsideIssues),
  };
  return { window: [from, to], snapshot: snap.captured_at, rows, verdict: verdict(config, points, visitors, cloners) };
}

function verdict(config, points, visitors, cloners) {
  const w = config.wrongIf;
  const findings = [];
  if (points > w.installWall.minPoints && visitors > 0 && cloners / visitors < w.installWall.maxClonerShare) {
    findings.push(`WRONG: the post passed ${w.installWall.minPoints} points but cloners are under ${w.installWall.maxClonerShare * 100}% of visitors. Install is the wall; the next work is friction, not more channels.`);
  }
  if (points < w.wrongAngle.maxPoints && visitors < w.wrongAngle.maxVisitors) {
    findings.push(`WRONG: under ${w.wrongAngle.maxPoints} points and under ${w.wrongAngle.maxVisitors} visitors. The angle is wrong; try once with privacy and no subscription, then stop posting.`);
  }
  return findings;
}

function scoreDay14({ config, snapshots, itWorkedPath }) {
  const post = config.postDate;
  const from = addDays(post, 7);
  const to = addDays(post, 13);
  const end = firstSnapshotOnOrAfter(snapshots, addDays(post, 14));
  if (!end) throw new Error(`no snapshot captured on or after ${addDays(post, 14)}: day 14 is not complete yet`);
  requireDay(snapshots, to, "day 14");
  const mid = firstSnapshotOnOrAfter(snapshots, addDays(post, 7));
  const t = config.targets.days8to14;
  // GitHub's popular-paths count is a rolling 14 days, so days 8-14 are the
  // growth between the day-7 and day-14 readings.
  const atEnd = itWorkedCount(end, itWorkedPath);
  const atMid = mid && mid !== end ? itWorkedCount(mid, itWorkedPath) : 0;
  const visits = atEnd === null || atMid === null || atEnd < atMid ? null : atEnd - atMid;
  return {
    window: [from, to],
    snapshot: end.captured_at,
    rows: {
      cloners: pass(sumUniques(mergeDaily(snapshots, "clones"), from, to), t.cloners),
      itWorkedVisits: visits === null ? { actual: null, target: t.itWorkedVisits, met: null } : pass(visits, t.itWorkedVisits),
    },
  };
}

function render(title, result, baselinePerWeek) {
  const lines = [`## ${title}`, "", `Window ${result.window[0]} to ${result.window[1]}, snapshot ${result.snapshot}.`, "", "| Measure | Actual | Target | Met |", "|---|---|---|---|"];
  for (const [name, r] of Object.entries(result.rows)) lines.push(r.met === null ? `| ${name} | not measurable (the link left GitHub's top 10 paths) | ${r.target} | n/a |` : `| ${name} | ${r.actual} | ${r.target} | ${r.met ? "yes" : "no"} |`);
  if (result.verdict) {
    lines.push("", `Baseline before launch, per week: ${JSON.stringify(baselinePerWeek)}.`, "");
    lines.push(...(result.verdict.length ? result.verdict : ["Neither wrong-if condition holds."]));
  }
  return lines.join("\n");
}

async function hnPoints(id) {
  const res = await fetch(`https://hn.algolia.com/api/v1/items/${id}`);
  if (!res.ok) throw new Error(`HN lookup failed: ${res.status}`);
  return (await res.json()).points;
}

async function main(argv) {
  const get = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const root = path.join(__dirname, "..", "..");
  const launchDir = process.env.OPENSTREAM_LAUNCH_DIR || path.join(os.homedir(), "openstream-launch");
  const config = JSON.parse(fs.readFileSync(path.join(launchDir, "launch.json"), "utf8"));
  if (!config.postDate) throw new Error("launch.json has no postDate yet");
  const snapshots = loadSnapshots(get("--data") || path.join(launchDir, "data"), config.repo);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const itWorkedPath = new URL(pkg.itWorkedUrl).pathname;
  const day = get("--day");
  if (day === "7") {
    const points = get("--points") !== undefined ? Number(get("--points")) : await hnPoints(get("--hn-id") || config.hnItemId);
    console.log(render("Day 7: days 1 to 7", scoreDay7({ config, snapshots, points }), config.baselinePerWeek));
  } else if (day === "14") {
    console.log(render("Day 14: days 8 to 14", scoreDay14({ config, snapshots, itWorkedPath }), config.baselinePerWeek));
  } else {
    throw new Error("pass --day 7 or --day 14");
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}

module.exports = { loadSnapshots, addDays, mergeDaily, sumUniques, countOutsideIssues, countStars, scoreDay7, scoreDay14, verdict };
