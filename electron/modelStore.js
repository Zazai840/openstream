const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const https = require("https");
const { createHash } = require("crypto");
const { resourcesRoot } = require("./paths");

let electron = null;
try {
  electron = require("electron");
} catch {
  electron = null;
}

// The model weights the packaged app downloads on first run instead of
// bundling (#249 - a bundled DMG is ~1.3 GB). Kept in step with
// scripts/fetch-llama.sh (rewrite): that fills <repo>/resources/models for
// a source install; this fills <userData>/models for the packaged app,
// which can't write inside its own signed bundle. Transcription is not
// here - Parakeet's CoreML bundles are pulled by FluidAudio itself on the
// transcription helper's first run (#317, ADR-0003).
const MODELS = [
  {
    role: "rewrite",
    file: "Qwen3-1.7B-Q4_K_M.gguf",
    url: "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf",
    sha256: "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897",
    bytes: 1107409472,
  },
];

// The meeting summary model (calls): not in MODELS because it is ~2.5 GB and
// only needed once a call has been recorded, so it downloads on the first
// summary rather than at first run.
const SUMMARY_MODEL = {
  role: "summary",
  file: "Qwen3-4B-Q4_K_M.gguf",
  url: "https://huggingface.co/unsloth/Qwen3-4B-GGUF/resolve/22c9fc8a8c7700b76a1789366280a6a5a1ad1120/Qwen3-4B-Q4_K_M.gguf",
  sha256: "f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a",
  bytes: 2497281312,
};

function userModelsDir() {
  if (electron && typeof electron === "object" && electron.app && electron.app.getPath) {
    return path.join(electron.app.getPath("userData"), "models");
  }
  return null; // dev / tests
}

// A source install has the weights under resources/models (postinstall);
// a packaged install downloads them to userData/models. Return whichever
// already holds the file, falling back to the bundled path.
function resolveModelPath(
  file,
  { userDir = userModelsDir(), bundledDir = path.join(resourcesRoot(), "models") } = {},
) {
  if (userDir) {
    const inUser = path.join(userDir, file);
    if (fs.existsSync(inUser)) return inUser;
  }
  return path.join(bundledDir, file);
}

async function sha256Of(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    fs.createReadStream(filePath).on("data", (c) => hash.update(c)).on("error", reject).on("end", resolve);
  });
  return hash.digest("hex");
}

// A weight is "good enough to use" if it exists and its size matches. Full
// sha256 verification happens once, on the download itself (streamed).
async function looksIntact(filePath, expectedBytes) {
  try {
    const stat = await fsp.stat(filePath);
    return stat.isFile() && stat.size === expectedBytes;
  } catch {
    return false;
  }
}

// https.get that follows redirects (Hugging Face resolve/ URLs 302 to a CDN).
function httpGetFollowing(url, cb, depth = 0) {
  if (depth > 5) {
    cb(null, new Error("too many redirects"));
    return;
  }
  https
    .get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        httpGetFollowing(new URL(res.headers.location, url).toString(), cb, depth + 1);
        return;
      }
      cb(res);
    })
    .on("error", (err) => cb(null, err));
}

// A model arrives in chunks of a few KiB, and each progress call becomes an
// IPC message and a re-render, so onProgress is called at most this often
// (plus once when the last byte lands).
const PROGRESS_INTERVAL_MS = 100;

async function downloadTo(url, destPath, sha256, onProgress = () => {}, httpGet = httpGetFollowing, now = Date.now) {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;
  await fsp.rm(partPath, { force: true });

  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    httpGet(url, (res, err) => {
      if (err) return reject(err);
      if (res.statusCode !== 200) return reject(new Error(`download failed: HTTP ${res.statusCode}`));
      const total = Number(res.headers["content-length"]) || 0;
      let received = 0;
      let lastReport = -Infinity;
      const out = fs.createWriteStream(partPath);
      res.on("data", (chunk) => {
        hash.update(chunk);
        received += chunk.length;
        const t = now();
        if (t - lastReport >= PROGRESS_INTERVAL_MS || received === total) {
          lastReport = t;
          onProgress({ received, total });
        }
      });
      res.on("error", reject);
      out.on("error", reject);
      out.on("finish", resolve);
      res.pipe(out);
    });
  });

  const actual = hash.digest("hex");
  if (actual !== sha256) {
    await fsp.rm(partPath, { force: true });
    throw new Error(`checksum mismatch for ${path.basename(destPath)}: expected ${sha256}, got ${actual}`);
  }
  await fsp.rename(partPath, destPath);
}

// Ensures every weight is present. Skips one that already looks intact
// (a source install's bundled copy, or a prior download). Otherwise
// downloads it to userData/models with a streamed checksum.
//
// onProgress: ({ role, file, bytes, phase: "check"|"download"|"done"|"error",
//                received?, total?, message? })
async function ensureModels({ models = MODELS, onProgress = () => {}, httpGet = httpGetFollowing } = {}) {
  const userDir = userModelsDir();
  const results = [];
  for (const model of models) {
    onProgress({ ...model, phase: "check" });
    const existing = resolveModelPath(model.file);
    if (await looksIntact(existing, model.bytes)) {
      onProgress({ ...model, phase: "done", received: model.bytes, total: model.bytes });
      results.push({ ...model, path: existing, downloaded: false });
      continue;
    }
    if (!userDir) {
      throw new Error(`${model.file} is missing and there is no writable models directory (run \`npm install\` for a source build)`);
    }
    const dest = path.join(userDir, model.file);
    onProgress({ ...model, phase: "download", received: 0, total: model.bytes });
    try {
      await downloadTo(
        model.url,
        dest,
        model.sha256,
        (p) => onProgress({ ...model, phase: "download", received: p.received, total: p.total || model.bytes }),
        httpGet,
      );
    } catch (error) {
      onProgress({ ...model, phase: "error", message: error.message });
      throw error;
    }
    onProgress({ ...model, phase: "done", received: model.bytes, total: model.bytes });
    results.push({ ...model, path: dest, downloaded: true });
  }
  return results;
}

// True when at least one weight isn't in place yet - the caller shows the
// window and a progress screen rather than starting hidden.
function modelsMissing() {
  return MODELS.some((model) => !fs.existsSync(resolveModelPath(model.file)));
}

module.exports = { MODELS, SUMMARY_MODEL, resolveModelPath, ensureModels, modelsMissing, sha256Of, downloadTo };
