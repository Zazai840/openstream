const path = require("path");

// What happens after a call is recorded: speaker transcript, then the audio
// rule (delete the recordings once the transcript is saved), then the
// summary. Calls are processed one at a time. The transcript is saved before
// the summary starts, so a summary that fails (no network for the model
// download, say) can be retried from the text alone.
function createCallPipeline({
  store,
  transcribeCall, // ({ micPath, callPath }) => { turns }
  transcribeFile, // (path) => text, for a call with no call-app track
  summarise, // (turns, { onProgress }) => summary
  prepare = async () => {}, // wakes the transcription helper before it is used
  onChange = () => {},
}) {
  let queue = Promise.resolve();
  // The summary model's first-time download, in whole percent. Kept in memory:
  // it changes thousands of times and is meaningless after a restart.
  const downloads = new Map();

  function update(id, fields) {
    const call = store.patch(id, fields);
    if (call) onChange();
    return call;
  }

  async function transcribe(call) {
    await prepare();
    if (call.appPath) {
      return (await transcribeCall({ micPath: call.micPath, callPath: call.appPath })).turns;
    }
    const text = await transcribeFile(call.micPath);
    return text ? [{ speaker: "You", start: 0, end: call.micSeconds || 0, text }] : [];
  }

  async function run(id) {
    let stage = "transcribing";
    try {
      let call = store.get(id);
      if (!call.turns) {
        update(id, { status: "transcribing", error: null });
        const turns = await transcribe(call);
        update(id, { turns });
        store.deleteAudio(id);
        call = store.get(id);
      }
      if (call.turns.length === 0) {
        update(id, { status: "ready", summary: null });
        return;
      }
      stage = "summarising";
      update(id, { status: "summarising", error: null });
      const summary = await summarise(call.turns, {
        onProgress: (p) => {
          const percent = p.phase === "download" && p.total ? Math.floor((100 * p.received) / p.total) : null;
          if (percent === downloads.get(id)) return;
          downloads.set(id, percent);
          onChange();
        },
      });
      update(id, { status: "ready", summary });
    } catch (error) {
      console.error(`[calls] ${stage} failed:`, error.message);
      update(id, { status: "failed", failedAt: stage, error: error.message });
    } finally {
      downloads.delete(id);
    }
  }

  function enqueue(id) {
    queue = queue.then(() => run(id));
    return queue;
  }

  // A recorded call: save its record, then process it.
  function add(record) {
    const id = path.basename(path.dirname(record.micPath));
    store.save({ ...record, id, speakerNames: {}, status: "transcribing" });
    onChange();
    return enqueue(id);
  }

  // Retries from where it failed: the summary alone when the transcript is saved.
  function retry(id) {
    const call = store.get(id);
    if (!call || call.status !== "failed") return false;
    void enqueue(id);
    return true;
  }

  // Work that was running when the app quit never finishes by itself.
  function recover() {
    for (const call of store.list()) {
      if (call.status === "transcribing" || call.status === "summarising") {
        store.patch(call.id, { status: "failed", failedAt: call.status, error: "OpenStream quit before this finished" });
      }
    }
  }

  return { add, retry, recover, downloadPercent: (id) => downloads.get(id) ?? null };
}

module.exports = { createCallPipeline };
