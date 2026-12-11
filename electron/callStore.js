const fs = require("fs");
const path = require("path");

// One folder per call under <userData>/calls, holding call.json: the
// recording metadata (written when the call ends) plus what the pipeline
// adds - status, turns, speaker names and the summary. The folder name is the
// call's id.
//
// status: "transcribing" | "summarising" | "ready" | "failed".
function createCallStore({ dir }) {
  const jsonPath = (id) => path.join(dir, id, "call.json");

  // An id arrives from the renderer, so it may not climb out of `dir`.
  function validId(id) {
    return typeof id === "string" && id !== "" && id !== "." && id !== ".." && !/[\\/]/.test(id);
  }

  // Parsed call.json by id, kept while the file's size and mtime are
  // unchanged. The calls page is re-sent on every pipeline change, a summary
  // download included, and a transcript is large: without this each push
  // re-read and re-parsed every call on disk.
  const parsed = new Map();

  function get(id) {
    if (!validId(id)) return null;
    try {
      const file = jsonPath(id);
      const { size, mtimeMs } = fs.statSync(file);
      const hit = parsed.get(id);
      if (hit && hit.size === size && hit.mtimeMs === mtimeMs) return hit.call;
      const call = JSON.parse(fs.readFileSync(file, "utf8"));
      parsed.set(id, { size, mtimeMs, call });
      return call;
    } catch {
      parsed.delete(id);
      return null;
    }
  }

  function list() {
    let ids = [];
    try {
      ids = fs.readdirSync(dir);
    } catch {
      return [];
    }
    return ids
      .map(get)
      .filter((call) => call && call.id)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  // Written to a temp file and renamed so a crash never leaves half a call.json.
  function save(call) {
    const target = jsonPath(call.id);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(call, null, 2));
    fs.renameSync(`${target}.tmp`, target);
    parsed.delete(call.id);
    return call;
  }

  function patch(id, fields) {
    const call = get(id);
    return call ? save({ ...call, ...fields }) : null;
  }

  function renameSpeaker(id, speaker, name) {
    const call = get(id);
    if (!call) return null;
    const speakerNames = { ...call.speakerNames };
    const trimmed = typeof name === "string" ? name.trim().slice(0, 60) : "";
    if (trimmed && trimmed !== speaker) speakerNames[speaker] = trimmed;
    else delete speakerNames[speaker];
    return save({ ...call, speakerNames });
  }

  function remove(id) {
    if (!validId(id)) return;
    parsed.delete(id);
    fs.rmSync(path.join(dir, id), { recursive: true, force: true });
  }

  // The audio rule: once the transcript is saved the recordings are deleted.
  function deleteAudio(id) {
    const call = get(id);
    if (!call) return null;
    for (const file of [call.micPath, call.appPath]) {
      if (file) fs.rmSync(file, { force: true });
    }
    return save({ ...call, audioDeleted: true });
  }

  return { get, list, save, patch, renameSpeaker, remove, deleteAudio };
}

module.exports = { createCallStore };
