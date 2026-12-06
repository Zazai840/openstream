#!/usr/bin/env node
// Saves one dated snapshot of a repository's GitHub traffic and public activity.
//
// GitHub keeps traffic for only 14 days and gives uniques per day, never per
// week, so the launch is scored from snapshots saved daily rather than from one
// late reading. Each snapshot stores the raw API answers (trimmed of avatar and
// URL noise) so a later reader can re-derive every number.
//
//   node scripts/launch/traffic.js snapshot [--repo owner/name] [--out dir]
//   node scripts/launch/traffic.js in-window            exit 0 inside the capture window
//
// The post date comes from LAUNCH_POST_DATE (a repository variable in the
// workflow) or, locally, from launch.json in the launch folder, which is kept
// out of git: OPENSTREAM_LAUNCH_DIR, default ~/openstream-launch.
//
// The traffic endpoints need push access, so `gh` must be signed in as the owner
// (or hold a token with that access; see the launch folder's README).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const DAY_MS = 86_400_000;

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

// The post day is day 1. Capture runs from 5 days before it to 16 days after:
// GitHub's traffic reading lags about two days, so day 14's bucket (post + 13)
// only shows up around post + 15, and one more day covers a late reading.
function captureWindow(postDate) {
  // V8 parses loose text such as "12 JanuaryT00:00:00Z", so check the shape first.
  const post = /^\d{4}-\d{2}-\d{2}$/.test(postDate) ? Date.parse(`${postDate}T00:00:00Z`) : NaN;
  if (Number.isNaN(post)) throw new Error(`postDate must be YYYY-MM-DD, got ${postDate}`);
  return { start: isoDay(new Date(post - 5 * DAY_MS)), end: isoDay(new Date(post + 16 * DAY_MS)) };
}

function inCaptureWindow(postDate, today) {
  if (!postDate) return false;
  const { start, end } = captureWindow(postDate);
  return today >= start && today <= end;
}

function gh(args) {
  return JSON.parse(execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }) || "null");
}

function ghPaged(endpoint, extra = []) {
  // --paginate with --slurp wraps each page in an array; flatten to one list.
  const pages = JSON.parse(
    execFileSync("gh", ["api", "--paginate", "--slurp", ...extra, endpoint], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }) || "[]",
  );
  return pages.flat();
}

function readDiscussions(owner, name) {
  const query = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){discussions(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{number createdAt category{name} author{login} authorAssociation}}}}`;
  const out = [];
  let after = null;
  for (;;) {
    const args = ["graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`];
    if (after) args.push("-f", `after=${after}`);
    const { repository } = gh(args).data;
    for (const d of repository.discussions.nodes) {
      out.push({ number: d.number, created_at: d.createdAt, category: d.category.name, author: d.author && d.author.login, author_association: d.authorAssociation });
    }
    if (!repository.discussions.pageInfo.hasNextPage) return out;
    after = repository.discussions.pageInfo.endCursor;
  }
}

function snapshot(repo, now = new Date()) {
  const [owner, name] = repo.split("/");
  const base = `repos/${repo}`;
  const info = gh([base]);
  const snap = {
    captured_at: now.toISOString(),
    repo,
    info: {
      stargazers_count: info.stargazers_count,
      forks_count: info.forks_count,
      open_issues_count: info.open_issues_count,
      has_issues: info.has_issues,
      has_discussions: info.has_discussions,
      fork: info.fork,
      topics: info.topics,
    },
    views: gh([`${base}/traffic/views`]),
    clones: gh([`${base}/traffic/clones`]),
    referrers: gh([`${base}/traffic/popular/referrers`]),
    paths: gh([`${base}/traffic/popular/paths`]),
    stargazers: ghPaged(`${base}/stargazers?per_page=100`, ["-H", "Accept: application/vnd.github.star+json"]).map((s) => ({
      login: s.user.login,
      starred_at: s.starred_at,
    })),
    forks: ghPaged(`${base}/forks?per_page=100`).map((f) => ({ full_name: f.full_name, created_at: f.created_at })),
    // The issues endpoint also lists pull requests; the marker field tells them apart.
    issues: ghPaged(`${base}/issues?state=all&per_page=100`).map((i) => ({
      number: i.number,
      created_at: i.created_at,
      author: i.user && i.user.login,
      author_association: i.author_association,
      pull_request: Boolean(i.pull_request),
    })),
    discussions: info.has_discussions ? readDiscussions(owner, name) : [],
    releases: ghPaged(`${base}/releases?per_page=100`).map((r) => ({
      tag: r.tag_name,
      assets: r.assets.map((a) => ({ name: a.name, download_count: a.download_count })),
    })),
  };
  return snap;
}

function saveSnapshot(snap, outDir) {
  const dir = path.join(outDir, snap.repo.replace("/", "_"));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${snap.captured_at.slice(0, 10)}.json`);
  fs.writeFileSync(file, `${JSON.stringify(snap, null, 1)}\n`);
  return file;
}

function arg(argv, flag, fallback) {
  const i = argv.indexOf(flag);
  return i === -1 ? fallback : argv[i + 1];
}

function main(argv) {
  const [cmd] = argv;
  const launchDir = process.env.OPENSTREAM_LAUNCH_DIR || path.join(os.homedir(), "openstream-launch");
  if (cmd === "in-window") {
    const configFile = path.join(launchDir, "launch.json");
    const postDate = process.env.LAUNCH_POST_DATE || (fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, "utf8")).postDate : null);
    const today = isoDay(new Date());
    const inside = inCaptureWindow(postDate, today);
    console.log(inside ? `in window (post ${postDate})` : `outside window (post ${postDate || "not set"}, today ${today})`);
    process.exit(inside ? 0 : 1);
  }
  if (cmd === "snapshot") {
    const repo = arg(argv, "--repo", "Zazai840/openstream");
    const file = saveSnapshot(snapshot(repo), arg(argv, "--out", path.join(launchDir, "data")));
    console.log(`saved ${file}`);
    return;
  }
  console.error("usage: traffic.js snapshot [--repo owner/name] [--out dir] | in-window");
  process.exit(2);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { captureWindow, inCaptureWindow, snapshot, saveSnapshot };
