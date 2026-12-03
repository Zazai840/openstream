const fs = require("fs");
const os = require("os");
const path = require("path");
const { MODELS, describeModels } = require("./modelCatalog");

// FluidAudio keeps every model it downloads here (its default location; the
// helper never overrides it).
function fluidAudioModelsDir() {
  return path.join(os.homedir(), "Library", "Application Support", "FluidAudio", "Models");
}

function installedModelIds(modelsDir = fluidAudioModelsDir(), exists = fs.existsSync) {
  return MODELS.filter((model) => exists(path.join(modelsDir, model.cacheFolder))).map((model) => model.id);
}

// "15.1.0" -> 15. Null when the version is missing or unreadable, which the
// catalog treats as "do not hold it against any model".
function macosMajorOf(version) {
  const major = Number.parseInt(String(version || "").split(".")[0], 10);
  return Number.isFinite(major) ? major : null;
}

async function freeDiskBytesAt(dir, statfs = fs.promises.statfs) {
  // The folder may not exist before the first download; its nearest existing
  // parent is on the same volume.
  let probe = dir;
  for (let i = 0; i < 6; i += 1) {
    try {
      const stats = await statfs(probe);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      probe = path.dirname(probe);
    }
  }
  return null;
}

// Reads this Mac and describes the five models for it. `systemVersion` comes
// from Electron (process.getSystemVersion()).
async function adviseModels(language, { systemVersion, totalMemory = os.totalmem(), modelsDir = fluidAudioModelsDir(), statfs, exists } = {}) {
  return describeModels({
    language,
    memoryBytes: totalMemory,
    macosMajor: macosMajorOf(systemVersion),
    freeDiskBytes: await freeDiskBytesAt(modelsDir, statfs),
    installedIds: installedModelIds(modelsDir, exists),
  });
}

module.exports = { adviseModels, installedModelIds, macosMajorOf, freeDiskBytesAt, fluidAudioModelsDir };
