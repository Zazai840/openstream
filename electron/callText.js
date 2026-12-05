// Turning a stored call into what a person reads: speaker names applied, and
// the copy / Markdown forms. The store keeps the model's raw labels ("You",
// "Speaker 1") so a rename never has to rewrite the transcript or summary.

function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Replaces whole raw labels in the model's prose ("Speaker 2 will send...").
// One pass, so a name that is itself a label ("Speaker 1" -> "Speaker 2")
// is not renamed twice.
function applyNames(text, names) {
  const labels = Object.keys(names || {});
  if (!text || labels.length === 0) return text;
  const pattern = new RegExp(`\\b(${labels.map(escapeRegExp).join("|")})\\b`, "g");
  return text.replace(pattern, (label) => names[label]);
}

function viewOf(call) {
  const names = call.speakerNames || {};
  const named = (text) => applyNames(text, names);
  const summary = call.summary && {
    overview: named(call.summary.overview),
    decisions: call.summary.decisions.map((item) => ({ ...item, text: named(item.text) })),
    actionItems: call.summary.actionItems.map((item) => ({
      ...item,
      text: named(item.text),
      owner: item.owner ? named(item.owner) : item.owner,
    })),
    openQuestions: call.summary.openQuestions.map((item) => ({ ...item, text: named(item.text) })),
  };
  const speakers = [...new Set((call.turns || []).map((turn) => turn.speaker))];
  return {
    ...call,
    speakers: speakers.map((speaker) => ({ speaker, name: names[speaker] || speaker })),
    turns: (call.turns || []).map((turn) => ({ ...turn, name: names[turn.speaker] || turn.speaker })),
    summary,
  };
}

function at(item) {
  return item.at == null ? "" : ` (${clock(item.at)})`;
}

function bullets(items, render) {
  return items.length ? items.map((item) => `- ${render(item)}`).join("\n") : "- None";
}

function title(call) {
  const minutes = Math.max(1, Math.round((call.endedAt - call.startedAt) / 60000));
  return `${call.appName || "Call"} call, ${new Date(call.startedAt).toLocaleString()} (${minutes} min)`;
}

function markdownOf(view) {
  const parts = [`# ${title(view)}`];
  if (view.summary) {
    const s = view.summary;
    parts.push(
      "## Summary",
      "_Written by a local model; the transcript below is the record._",
      s.overview,
      "### Decisions",
      bullets(s.decisions, (i) => `${i.text}${at(i)}`),
      "### Action items",
      bullets(s.actionItems, (i) => `${i.owner ? `**${i.owner}:** ` : ""}${i.text}${at(i)}`),
      "### Open questions",
      bullets(s.openQuestions, (i) => `${i.text}${at(i)}`),
    );
  }
  parts.push("## Transcript", view.turns.map((t) => `**${t.name}** (${clock(t.start)}): ${t.text}`).join("\n\n"));
  return `${parts.join("\n\n")}\n`;
}

module.exports = { clock, applyNames, viewOf, markdownOf, title };
