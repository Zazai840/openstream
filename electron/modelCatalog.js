const { LANGUAGE_NAMES } = require("./languages");

// The open-source speech models the app can run, all through FluidAudio and
// all on the Mac (OPEN-6). Each entry's id is also the value the transcription
// helper takes on its command line (native/transcription-helper main.swift
// keeps the same list), so the three stay in step.
//
// `cacheFolder` is where FluidAudio keeps the downloaded model, under its
// Models folder, so the app can tell which are already on disk.
//
// `measured` is word error rate on 20 LibriSpeech clips ("clean"), the same
// clips with noise at about 9 dB ("noisy"), and median time per clip, on an
// M3 with 16 GB. They show how the models compare, not what any one Mac will
// score. Cohere was too large to measure.
const MODELS = [
  {
    id: "parakeet-unified-en",
    cacheFolder: "parakeet-unified-en-0.6b",
    name: "Parakeet Unified 0.6B",
    languages: ["en"],
    languageLabel: "English",
    downloadMB: 595,
    minMacOS: 14,
    minMemoryGB: 8,
    summary: "Best accuracy on English, and the steadiest on very short phrases.",
    detail:
      "One English-only model that holds up best when a dictation is a few words long. Choose it if you only dictate in English.",
    measured: { cleanWer: 2.7, noisyWer: 4.0, msPerClip: 62 },
  },
  {
    id: "parakeet-v2",
    cacheFolder: "parakeet-tdt-0.6b-v2",
    name: "Parakeet TDT v2",
    languages: ["en"],
    languageLabel: "English",
    downloadMB: 452,
    minMacOS: 14,
    minMemoryGB: 8,
    summary: "English-only and the most accurate on noisy audio in our tests.",
    detail:
      "A smaller English-only model that did best when the room was noisy. Choose it if you dictate in English somewhere loud.",
    measured: { cleanWer: 2.2, noisyWer: 2.7, msPerClip: 85 },
  },
  {
    id: "parakeet-v3",
    cacheFolder: "parakeet-tdt-0.6b-v3",
    name: "Parakeet TDT v3",
    languages: Object.keys(LANGUAGE_NAMES),
    languageLabel: "English and 27 European languages",
    downloadMB: 461,
    minMacOS: 14,
    minMemoryGB: 8,
    summary: "The all-rounder: lowest error on clean audio, and it detects the language for you.",
    detail:
      "Covers English plus Spanish, French, German, Russian, Polish and 22 more European languages, and can work out which one you are speaking. This is what the app used before models were selectable.",
    measured: { cleanWer: 2.0, noisyWer: 3.8, msPerClip: 83 },
  },
  {
    id: "parakeet-tdt-ctc-110m",
    cacheFolder: "parakeet-tdt-ctc-110m",
    name: "Parakeet TDT-CTC 110M",
    languages: ["en"],
    languageLabel: "English",
    downloadMB: 219,
    minMacOS: 14,
    minMemoryGB: 4,
    summary: "The small, fast one for Macs short on memory or disk, at some cost in accuracy.",
    detail:
      "Under half the size of the others and the quickest, but it makes roughly twice as many mistakes. Choose it if the larger models do not fit your Mac.",
    measured: { cleanWer: 4.2, noisyWer: 7.4, msPerClip: 46 },
  },
  {
    id: "cohere-transcribe",
    cacheFolder: "cohere-transcribe/q8",
    name: "Cohere Transcribe",
    languages: ["en", "fr", "de", "es", "it", "pt", "nl", "pl", "el", "ar", "ja", "zh", "vi", "ko"],
    languageLabel: "English and 13 other languages, including Arabic, Japanese, Chinese, Korean and Vietnamese",
    downloadMB: 2000,
    minMacOS: 15,
    minMemoryGB: 16,
    summary: "The only choice for Arabic, Japanese, Chinese, Korean and Vietnamese. Large, slow, and needs macOS 15.",
    detail:
      "A much larger model about 2 GB in size. It is the only one here that understands the Asian languages and Arabic. It needs macOS 15 and plenty of memory. On an M3 a short dictation took about 7 seconds, and the first one after the download about 3 minutes, so it is slower than the other four. We have not measured its accuracy.",
    measured: null,
  },
];

// Order of preference per kind of dictation: the first one that supports the
// language and fits the Mac is recommended. English prefers Unified; the
// European languages, and "auto" (which needs a model that can detect the
// language), prefer v3; the Asian languages and Arabic only have Cohere.
const ENGLISH_ORDER = ["parakeet-unified-en", "parakeet-v2", "parakeet-v3", "parakeet-tdt-ctc-110m", "cohere-transcribe"];
const OTHER_ORDER = ["parakeet-v3", "cohere-transcribe"];

const DISK_HEADROOM_MB = 1024;
const GB = 1024 ** 3;
const MB = 1024 ** 2;

function byId(id) {
  return MODELS.find((model) => model.id === id) || null;
}

function isModelId(id) {
  return byId(id) !== null;
}

function supportsLanguage(model, language) {
  return language === "auto" ? model.languages.length > 1 : model.languages.includes(language);
}

// What stops this Mac running the model well. macOS is a hard stop (the model
// will not load); memory and disk are warnings the person can override. A
// model already on disk needs no free space.
function problems(model, { memoryBytes, macosMajor, freeDiskBytes }, installed) {
  const found = [];
  if (macosMajor !== null && macosMajor < model.minMacOS) {
    found.push({ kind: "macos", hard: true, text: `Needs macOS ${model.minMacOS} or later` });
  }
  if (memoryBytes !== null && memoryBytes < model.minMemoryGB * GB) {
    found.push({ kind: "memory", hard: false, text: `Wants ${model.minMemoryGB} GB of memory` });
  }
  if (!installed && freeDiskBytes !== null && freeDiskBytes < (model.downloadMB + DISK_HEADROOM_MB) * MB) {
    found.push({ kind: "disk", hard: false, text: `Needs about ${model.downloadMB + DISK_HEADROOM_MB} MB of free disk space` });
  }
  return found;
}

// Describes every model for this Mac and language and picks the recommended
// one. Unknown readings (null) never count against a model. Returns
// recommendedId null when nothing that speaks the language fits - the list is
// still complete so the person can choose for themselves.
function describeModels({ language = "en", memoryBytes = null, macosMajor = null, freeDiskBytes = null, installedIds = [] } = {}) {
  const system = { memoryBytes, macosMajor, freeDiskBytes };
  const installed = new Set(installedIds);
  const models = MODELS.map((model) => {
    const issues = problems(model, system, installed.has(model.id));
    return {
      ...model,
      installed: installed.has(model.id),
      supportsLanguage: supportsLanguage(model, language),
      selectable: !issues.some((issue) => issue.hard),
      meetsBudget: issues.length === 0,
      problems: issues.map((issue) => issue.text),
    };
  });
  const order = language === "en" ? ENGLISH_ORDER : OTHER_ORDER;
  const recommended = order
    .map((id) => models.find((model) => model.id === id))
    .find((model) => model.supportsLanguage && model.meetsBudget);
  return { recommendedId: recommended ? recommended.id : null, models };
}

module.exports = { MODELS, DEFAULT_MODEL_ID: "parakeet-v3", byId, isModelId, describeModels };
