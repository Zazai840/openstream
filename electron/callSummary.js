const { clock } = require("./callText");

// Meeting summary: the transcript goes to the model in chunks that fit its
// window, each chunk is summarised, and when there is more than one the
// partial summaries are merged in a second pass. The model is asked for
// JSON with a "mm:ss" time on every item; a time that is not a real moment of
// the call is dropped rather than shown as a link to nowhere.

// About 2,500 words is ~3,500 tokens: with the prompt and a reply it stays
// well inside the 8,192-token window summaryModelServer starts with.
const CHUNK_WORDS = 2500;

const SHAPE = [
  'Reply with JSON only, in exactly this shape:',
  '{"overview": "2-4 sentences", "decisions": [{"text": "...", "at": "mm:ss"}],',
  ' "actionItems": [{"text": "...", "owner": "speaker or null", "at": "mm:ss"}],',
  ' "openQuestions": [{"text": "...", "at": "mm:ss"}]}',
  '"at" is the time shown in square brackets where the point was made, copied exactly.',
  "Use the speaker labels as written. Include only what was actually said: if there are no decisions, action items or open questions, use an empty list. Never invent an owner.",
].join("\n");

const CHUNK_PROMPT = `You summarise one part of a recorded call from its transcript. Lines look like "[mm:ss] Speaker: words".\n${SHAPE}`;
const MERGE_PROMPT = `You merge summaries of consecutive parts of one call into a single summary: a fresh overview of the whole call, and the decisions, action items and open questions of every part with duplicates removed. Keep each item's "at" time.\n${SHAPE}`;

function transcriptLines(turns) {
  return turns.map((turn) => `[${clock(turn.start)}] ${turn.speaker}: ${turn.text}`);
}

// Splits at line (turn) boundaries; one turn longer than the limit stays whole.
function chunkLines(lines, maxWords = CHUNK_WORDS) {
  const chunks = [];
  let current = [];
  let count = 0;
  for (const line of lines) {
    const words = line.split(/\s+/).length;
    if (current.length > 0 && count + words > maxWords) {
      chunks.push(current.join("\n"));
      current = [];
      count = 0;
    }
    current.push(line);
    count += words;
  }
  if (current.length > 0) chunks.push(current.join("\n"));
  return chunks;
}

function parseClock(value) {
  const match = typeof value === "string" ? value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/) : null;
  if (!match) return null;
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function stripThinking(reply) {
  return reply.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Throws when the reply is not the requested shape. `duration` is the call's
// length in seconds; items are kept without a link when their time is off.
function parseSummary(reply, duration) {
  let raw;
  try {
    const body = stripThinking(reply);
    raw = JSON.parse(body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1));
  } catch {
    throw new Error("the model did not return a summary in the expected form");
  }
  const list = (value, build) =>
    (Array.isArray(value) ? value : [])
      .map((item) => (item && typeof item === "object" ? item : { text: item }))
      .filter((item) => text(item.text))
      .map((item) => {
        const seconds = parseClock(item.at);
        return build(item, seconds !== null && seconds <= duration ? seconds : null);
      });
  const overview = text(raw.overview);
  if (!overview) throw new Error("the model's summary has no overview");
  return {
    overview,
    decisions: list(raw.decisions, (item, at) => ({ text: text(item.text), at })),
    actionItems: list(raw.actionItems, (item, at) => ({
      text: text(item.text),
      owner: text(item.owner) && text(item.owner).toLowerCase() !== "null" ? text(item.owner) : null,
      at,
    })),
    openQuestions: list(raw.openQuestions, (item, at) => ({ text: text(item.text), at })),
  };
}

// The merge pass reads times back as mm:ss, the way they were asked for.
function forMerge(summary) {
  const show = (item) => ({ ...item, at: item.at == null ? null : clock(item.at) });
  return {
    overview: summary.overview,
    decisions: summary.decisions.map(show),
    actionItems: summary.actionItems.map(show),
    openQuestions: summary.openQuestions.map(show),
  };
}

/**
 * @param turns [{speaker, start, end, text}] of the whole call
 * @param complete async (messages) => the model's reply text
 */
async function summariseCall({ turns, complete }) {
  const duration = Math.max(...turns.map((turn) => turn.end), 0);
  const ask = (system, user) =>
    complete([
      { role: "system", content: system },
      { role: "user", content: user },
    ]);
  const parts = [];
  for (const chunk of chunkLines(transcriptLines(turns))) {
    parts.push(parseSummary(await ask(CHUNK_PROMPT, chunk), duration));
  }
  if (parts.length === 1) return parts[0];
  return parseSummary(await ask(MERGE_PROMPT, JSON.stringify(parts.map(forMerge))), duration);
}

module.exports = { summariseCall, chunkLines, parseSummary, transcriptLines, CHUNK_WORDS };
