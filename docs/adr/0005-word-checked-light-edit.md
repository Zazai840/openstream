---
status: accepted
supersedes: the "no model rewrites dictated words" part of ADR-0001
---

# A light model edit, kept honest by a word check

At the time of this decision, people had to fix missing commas, stray capitals, run-on sentences, and repeated starts such as "change the changing the" after delivery. Parakeet's punctuation is final, and rules cleanup only strips fillers and single-word repeats. No later stage repaired sentences. The conjunction split in rules cleanup also made one long dictation worse by splitting it mid-thought.

## Decision

After rules cleanup, a dictation of **12 words or more** in English goes to the rewrite model server once more, and the model may only add or fix punctuation and capitals, split run-ons, and delete words the speaker abandoned or repeated. The reply is accepted only if it passes the **word check** (`electron/lightEdit.js`):

- every word of the reply is a word of the rules text, in the same order (case, punctuation and hyphen splits are ignored);
- at most one word in six was removed.

If the reply is rejected, the request fails or times out, the server is down, or the dictation is over 200 words, OpenStream delivers the rules text instead. The edit never blocks delivery or adds a line break. Paragraph breaks remain the responsibility of break placement. When the edit passes, the conjunction split is skipped (the model punctuates run-ons itself), and the reply is passed through the same casing, vocabulary, correction and final-punctuation steps as rules text.

History records the rules text beside the delivered text, with a **Copy original** button, so an edit that reads wrong can be recovered without redictating.

The model in the rewrite role is **Qwen3 1.7B** (Q4_K_M, Apache 2.0), replacing SmolLM2 1.7B, with thinking disabled per request. In tests at temperature 0, SmolLM2 invented words (it changed the ending to "change the formatting"); Qwen3 1.7B kept the speaker's words on 5 of 5 texts and added 0.5-1.3 s; Qwen3 4B passed 4 of 5 and added 1.2-3.0 s. Those texts were one real dictation and four written sentences, so the sample is small.

## What this supersedes

[ADR-0001](0001-no-llm-in-the-dictation-path.md) kept two things apart that this decision joins: it said no model rewrites dictated words, and it rested that on measurements of 1B-class and Llama models that edited meaning on clean input. That part no longer holds. What still holds: Parakeet already punctuates short clips well, so short dictations (under 12 words) never wait on a model; and rules cleanup stays the deterministic first step and the fallback. The model is trusted with punctuation, never with wording, and the word check is what makes that safe: it turns a model that might rewrite into one that can only remove or keep.

## Consequences

- A long dictation now pays a model call: about 0.5-0.7 s on texts of about 30 words and 2.0-3.7 s on 120-190 words, measured with Qwen3 1.7B on a laptop. In an app where paragraph breaks are allowed and the text has 4 or more sentences (two paragraphs of at least 2), break placement runs after the edit and adds 0.3-1.1 s (limit 1.5 s), so the two waits stack. That is past the one-second end-to-end target ADR-0001 set for long dictations; it is the price, accepted by the project owner, of text that needs no fixing by hand, and why the edit stops at 200 words. Short dictations (under 12 words) never wait on the model.
- The check cannot see a removed word that carried meaning (within the cap) or a misplaced comma. Removal is capped and History keeps the original for this reason.
- The model is not deterministic; tests cover the check and the fallbacks, not the model's wording.
- Break placement now runs against Qwen3 instead of the model spikes #67 and #125 were measured on, and measured worse. On the twelve spike #67 samples a real Qwen3 1.7B server replied in the right format 11 of 12 times (one reply was cut off by the 32-token limit), but it breaks more often than the reference paragraphing and hit 11 of the 22 reference breaks while placing 2-10 breaks where the reference has 1-3. Replies took 0.28-1.1 s (more than the adapter's old 300 ms limit, now 1.5 s in the app). The extra breaks are a taste cost, not a loss of words, and the existing break-safe rules still apply. The project owner chose to keep Qwen3 for breaks and have the model keep choosing where the topic shifts, with one fixed limit: a break is dropped if it would leave a paragraph of fewer than 2 sentences (`repairBreakIndices`). A five-sentence dictation for which the model asked for breaks before sentences 2, 3, 4 and 5 now splits once, before sentence 3. A prompt asking for fewer breaks did not change the model's replies in a test on the same twelve dictations.
- Measured on the light edit with a real Qwen3 1.7B server: of the five test texts three passed the word check and two were rejected (in one the model changed "in" to "with", in the other it added "the" and "one"), so those two paste the rules text. The project owner chose to ship the edit as built, and to tidy the prompt later; the word check stays strict. Long dictations (120-190 words) took 2.0-3.7 s, inside the timeout allowance of 5-7 s.
- A Mac that already downloaded SmolLM2 keeps the unused file in the app's models folder.
