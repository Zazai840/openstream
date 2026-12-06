const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { mergeDaily, sumUniques, countStars, countOutsideIssues, scoreDay7, scoreDay14, verdict } = require("./score");

// Real GitHub readings of 6 December 2026: the fork's snapshot and the stars of
// Nabzx/openstream. The prediction's own numbers (launch.json) are kept out of
// git, so the tests carry the ones they need.
const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8"));
const fork = load("fork-2026-12-06.json");
const upstream = load("upstream-stars-2026-12-06.json");
const config = {
  team: ["Zazai840", "Nabzx"],
  targets: { days1to7: { visitors: 1000, cloners: 60, stars: 100, outsideIssues: 5 }, days8to14: { cloners: 15, itWorkedVisits: 10 } },
  wrongIf: { installWall: { minPoints: 100, maxClonerShare: 0.02 }, wrongAngle: { maxPoints: 20, maxVisitors: 200 } },
};

// Expected values below were summed by hand from the 6 Dec 2026 GitHub readings of the fork.
test("unique visitors and cloners over a window are the sum of the daily uniques", () => {
  assert.equal(sumUniques(mergeDaily([fork], "views"), "2026-11-28", "2026-12-04"), 12);
  assert.equal(sumUniques(mergeDaily([fork], "clones"), "2026-11-28", "2026-12-04"), 88);
});

test("a day captured twice takes the later snapshot", () => {
  const early = { views: { views: [{ timestamp: "2026-12-03T00:00:00Z", count: 3, uniques: 2 }] } };
  const late = { views: { views: [{ timestamp: "2026-12-03T00:00:00Z", count: 50, uniques: 9 }] } };
  assert.equal(mergeDaily([early, late], "views").get("2026-12-03").uniques, 9);
});

test("stars are counted by the day they were given", () => {
  assert.equal(countStars(fork, "2026-12-06", "2026-12-06"), 2);
  assert.equal(countStars(upstream, "2026-09-03", "2026-09-08"), 14);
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
  const r = scoreDay7({ config: { ...config, postDate: "2026-11-28" }, snapshots: [fork], points: 150 });
  assert.deepEqual(r.window, ["2026-11-28", "2026-12-04"]);
  assert.equal(r.rows.visitors.actual, 12);
  assert.equal(r.rows.visitors.met, false);
  assert.equal(r.rows.cloners.met, true); // 88 cloners, 86 of them crew and CI: why the window must be kept quiet
});

test("day 7 refuses to score before day 7 is complete", () => {
  assert.throws(() => scoreDay7({ config: { ...config, postDate: "2026-12-05" }, snapshots: [fork], points: 10 }), /not complete yet/);
});

test("the two wrong-if conditions from the plan", () => {
  assert.equal(verdict(config, 150, 1000, 10).length, 1); // over 100 points, 1% cloned: install is the wall
  assert.match(verdict(config, 150, 1000, 10)[0], /Install is the wall/);
  assert.match(verdict(config, 10, 100, 50)[0], /angle is wrong/);
  assert.deepEqual(verdict(config, 150, 1000, 60), []);
  assert.deepEqual(verdict(config, 100, 1000, 10), []); // exactly 100 points has not passed 100
});

test("day 14 counts the It worked link visits gained between the day-7 and day-14 readings", () => {
  const snap = (date, count) => ({
    captured_at: `${date}T05:00:00Z`,
    clones: { clones: [{ timestamp: "2027-01-20T00:00:00Z", count: 20, uniques: 16 }] },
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
