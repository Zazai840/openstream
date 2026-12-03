const test = require("node:test");
const assert = require("node:assert/strict");

const { MODELS, DEFAULT_MODEL_ID, byId, isModelId, describeModels } = require("./modelCatalog");
const { SUPPORTED_LANGUAGE_CODES } = require("./languages");

// Intent (OPEN-6): the catalog holds the 5 FluidAudio models, each described,
// and the recommendation comes from language, memory, macOS version and free
// disk while every model stays listed.
const GB = 1024 ** 3;
const MB = 1024 ** 2;

// Readings of real Macs: a 16 GB M3 on macOS 15, an 8 GB M1 on macOS 14 and
// an older 8 GB Mac that is nearly out of disk.
const M3_16GB = { memoryBytes: 16 * GB, macosMajor: 15, freeDiskBytes: 200 * GB };
const M1_8GB_MACOS14 = { memoryBytes: 8 * GB, macosMajor: 14, freeDiskBytes: 100 * GB };
const FULL_DISK = { memoryBytes: 8 * GB, macosMajor: 14, freeDiskBytes: 600 * MB };

test("the catalog holds the five models, each with its own description", () => {
  assert.deepEqual(MODELS.map((m) => m.id), [
    "parakeet-unified-en",
    "parakeet-v2",
    "parakeet-v3",
    "parakeet-tdt-ctc-110m",
    "cohere-transcribe",
  ]);
  for (const model of MODELS) {
    assert.ok(model.name && model.summary && model.detail && model.languageLabel, model.id);
    assert.ok(model.downloadMB > 0, model.id);
  }
  assert.equal(new Set(MODELS.map((m) => m.summary)).size, 5);
});

test("the default is the model the app shipped with before models were selectable", () => {
  assert.equal(DEFAULT_MODEL_ID, "parakeet-v3");
  assert.equal(isModelId(DEFAULT_MODEL_ID), true);
  assert.equal(isModelId("whisper"), false);
  assert.equal(byId("nope"), null);
});

test("English on a 16 GB Mac recommends Unified and still lists all five", () => {
  const result = describeModels({ language: "en", ...M3_16GB });
  assert.equal(result.recommendedId, "parakeet-unified-en");
  assert.equal(result.models.length, 5);
});

test("a European language recommends v3 and marks the English-only models as not speaking it", () => {
  const result = describeModels({ language: "de", ...M3_16GB });
  assert.equal(result.recommendedId, "parakeet-v3");
  const speaks = Object.fromEntries(result.models.map((m) => [m.id, m.supportsLanguage]));
  assert.deepEqual(speaks, {
    "parakeet-unified-en": false,
    "parakeet-v2": false,
    "parakeet-v3": true,
    "parakeet-tdt-ctc-110m": false,
    "cohere-transcribe": true,
  });
});

test("automatic language recommends v3, which detects the language", () => {
  assert.equal(describeModels({ language: "auto", ...M3_16GB }).recommendedId, "parakeet-v3");
});

test("every language the app offers has a recommendation on a 16 GB Mac", () => {
  for (const language of SUPPORTED_LANGUAGE_CODES) {
    assert.notEqual(describeModels({ language, ...M3_16GB }).recommendedId, null, language);
  }
});

test("Japanese recommends Cohere on macOS 15 with 16 GB and nothing on macOS 14", () => {
  assert.equal(describeModels({ language: "ja", ...M3_16GB }).recommendedId, "cohere-transcribe");
  const old = describeModels({ language: "ja", ...M1_8GB_MACOS14 });
  assert.equal(old.recommendedId, null);
  const cohere = old.models.find((m) => m.id === "cohere-transcribe");
  assert.equal(cohere.selectable, false);
  assert.deepEqual(cohere.problems, ["Needs macOS 15 or later", "Wants 16 GB of memory"]);
});

test("a 2 GB Cohere download is flagged but selectable on macOS 15 with 8 GB", () => {
  const result = describeModels({ language: "ja", memoryBytes: 8 * GB, macosMajor: 15, freeDiskBytes: 100 * GB });
  const cohere = result.models.find((m) => m.id === "cohere-transcribe");
  assert.equal(result.recommendedId, null);
  assert.equal(cohere.selectable, true);
  assert.equal(cohere.meetsBudget, false);
});

test("a Mac with 4 GB of memory falls back to the small English model", () => {
  const result = describeModels({
    language: "en",
    memoryBytes: 4 * GB,
    macosMajor: 14,
    freeDiskBytes: 100 * GB,
  });
  assert.equal(result.recommendedId, "parakeet-tdt-ctc-110m");
});

test("too little free disk skips a model that still has to be downloaded", () => {
  // 600 MB free: the 219 MB model needs 219 + 1024 MB, so nothing fits.
  assert.equal(describeModels({ language: "en", ...FULL_DISK }).recommendedId, null);
  const disk = describeModels({ language: "en", ...FULL_DISK }).models.find((m) => m.id === "parakeet-v3");
  assert.deepEqual(disk.problems, ["Needs about 1485 MB of free disk space"]);
});

test("a model already downloaded needs no free disk", () => {
  const result = describeModels({ language: "en", ...FULL_DISK, installedIds: ["parakeet-v2"] });
  assert.equal(result.recommendedId, "parakeet-v2");
});

test("readings that could not be taken never count against a model", () => {
  assert.equal(describeModels({ language: "en" }).recommendedId, "parakeet-unified-en");
});
