// Deterministic prose cleanup for transcribed dictation - the whole cleanup
// path on a normal dictation, per #24/#45. Budget: 0.1-1.0ms, so rules stay
// cheap and stateless. Faithful port of the throwaway spike at
// spike/llm-cleanup-latency/rules.py, which #24 was measured against.
//
// Known limitation carried over from the spike (recorded in #45): run-on
// segmentation splits on conjunctions, which can land a boundary mid-clause
// on long paragraphs. No cleanup layer can repair a mis-transcription -
// that's an STT problem, not this engine's.
//
// Spoken commands ("new paragraph", "comma", "scratch that", emoji and so on)
// are deliberately not interpreted: the transcript is the words that were
// said, cleaned. Punctuation comes from the transcription engine alone.
//
// Paragraph-break *placement* belongs to the dictation coordinator.
// The rewrite model server returns sentence indices and never rewrites text.

const STANDALONE_FILLERS = ["um", "uh", "erm", "er", "ah", "hmm", "mhm"];

const PHRASE_FILLERS = ["you know", "i mean", "kind of like", "sort of like"];

// Only stripped at the very start of a sentence, where they are almost
// always throat-clearing rather than content.
const LEADING_FILLERS = [
  "so", "okay", "ok", "well", "right", "now", "basically",
  "actually", "literally", "anyway", "like",
];

// Technical vocabulary dictation reliably mangles. A fixed list for now; the
// codebase-vocabulary scanner (#16) is a separate, dynamic source later.
const VOCAB = [
  [/\blama[- ]server\b/gi, "llama-server"],
  [/\bllama server\b/gi, "llama-server"],
  [/\bmacos\b/gi, "macOS"],
  [/\bram\b/gi, "RAM"],
  [/\bhot key\b/gi, "hotkey"],
  [/\bauto update\b/gi, "auto-update"],
  [/\brules based\b/gi, "rules-based"],
  [/\bgit hub\b/gi, "GitHub"],
  [/\bjava script\b/gi, "JavaScript"],
  [/\btype script\b/gi, "TypeScript"],
];

const SENT_END = /(?<=[.!?])\s+/;
const SENT_BOUNDARY_SPLIT = /(\n+|(?<=[.!?])\s+)/;

function stripFillers(text) {
  for (const phrase of PHRASE_FILLERS) {
    text = text.replace(new RegExp(`\\b${phrase}\\b[,]?\\s*`, "gi"), "");
  }
  for (const filler of STANDALONE_FILLERS) {
    // Only as a whole word bounded by whitespace/start-of-string.
    text = text.replace(new RegExp(`(?:(?<=\\s)|(?<=^))${filler}\\b[,]?\\s*`, "gi"), "");
  }
  return text;
}

