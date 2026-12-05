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

  function get(id) {
    if (!validId(id)) return null;
    try {
      return JSON.parse(fs.readFileSync(jsonPath(id), "utf8"));
    } catch {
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
    if (validId(id)) fs.rmSync(path.join(dir, id), { recursive: true, force: true });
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
