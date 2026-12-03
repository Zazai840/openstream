// History shows the app a dictation went to by name ("Mail"), not by
// bundle ID. macOS has no direct ID-to-name call, so Spotlight is asked
// for the app's location and the name is its folder name, the way the
// Finder shows it. A miss is remembered too: the window falls back to the
// ID, and asking Spotlight again for every refresh would just repeat it.

const { execFile } = require("node:child_process");
const path = require("node:path");

// A bundle ID is a dotted reverse-DNS string. Anything else never reaches
// the Spotlight query, which interpolates the ID into its expression.
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;

function runMdfind(bundleId) {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/mdfind",
      [`kMDItemCFBundleIdentifier == "${bundleId}"`],
      { timeout: 3000 },
      (error, stdout) => resolve(error ? "" : String(stdout)),
    );
  });
}

function createAppNameLookup({ find = runMdfind } = {}) {
  const cache = new Map();

  async function lookupOne(bundleId) {
    if (typeof bundleId !== "string" || !BUNDLE_ID_PATTERN.test(bundleId)) return null;
    if (cache.has(bundleId)) return cache.get(bundleId);
    const output = await find(bundleId);
    const appPath = output.split("\n").find((line) => line.endsWith(".app"));
    const name = appPath ? path.basename(appPath, ".app") : null;
    cache.set(bundleId, name);
    return name;
  }

  async function lookup(bundleIds) {
    const ids = Array.isArray(bundleIds) ? bundleIds.slice(0, 100) : [];
    const entries = await Promise.all(ids.map(async (id) => [id, await lookupOne(id)]));
    return Object.fromEntries(entries);
  }

  return { lookup };
}

module.exports = { createAppNameLookup };
