const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const { adviseModels, installedModelIds, macosMajorOf, freeDiskBytesAt } = require("./modelAdvisor");

// Intent (OPEN-6): the app detects the Mac - memory, macOS version, free disk
// and which models are already downloaded - and feeds the recommendation.
const GB = 1024 ** 3;

test("the macOS major comes from Electron's system version", () => {
  assert.equal(macosMajorOf("15.1.0"), 15);
  assert.equal(macosMajorOf("14.6.1"), 14);
  assert.equal(macosMajorOf(undefined), null);
  assert.equal(macosMajorOf("unknown"), null);
});

test("downloaded models are found by their FluidAudio folder", () => {
  const dir = "/models";
  const present = new Set([path.join(dir, "parakeet-tdt-0.6b-v3"), path.join(dir, "cohere-transcribe/q8")]);
  assert.deepEqual(installedModelIds(dir, (p) => present.has(p)), ["parakeet-v3", "cohere-transcribe"]);
});

test("free disk is read from the nearest folder that exists", async () => {
  const seen = [];
  const statfs = async (p) => {
    seen.push(p);
    if (p !== "/Users/me/Library") throw new Error("ENOENT");
    return { bavail: 1000, bsize: 4096 };
  };
  assert.equal(await freeDiskBytesAt("/Users/me/Library/Application Support/FluidAudio/Models", statfs), 4096000);
  assert.deepEqual(seen, [
    "/Users/me/Library/Application Support/FluidAudio/Models",
    "/Users/me/Library/Application Support/FluidAudio",
    "/Users/me/Library/Application Support",
    "/Users/me/Library",
  ]);
  assert.equal(await freeDiskBytesAt("/gone", async () => { throw new Error("x"); }), null);
});

test("an 8 GB Mac on macOS 14 with a full disk gets nothing it has to download, and keeps v3 it already has", async () => {
  const options = {
    systemVersion: "14.6.1",
    totalMemory: 8 * GB,
    modelsDir: "/m",
    statfs: async () => ({ bavail: 100, bsize: 1024 * 1024 }),
    exists: (p) => p === "/m/parakeet-tdt-0.6b-v3",
  };
  const result = await adviseModels("en", options);
  assert.equal(result.recommendedId, "parakeet-v3");
  assert.equal(result.models.find((m) => m.id === "parakeet-v3").installed, true);
});
