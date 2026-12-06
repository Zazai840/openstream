const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadSnapshots, mergeDaily, sumUniques, countStars, countOutsideIssues, scoreDay7, scoreDay14, verdict } = require("./score");

// An invented reading in GitHub's shape. Real exports stay in the local launch
// folder, out of git.
const day = (timestamp, count, uniques) => ({ timestamp: `${timestamp}T00:00:00Z`, count, uniques });
const fork = {
  captured_at: "2027-01-20T05:17:00Z",
  views: { views: [day("2027-01-12", 400, 120), day("2027-01-13", 300, 90), day("2027-01-15", 50, 20), day("2027-01-18", 20, 10), day("2027-01-19", 5, 4), day("2027-01-20", 0, 0)] },
  clones: { clones: [day("2027-01-12", 30, 15), day("2027-01-14", 20, 10), day("2027-01-17", 9, 5), day("2027-01-18", 0, 0), day("2027-01-19", 8, 7), day("2027-01-20", 0, 0)] },
  stargazers: [
    { login: "star-a", starred_at: "2027-01-13T10:00:00Z" },
    { login: "star-b", starred_at: "2027-01-13T11:00:00Z" },
    { login: "star-c", starred_at: "2027-01-18T23:59:00Z" },
    { login: "star-d", starred_at: "2027-01-19T00:01:00Z" },
  ],
  issues: [],
  discussions: [],
};
const config = {
  team: ["Zazai840", "Nabzx"],
  targets: { days1to7: { visitors: 1000, cloners: 60, stars: 100, outsideIssues: 5 }, days8to14: { cloners: 15, itWorkedVisits: 10 } },
  wrongIf: { installWall: { minPoints: 100, maxClonerShare: 0.02 }, wrongAngle: { maxPoints: 20, maxVisitors: 200 } },
};

// Expected values below are summed by hand from the rows above; days 1 to 7 are 12 to 18 January.
test("unique visitors and cloners over a window are the sum of the daily uniques", () => {
  assert.equal(sumUniques(mergeDaily([fork], "views"), "2027-01-12", "2027-01-18"), 240);
  assert.equal(sumUniques(mergeDaily([fork], "clones"), "2027-01-12", "2027-01-18"), 30);
});

test("a day captured twice takes the later snapshot", () => {
  const early = { views: { views: [{ timestamp: "2027-01-13T00:00:00Z", count: 3, uniques: 2 }] } };
  const late = { views: { views: [{ timestamp: "2027-01-13T00:00:00Z", count: 30, uniques: 8 }] } };
  assert.equal(mergeDaily([early, late], "views").get("2027-01-13").uniques, 8);
});

test("stars are counted by the day they were given", () => {
  assert.equal(countStars(fork, "2027-01-12", "2027-01-18"), 3); // the 18th at 23:59 counts, the 19th at 00:01 does not
});

test("issues by the team, pull requests and bots do not count as outside", () => {
  const snap = {
    issues: [
      { created_at: "2027-01-12T10:00:00Z", author: "someone", pull_request: false },
      { created_at: "2027-01-12T11:00:00Z", author: "someone", pull_request: true },
      { created_at: "2027-01-12T12:00:00Z", author: "Nabzx", pull_request: false },
      { created_at: "2027-01-12T13:00:00Z", author: "dependabot[bot]", pull_request: false },
    ],
    discussions: [{ created_at: "2027-01-13T09:00:00Z", author: "another" }, { created_at: "2027-01-20T09:00:00Z", author: "late" }],
  };
  assert.equal(countOutsideIssues(snap, "2027-01-12", "2027-01-18", config.team), 2);
});

test("day 7 reads days 1 to 7 from the snapshot taken after day 7 and names the targets it misses", () => {
  const r = scoreDay7({ config: { ...config, postDate: "2027-01-12" }, snapshots: [fork], points: 150 });
  assert.deepEqual(r.window, ["2027-01-12", "2027-01-18"]);
  assert.equal(r.rows.visitors.actual, 240);
  assert.equal(r.rows.visitors.met, false);
  assert.equal(r.rows.cloners.actual, 30);
  assert.equal(r.rows.cloners.met, false);
  assert.equal(r.rows.stars.actual, 3);
});