function collapseRepeats(text) {
  // "the the problem" -> "the problem"; runs repeatedly so triples collapse
  // too. [\w']+ so contractions collapse too ("let's let's" -> "let's").
  let prev = null;
  while (prev !== text) {
    prev = text;
    text = text.replace(/(?<![\w'])([\w']+)(\s+\1)+(?![\w'])/gi, "$1");
  }
  // "or the or the" -> "or the": an immediately repeated two- to four-word
  // phrase is a restart, never content. Longer repeats are left alone, and
  // so is anything with punctuation between the copies, which can be a
  // deliberate echo ("no way, no way").
  prev = null;
  while (prev !== text) {
    prev = text;
    text = text.replace(/(?<![\w'])((?:[\w']+\s+){1,3}[\w']+)(\s+\1)+(?![\w'])/gi, "$1");
  }
  return text;
}

// #130: numeric entities. Scoped to currency only - the one category the
// issue treats as relatively clear-cut ("unit-anchored patterns"). Phone
// numbers/confirmation codes and dates/times are deliberately not
// implemented here: the issue's own methodology is to measure what whisper
// already renders correctly on real dictation samples before assuming a
// gap exists (whisper often already emits digit sequences, not words), and
// for dates it explicitly flags "leave it as prose, don't guess" as a
// likely-correct outcome rather than a gap to fill. Neither of those is
// something this change can verify without real audio samples, so both
// are left as follow-ups rather than guessed at.
const NUMBER_WORDS = {
  // "a"/"an" as a number word only ever means one - "a hundred dollars",
  // "a dollar" - the same idiom that already lets English speakers say
  // "a hundred" instead of "one hundred".
  a: 1, an: 1,
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

// Parses a run of spoken number words (up to the thousands) into an
// integer, standard English number-word grammar. Returns null on anything
// unrecognised rather than guessing - a caller only substitutes the digit
// form when this parses cleanly.
function parseNumberWords(phrase) {
  const words = phrase.toLowerCase().split(/[\s-]+/).filter((word) => word && word !== "and");
  if (words.length === 0) return null;

  let total = 0;
  let current = 0;
  for (const word of words) {
    if (word in NUMBER_WORDS) {
      current += NUMBER_WORDS[word];
    } else if (word === "hundred") {
      current = (current || 1) * 100;
    } else if (word === "thousand") {
      total += (current || 1) * 1000;
      current = 0;
    } else {
      return null;
    }
  }
  return total + current;
}

const NUMBER_WORD_PATTERN =
  "(?:a|an|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|" +
  "sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|" +
  "thousand|and)";
const NUMBER_PHRASE_PATTERN = `${NUMBER_WORD_PATTERN}(?:[\\s-]+${NUMBER_WORD_PATTERN})*`;

// #332: a spoken compound number in the tens ("twenty three", "forty
// seven") is a quantity and reads better as digits. Deliberately narrow -
// bare "twenty", hundred-scale numbers, years ("nineteen eighty four")
// and "X and Y" enumerations ("chapters one and two") are all left as
// words until the eval corpus (#171) can prove a wider pass doesn't
// mangle ordinary writing. This form has no such ambiguity: nobody says
// "twenty three" in prose meaning anything but 23.
const SPOKEN_TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SPOKEN_ONES = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};

// Any number word that, sitting either side of a "twenty three", means we
// are looking at something bigger or stranger than a plain two-digit count
// - a year ("nineteen eighty four"), a larger figure ("twenty three
// hundred"). Leave those alone.
const SPOKEN_NUMBER_CONTEXT =
  "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|" +
  "fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|" +
  "fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion";
const SPOKEN_NUMBER_PATTERN = new RegExp(
  `(?<!\\b(?:${SPOKEN_NUMBER_CONTEXT})[\\s-])` +
    "\\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\\s-]" +
    "(one|two|three|four|five|six|seven|eight|nine)\\b" +
    `(?![\\s-](?:${SPOKEN_NUMBER_CONTEXT})\\b)`,
  "gi",
);

function applySpokenNumbers(text) {
  return text.replace(SPOKEN_NUMBER_PATTERN, (_match, tens, ones) =>
    String(SPOKEN_TENS[tens.toLowerCase()] + SPOKEN_ONES[ones.toLowerCase()]),
  );
}

function applyCurrency(text) {
  // Combined form first, so a standalone "cents" pass below can't run on a
  // span this pass already consumed.
  text = text.replace(
    new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+dollars?\\s+and\\s+(${NUMBER_PHRASE_PATTERN})\\s+cents?\\b`, "gi"),
    (match, dollarsWords, centsWords) => {
      const dollars = parseNumberWords(dollarsWords);
      const cents = parseNumberWords(centsWords);
      if (dollars === null || cents === null || cents > 99) return match;
      return `$${dollars}.${String(cents).padStart(2, "0")}`;
    }
  );
  text = text.replace(new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+dollars?\\b`, "gi"), (match, words) => {
    const dollars = parseNumberWords(words);
    return dollars === null ? match : `$${dollars}`;
  });
  text = text.replace(new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+cents?\\b`, "gi"), (match, words) => {
    const cents = parseNumberWords(words);
    return cents === null || cents > 99 ? match : `$0.${String(cents).padStart(2, "0")}`;
  });
  return text;
}

function stripLeadingFillers(text) {
  const parts = text.split(SENT_BOUNDARY_SPLIT);
  const out = [];
  for (let part of parts) {
    let changed = true;
    while (changed && part) {
      changed = false;
      for (const filler of LEADING_FILLERS) {
        const match = part.match(new RegExp(`^\\s*${filler}\\b[,]?\\s+`, "i"));
        // Never strip if it would leave nothing behind.
        if (match && part.slice(match[0].length).trim()) {
          part = part.slice(match[0].length);
          changed = true;
        }
      }
    }
    out.push(part);
  }
  return out.join("");
}

const RUN_ON_CONNECTIVES = new Set(["so", "and", "but", "because"]);

function segmentSentences(text) {
  // Whisper punctuates short clips well but leaves long dictation as one
  // unbroken run-on, so a conjunction-based split is the highest-value rule
  // for the paragraph bucket. Known weakness (see #45): this can land a
  // boundary mid-clause on long paragraphs.
  if (text.split(/\s+/).filter(Boolean).length < 25) return text;

  const out = [];
  for (const sentence of text.split(SENT_END)) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length < 30) {
      out.push(sentence);
      continue;
    }
    const rebuilt = [];
    let run = [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const bare = word.replace(/,$/, "").toLowerCase();
      const remainder = words.length - i;
      // Split only when both the run so far AND the remainder are long
      // enough to stand alone, so we never strand a fragment.
      if (RUN_ON_CONNECTIVES.has(bare) && run.length >= 12 && remainder >= 8) {
        rebuilt.push(run.join(" ").replace(/,$/, "") + ".");
        run = [word.replace(/,$/, "")];
      } else {
        run.push(word);
      }
    }
    if (run.length) rebuilt.push(run.join(" "));
    out.push(rebuilt.join(" "));
  }
  return out.join(" ");
}

function applyVocab(text) {
  for (const [pattern, replacement] of VOCAB) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

// #321: user-maintained proper-noun / project-term corrections. Same idea as
// VOCAB above - a fixed "heard this, write that" table - but supplied at call
// time from Settings rather than hardcoded, because the terms are personal
// (someone's name, their project's vocabulary). Each entry is
// { heard, write }: a case-insensitive whole-word / whole-phrase match on
// `heard`, replaced with `write` exactly as typed. Deterministic like VOCAB;
// it only ever rewrites a phrase the user listed verbatim, it never guesses
// at near-misses (that needs the eval corpus, #171, and a different design).
const CORRECTION_WORD_CHAR = "[\\p{L}\\p{N}_]";

function termPattern(term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Word-boundary guard, but only on a side where the term actually ends in
  // a word character: "Nabil" won't match inside "Nabila", yet a term like
  // "C#" still matches with a space right after it.
  const lead = new RegExp(`^${CORRECTION_WORD_CHAR}`, "u").test(term) ? `(?<!${CORRECTION_WORD_CHAR})` : "";
  const trail = new RegExp(`${CORRECTION_WORD_CHAR}$`, "u").test(term) ? `(?!${CORRECTION_WORD_CHAR})` : "";
  return new RegExp(`${lead}${escaped}${trail}`, "giu");
}

function applyCorrections(text, corrections) {
  if (!Array.isArray(corrections)) return text;
  for (const entry of corrections) {
    const heard = typeof entry?.heard === "string" ? entry.heard.trim() : "";
    const write = typeof entry?.write === "string" ? entry.write : "";
    if (!heard) continue;
    // A function replacement so a `$` in the user's text stays literal.
    text = text.replace(termPattern(heard), () => write);
  }
  return text;
}

// For text that already had applyCorrections run and was then re-cased by a
// model: puts each written form back exactly as the user typed it. It never
// matches on the heard form, so a correction whose written form contains its
// heard form ("next" -> "Next.js") cannot apply twice.
function restoreWrittenForms(text, corrections) {
  if (!Array.isArray(corrections)) return text;
  for (const entry of corrections) {
    const write = typeof entry?.write === "string" ? entry.write.trim() : "";
    if (!write) continue;
    text = text.replace(termPattern(write), () => write);
  }
  return text;
}

function capitalise(text) {
  text = text.replace(/\bi\b/g, "I");
  text = text.replace(/\bi'(m|ve|ll|d)\b/g, (_match, suffix) => "I'" + suffix);
  const parts = text.split(SENT_BOUNDARY_SPLIT);
  return parts
    .map((part) => {
      // An opening quote from the transcript can sit before the sentence-start
      // letter without being it ("Hello, not "hello).
      const rest = part.replace(/^"/, "");
      const prefix = part.slice(0, part.length - rest.length);
      return rest && /[a-zA-Z]/.test(rest[0]) ? prefix + rest[0].toUpperCase() + rest.slice(1) : part;
    })
    .join("");
}

// The casing and punctuation tail of cleanup(), shared with the light edit:
// a model's reply is re-finished the same way rules text is, so macOS or a
// user correction's casing survives a model that re-cased it. A reply passes
// restoreCorrections, not corrections: the rules text already had them applied.
function finish(text, { oneLineBox = false, corrections, restoreCorrections } = {}) {
  text = capitalise(text);
  text = applyVocab(text);
  text = applyCorrections(text, corrections);
  text = restoreWrittenForms(text, restoreCorrections);
  text = oneLineBox ? text.replace(/\.\s*$/, "").replace(/\s+$/, "") : terminalPunct(text);
  text = text.replace(/ {2,}/g, " ");
  return text.trim();
}

function terminalPunct(text) {
  text = text.replace(/\s+$/, "");
  if (text && !".!?:".includes(text[text.length - 1])) {
    text += ".";
  }
  return text;
}

/**
 * @param {string} text - raw transcript from the transcription helper.
 * @param {object} [options]
 * @param {boolean} [options.oneLineBox] - AXTextField-style single-line
 *   field (#45 §2): no sentence breaks, no final full stop, no newline.
 * @param {{heard: string, write: string}[]} [options.corrections] - #321
 *   user-maintained term corrections from Settings, applied after the
 *   built-in vocabulary.
 * @param {boolean} [options.runOnSplit=true] - false skips the conjunction
 *   split of long run-ons, for text the light edit is about to punctuate.
 * @param {boolean} [options.englishRules=true] - #252. When false (the
 *   dictation is in another language), skip every English-specific rule -
 *   fillers, capitalisation, terminal punctuation - and
 *   just tidy whitespace, so the transcript is passed through rather than
 *   mangled.
 */
function cleanup(text, options = {}) {
  const oneLineBox = Boolean(options.oneLineBox);

  text = text.trim();
  // The transcription helper can hard-wrap its output; that's an STT-layer
  // artifact, not something the speaker said, and must go before anything
  // else runs.
  text = text.replace(/\s*\n\s*/g, " ");

  // #252: a non-English dictation gets whitespace tidy-up only. Everything
  // below assumes English words and English punctuation conventions.
  if (options.englishRules === false) {
    return text.replace(/ {2,}/g, " ").trim();
  }

  text = stripFillers(text);
  text = collapseRepeats(text);
  text = applyCurrency(text);
  text = applySpokenNumbers(text);
  text = stripLeadingFillers(text);
  if (!oneLineBox && options.runOnSplit !== false) {
    text = segmentSentences(text);
  }
  // Fixed casing is applied after sentence capitalisation so names such as
  // macOS keep their settled spelling even at the start of a dictation, and
  // #321 corrections run last so they can override a built-in VOCAB rule.
  return finish(text, { oneLineBox, corrections: options.corrections });
}

module.exports = {
  cleanup,
  STANDALONE_FILLERS,
  PHRASE_FILLERS,
  LEADING_FILLERS,
  VOCAB,
  SENT_END,
  SENT_BOUNDARY_SPLIT,
  stripFillers,
  collapseRepeats,
  parseNumberWords,
  applyCurrency,
  applySpokenNumbers,
  stripLeadingFillers,
  segmentSentences,
  applyVocab,
  applyCorrections,
  restoreWrittenForms,
  capitalise,
  terminalPunct,
  finish,
};
