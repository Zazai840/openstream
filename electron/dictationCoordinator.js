const { cleanup, finish } = require("./cleanup/rules");
const { checkEdit } = require("./lightEdit");
const { isBreakSafeApplication } = require("./breakSafety");
const { resolveEnglishCleanup } = require("./languages");

const {
  splitSentences,
  repairBreakIndices,
  MIN_PARAGRAPH_SENTENCES,
  repairListRange,
  renderStructuredText,
} = require("./paragraphBreaks");

function createDictationIntake(options) {
  const {
    transcription,
    contextDetection,
    breakPlacement,
    delivery,
    // #16: optional on purpose - most callers (and all of history before
    // #16) have no project vocabulary configured at all. Defaults to a
    // no-op that biases nothing, rather than forcing every caller/test to
    // know about vocabulary scanning.
    vocabulary = { getPrompt: () => "" },
    // #321: user-maintained term corrections from Settings. Optional and
    // defaulting to none, same as vocabulary - callers/tests that don't wire
    // it get ordinary cleanup with only the built-in vocabulary.
    corrections = { getEntries: () => [] },
    // #252: transcription input language. Optional; defaults to English, so
    // callers/tests that don't wire it get today's behaviour.
    language = { get: () => "en" },
    onDiagnostic = () => {},
    // #125: the spike found SmolLM2-1.7B over-triggers list detection (a list
    // flagged on 5 of 6 non-lists) and the live prompt is break-only for now,
    // so the model never returns a LIST line in production. The parse still
    // runs and its diagnostics still fire - that's the telemetry a future
    // prompt needs - but the range is only rendered when this is switched on.
    // See #125.
    listDetection = false,
    // #259: an optional user-supplied post-processing hook, the last
    // transform before delivery. Defaults to a no-op passthrough so
    // callers/tests that don't wire it see today's behaviour.
    postProcess = { run: async (text) => text },
    // ADR-0005: an optional model edit of the rules text. Absent, or on any
    // failure, the rules text is what gets delivered. Defaults to a no-op so
    // callers/tests that don't wire it see today's behaviour.
    lightEdit = null,
    // Parakeet already punctuates short clips well (ADR-0001), so a short
    // dictation never waits on the model.
    lightEditMinWords = 12,
  } = options;

  assertAdapter("transcription", transcription, "transcribe");
  assertAdapter("contextDetection", contextDetection, "getFocusContext");
  assertAdapter("breakPlacement", breakPlacement, "placeParagraphBreaks");
  assertAdapter("delivery", delivery, "deliver");
  assertAdapter("vocabulary", vocabulary, "getPrompt");
  assertAdapter("corrections", corrections, "getEntries");
  assertAdapter("language", language, "get");
  assertAdapter("postProcess", postProcess, "run");
  if (lightEdit) assertAdapter("lightEdit", lightEdit, "edit");

  let queue = Promise.resolve();

  // #355: recordStartBundleId is the app the caller resolved as frontmost
  // when the push-to-talk key went down - optional, so a caller that
  // doesn't capture it (or the tests) gets the old behaviour untouched.
  function complete(wavBuffer, recordStartBundleId) {
    const result = queue.then(() => processCompletedDictation(wavBuffer, recordStartBundleId));
    // An unexpected programming error must reject its own call without
    // preventing later completed recordings from leaving the queue.
    queue = result.catch(() => {});
    return result;
  }

  async function processCompletedDictation(wavBuffer, recordStartBundleId) {
    if (!wavBuffer || wavBuffer.byteLength <= 44) {
      return { status: "empty" };
    }

    // #252: the configured input language - a hint for the transcriber.
    const inputLanguage = language.get();
    emitDiagnostic("language.input", inputLanguage);

    let rawText;
    try {
      const vocabularyPrompt = vocabulary.getPrompt();
      emitDiagnostic("vocabulary.promptLength", vocabularyPrompt.length);
      // #322: the written side of each term correction is a name the user
      // wants spelled right, so it goes to the transcriber's names list too.
      const correctionNames = (corrections.getEntries() || []).map((entry) => entry.write);
      const transcript = await transcription.transcribe(wavBuffer, vocabularyPrompt, inputLanguage, correctionNames);
      if (typeof transcript !== "string") {
        throw new Error("transcription adapter returned a non-string transcript");
      }
      rawText = transcript.trim();
    } catch (error) {
      return failed("transcription", error);
    }

    if (!rawText) {
      return { status: "no-speech" };
    }

    // #401: whether the English cleanup rules run. For a named language this
    // is decided by the setting alone; for "auto" the transcript's own
    // script sharpens the call, since there's no detected-language API to
    // read instead.
    const englishCleanup = resolveEnglishCleanup(inputLanguage, rawText);
    emitDiagnostic("language.englishCleanup", englishCleanup);

    // #321: read the user's correction table once for this dictation and fold
    // it into every cleanup() call below (the main path and both salvage
    // paths), so a held transcript still gets the name spelled right.
    const correctionEntries = corrections.getEntries();
    emitDiagnostic("corrections.count", Array.isArray(correctionEntries) ? correctionEntries.length : 0);
    const clean = (text, opts) =>
      cleanup(text, { ...opts, corrections: correctionEntries, englishRules: englishCleanup });

    let focusContext;
    try {
      focusContext = await contextDetection.getFocusContext();
      if (
        !focusContext ||
        typeof focusContext.bundleId !== "string" ||
        typeof focusContext.isOneLineField !== "boolean"
      ) {
        throw new Error("context adapter returned an invalid focus context");
      }
      // #181: when the focused element wasn't AX-ready, isOneLineField is a
      // safe guess (deny breaks), not the real role. #227: the resolved
      // bundle id goes out too, so one failed dictation's console log names
      // the app context detection actually landed on.
      emitDiagnostic("context.bundleId", focusContext.bundleId);
      emitDiagnostic("context.axReady", focusContext.axReady !== false);

      // #355: record start to playback end is one continuous window. Any
      // keystroke or paste can be destructive in the wrong app - a TUI's
      // single-key shortcut, a chat box's Enter-to-send - even though the
      // words themselves are innocent, so a switch away from the app the
      // user was dictating into holds the transcript rather than guessing
      // which context to format it for.
      if (
        typeof recordStartBundleId === "string" &&
        recordStartBundleId.length > 0 &&
        recordStartBundleId !== focusContext.bundleId
      ) {
        emitDiagnostic("context.appSwitchedDuringDictation", `${recordStartBundleId} -> ${focusContext.bundleId}`);
        const salvaged = clean(rawText, { oneLineBox: false });
        if (!salvaged) {
          return { status: "no-speech" };
        }
        return {
          status: "held",
          text: salvaged,
          reason: `the frontmost app changed while you were dictating (was ${recordStartBundleId}, now ${focusContext.bundleId})`,
        };
      }
    } catch (error) {
      // #227: a context read that fails outright (the helper is down, or
      // nothing is frontmost) used to drop the transcript silently as a
      // `failed` outcome. We have the words - hold them for manual paste,
      // cleaned with the safe defaults (deny line breaks), exactly as a
      // failed delivery does.
      emitDiagnostic("context.failure", errorMessage(error));
      const salvaged = clean(rawText, { oneLineBox: false });
      if (!salvaged) {
        return { status: "no-speech" };
      }
      return {
        status: "held",
        text: salvaged,
        reason: `couldn't read the focused field: ${errorMessage(error)}`,
      };
    }

    const breakSafe = isBreakSafeApplication(focusContext.bundleId);
    emitDiagnostic("context.breakSafe", breakSafe);
    emitDiagnostic("context.oneLineField", focusContext.isOneLineField);

    // #307: when the focused element wasn't AX-ready, isOneLineField is a
    // guess, not a real role read - and the guess is "one-line" (#181). In a
    // break-safe app that guess is almost always wrong: the frontmost thing
    // is the document body, not a search box. Letting a wrong guess strip the
    // final full stop of a multi-sentence dictation would be wrong, so in a
    // break-safe app, don't let an AX *guess* stand in for a one-line field.
    // A real role read (axReady true) is still honoured either way, and
    // automatic break placement below stays on the raw guess - conservative.
    const oneLineGuessed = focusContext.isOneLineField && focusContext.axReady === false;
    const treatAsOneLine = focusContext.isOneLineField && !(breakSafe && oneLineGuessed);
    if (focusContext.isOneLineField && !treatAsOneLine) {
      emitDiagnostic("context.oneLineGuessOverridden", focusContext.bundleId);
    }

    let finishedText = clean(rawText, {
      oneLineBox: treatAsOneLine,
    });
    if (!finishedText) {
      return { status: "no-speech" };
    }

    // ADR-0005: the text the rules produced, kept so history can offer it
    // back if the edit ever reads wrong. Set only when an edit was applied.
    let original;
    const editCandidate =
      lightEdit && englishCleanup && finishedText.split(/\s+/).length >= lightEditMinWords;
    if (editCandidate) {
      // The conjunction split is skipped here: the model punctuates run-ons
      // itself, and the split lands mid-thought ("... posture. And preserving").
      const unsplit = clean(rawText, { oneLineBox: treatAsOneLine, runOnSplit: false });
      try {
        const reply = await lightEdit.edit(unsplit);
        if (typeof reply !== "string") {
          throw new Error("light-edit adapter returned a non-string reply");
        }
        const verdict = checkEdit(unsplit, reply);
        if (verdict.ok) {
          emitDiagnostic("lightEdit.applied", { removed: verdict.removed });
          original = finishedText;
          finishedText = finish(reply, {
            oneLineBox: treatAsOneLine,
            restoreCorrections: correctionEntries,
          });
        } else {
          emitDiagnostic("lightEdit.rejected", verdict.reason);
        }
      } catch (error) {
        emitDiagnostic("lightEdit.failure", errorMessage(error));
      }
    }

    const sentences = splitSentences(finishedText);
    const eligibleForBreakPlacement =
      // #252: the rewrite model's break-placement prompt is English. Skip it
      // for a non-English dictation rather than feed it text it can't parse.
      englishCleanup &&
      breakSafe &&
      !focusContext.isOneLineField &&
      // Two paragraphs of the minimum size need 4 sentences, so a shorter text
      // cannot keep a break and the model call would be wasted. A list range
      // (listDetection) still renders from 3.
      sentences.length >= (listDetection ? 3 : 2 * MIN_PARAGRAPH_SENTENCES);

    if (eligibleForBreakPlacement) {
      try {
        const reply = await breakPlacement.placeParagraphBreaks(sentences);
        if (typeof reply !== "string") {
          throw new Error("break-placement adapter returned a non-string reply");
        }
        const breaks = repairBreakIndices(reply, sentences.length);
        emitDiagnostic("paragraphBreaks.formatValid", breaks.formatValid);
        emitDiagnostic("paragraphBreaks.repairUsed", breaks.repairUsed);
        // #125: the reply may also carry a list-boundary claim (BREAKS: /
        // LIST: two-line contract). repairListRange fails closed - a range we
        // cannot read cleanly comes back null - and rendering is gated off by
        // default until a prompt exists that the model handles (see above).
        const list = repairListRange(reply, sentences.length);
        emitDiagnostic("listBoundaries.formatValid", list.formatValid);
        emitDiagnostic("listBoundaries.repairUsed", list.repairUsed);
        const listRange = listDetection ? list.range : null;
        if (breaks.indices.length > 0 || listRange) {
          finishedText = renderStructuredText(sentences, {
            breakIndices: breaks.indices,
            listRange,
          });
        }
      } catch (error) {
        emitDiagnostic("paragraphBreaks.failure", errorMessage(error));
      }
    }

    // #259: the last transform before delivery, and optional - most callers
    // have no hook configured and postProcess.run() is a no-op passthrough.
    // A failure or timeout never blocks delivery: it falls back to the text
    // as it stood before the hook ran, logged but not surfaced to the user.
    try {
      let hooked = await postProcess.run(finishedText);
      if (typeof hooked !== "string") {
        throw new Error("post-process hook adapter returned a non-string result");
      }
      emitDiagnostic("postProcess.applied", hooked !== finishedText);
      // The hook runs after break placement, so its newlines have not been
      // through the break check; apply the same rule here.
      if (!breakSafe || focusContext.isOneLineField) {
        hooked = hooked.replace(/\s*\n\s*/g, " ").trim();
      }
      // The original is the text from before the model edit. If the user's
      // script then changed the text (a redaction filter, say), keeping the
      // original would bypass the script on disk and on the clipboard.
      
      if (hooked !== finishedText) original = undefined;
      finishedText = hooked;
    } catch (error) {
      emitDiagnostic("postProcess.failure", errorMessage(error));
    }

    // A hook can deliberately return empty text (a redaction filter that
    // decides there's nothing left to say) - treat that the same as the
    // no-speech check earlier, rather than delivering nothing.
    if (!finishedText) {
      return { status: "no-speech" };
    }

    try {
      // #355: pass the bundle just confirmed as frontmost, so the helper's
      // own abort check (which watches for the app changing again, this
      // time mid-injection) has a fresh baseline rather than none at all.
      const deliveryResult = await delivery.deliver(finishedText, focusContext.bundleId);
      if (deliveryResult?.kind === "inserted") {
        return { status: "delivered", text: finishedText, ...(original && { original }) };
      }
      if (deliveryResult?.kind === "held") {
        return {
          status: "held",
          text: finishedText,
          ...(original && { original }),
          reason: typeof deliveryResult.reason === "string" ? deliveryResult.reason : "delivery could not proceed",
        };
      }
      throw new Error("delivery adapter returned an invalid result");
    } catch (error) {
      const reason = errorMessage(error);
      emitDiagnostic("delivery.failure", reason);
      return { status: "held", text: finishedText, ...(original && { original }), reason };
    }
  }

  function emitDiagnostic(name, value) {
    try {
      onDiagnostic(name, value);
    } catch {
      // Diagnostics must never change the Dictation outcome.
    }
  }

  return { complete };
}

function failed(stage, error) {
  return { status: "failed", stage, reason: errorMessage(error) };
}

function errorMessage(error) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "unknown error";
}

function assertAdapter(name, adapter, method) {
  if (!adapter || typeof adapter[method] !== "function") {
    throw new Error(`Dictation intake requires ${name}.${method}()`);
  }
}

module.exports = { createDictationIntake };