test("day 7 refuses to score before day 7 is complete", () => {
  assert.throws(() => scoreDay7({ config: { ...config, postDate: "2027-01-14" }, snapshots: [fork], points: 10 }), /not complete yet/);
});

test("the two wrong-if conditions from the plan", () => {
  assert.equal(verdict(config, 150, 1000, 10).length, 1); // over 100 points, 1% cloned: install is the wall
  assert.match(verdict(config, 150, 1000, 10)[0], /Install is the wall/);
  assert.match(verdict(config, 10, 100, 50)[0], /angle is wrong/);
  assert.deepEqual(verdict(config, 150, 1000, 60), []);
  assert.deepEqual(verdict(config, 100, 1000, 10), []); // exactly 100 points has not passed 100
});

test("the verdict names the thresholds in the config, not fixed numbers", () => {
  const changed = { ...config, wrongIf: { ...config.wrongIf, installWall: { minPoints: 150, maxClonerShare: 0.05 } } };
  assert.match(verdict(changed, 200, 1000, 10)[0], /passed 150 points .* under 5% of visitors/);
});

test("snapshots are found inside the per-artifact folders gh run download creates", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "launch-data-"));
  const put = (folder, date) => {
    const target = path.join(dir, folder, "Zazai840_openstream");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, `${date}.json`), JSON.stringify({ captured_at: `${date}T05:17:00Z` }));
  };
  put("launch-traffic-222", "2027-01-20");
  put("launch-traffic-111", "2027-01-19");
  put(".", "2027-01-21"); // a manual snapshot saved straight into data/
  assert.deepEqual(loadSnapshots(dir, "Zazai840/openstream").map((s) => s.captured_at.slice(0, 10)), ["2027-01-19", "2027-01-20", "2027-01-21"]);
  fs.rmSync(dir, { recursive: true });
});

test("day 14 counts the It worked link visits gained between the day-7 and day-14 readings", () => {
  const snap = (date, count) => ({
    captured_at: `${date}T05:00:00Z`,
    views: { views: [day("2027-01-25", 0, 0)] },
    clones: { clones: [day("2027-01-20", 20, 16), day("2027-01-25", 0, 0)] },
    paths: [{ path: "/Zazai840/openstream/discussions/categories/it-worked", count }],
  });
  const r = scoreDay14({
    config: { ...config, postDate: "2027-01-12" },
    snapshots: [snap("2027-01-19", 3), snap("2027-01-26", 14)],
    itWorkedPath: "/Zazai840/openstream/discussions/categories/it-worked",
  });
  assert.equal(r.rows.itWorkedVisits.actual, 11);
  assert.equal(r.rows.itWorkedVisits.met, true);
  assert.equal(r.rows.cloners.actual, 16);
});

test("day 14 says the It worked visits cannot be measured when GitHub's top 10 paths drop the link", () => {
  const snap = (date, paths) => ({ captured_at: `${date}T05:00:00Z`, views: { views: [day("2027-01-25", 0, 0)] }, clones: { clones: [day("2027-01-25", 0, 0)] }, paths });
  const link = "/Zazai840/openstream/discussions/categories/it-worked";
  const run = (mid, end) =>
    scoreDay14({ config: { ...config, postDate: "2027-01-12" }, snapshots: [snap("2027-01-19", mid), snap("2027-01-26", end)], itWorkedPath: link }).rows.itWorkedVisits;
  assert.equal(run([{ path: link, count: 9 }], []).met, null); // fell out of the top 10
  assert.equal(run([{ path: link, count: 9 }], [{ path: link, count: 4 }]).met, null); // rolling window shrank
  assert.equal(run([], []).met, null); // never in the top 10: unknown, not zero visits
});

test("a score refuses while GitHub has not yet reported the window's last day", () => {
  const lagging = { ...fork, views: { views: fork.views.views.filter((r) => r.timestamp.slice(0, 10) < "2027-01-18") } };
  assert.throws(() => scoreDay7({ config: { ...config, postDate: "2027-01-12" }, snapshots: [lagging], points: 10 }), /no snapshot holds GitHub's traffic bucket for 2027-01-18/);
});
