# openstream

A local-first voice dictation app for macOS. The user holds a key, speaks, and the spoken words are placed into the frontmost application. Audio and dictated text stay on the Mac. If the user opts in to the failure count, OpenStream sends one fixed code word when a press ends without text.

## Language

### The dictation act

**Dictation**:
One complete act of speaking and having the resulting text placed at the cursor. Begins when the user presses the push-to-talk key and ends when the text lands.
_Avoid_: Utterance, recording, session

**File transcription**:
A second, distinct mode (#253): the user drops or picks an existing audio file and gets a transcript back, rather than speaking live at the cursor. Shares the transcription engine and its resident model with Dictation, but nothing else - no cursor, no cleanup rules, no break placement, no push-to-talk. One file transcribes at a time; a long one can transiently delay a concurrent Dictation, since both use the same resident model.
_Avoid_: Batch transcription, offline transcription (accurate but not the term used here), import

**Dictation latency budget**:
The time from the end of speech to the text arriving at the cursor. The product targets less than one second, including the cost of placing the text. Long dictations with a light edit can exceed that target.
_Avoid_: Response time, turnaround

**Provisional text**:
The text the transcription model server has produced before the user releases the key. More audio can change it, so it is never placed at the cursor and never shown to the user.
_Avoid_: Partial transcript, interim result, draft, streaming text

**Push-to-talk overlay**:
The panel shown while the user holds the key. It is the surface the app speaks to the user on during a dictation.
_Avoid_: HUD, popup, indicator

**Held result**:
The finished text from a completed recording that could not be placed at the cursor. It remains in the Push-to-talk overlay so the user can dismiss it; the text is already on the clipboard. It is not a Dictation because the text did not land.
_Avoid_: Failed dictation, lost text

**Recording history** (#136):
A local, persistent log of recent dictations - delivered and held alike - kept so a mis-delivery or a misheard word is recoverable without redictating. Distinct from a Held result: a Held result is one live entry in the overlay that disappears on dismiss; history is a running log a delivered dictation joins too, bounded by a retention policy (#264) rather than curated - a configurable count cap and time window, both user-adjustable in Settings, whichever is hit first.
_Avoid_: Transcript log, clipboard history

**Failure count** (ADR-0006):
One fixed code word sent when a push-to-talk press ends without text at the cursor, so the maintainer knows how often that happens and roughly why. Off until the person says yes. It carries nothing about the person, and nothing is sent for a Dictation, which succeeded.
_Avoid_: Analytics, error report, crash report

### Calls

**Call**:
A conversation on a call app (Zoom, Teams, FaceTime, Slack huddle and similar) or in a browser window whose title names one. The call helper notices it when the app takes the microphone; a browser counts only when a window title names a call, because browsers take the mic for many other reasons. Detection needs no permission beyond Accessibility, which dictation already holds; the Detect calls setting turns it off.
_Avoid_: Meeting, session

**Call prompt**:
The non-activating pill that asks "Transcribe this call?" with Transcribe and Not now. Nothing is recorded before Transcribe is pressed, and Not now is not asked again during the same call. A dictation in progress keeps the pill; the prompt waits for it.
_Avoid_: Notification, banner

**Call recording**:
Two audio files written until the call ends or Stop is pressed: the microphone with voice processing (echo cancelled, so the other side is not in it) and a Core Audio process tap of the call app's sound only. The tap needs System Audio Recording, requested in onboarding and never blocking dictation; without it only the user's side is recorded and the pill says so. Needs macOS 14.4 or later.
_Avoid_: Meeting audio, system audio capture

### Model processes

Named by the role they fill, never by the model that currently fills it. Which model occupies a role is a separate, still-open question.

**Transcription model server**:
The process that turns captured audio into text. Currently `transcription-helper`, running the model the user picked in Settings from the five in `electron/modelCatalog.js`, all via FluidAudio. The default is Parakeet TDT 0.6B v3. ADR-0003 records the original selection of that model.
_Avoid_: whisper, STT engine, the transcriber

**Rewrite model server**:
The process that rewrites existing text on request. During ordinary dictation it decides break placement and, for long dictations, makes the **light edit**. Fills the role currently held by `llama-server`, running Qwen3 1.7B (ADR-0005).
_Avoid_: llama-server, the LLM, cleanup model

**Model supervisor**:
The single component that owns the lifecycle of every model server: starting it, restarting it after a crash or a settings change, and releasing it. It keeps retrying a crashed server, but after several fast failures in a row it reports the server as **failed** so the app can say so rather than sit silent (#254).
_Avoid_: Process manager, runner, daemon

**Resident**:
A model server that is already loaded and waiting, so a request pays inference cost only and never model-load cost.
_Avoid_: Warm, preloaded, cached

**Idle release**:
Shutting a model server down after a configurable period without a dictation, so it holds no memory between bursts of use (#257). The next dictation reloads it and pays the one-time warm-up. Off by default - the resident design (ADR-0002) is the norm; this is opt-in for machines that mind the ~1 GB.
_Avoid_: Eviction, unloading, timeout kill

**Call transcript**:
An ordered list of turns, each labelled **You** or **Speaker 1..N**, built from two tracks of one call: the mic track is You, and the call-app track is split into speakers by FluidAudio's offline diarizer, numbered by who spoke first. Both tracks are transcribed in 5-minute chunks with word timings, so a dictation is served between chunks. Diarization is unreliable on short turns: a voice heard for about 5 s can come back as a separate speaker.
_Avoid_: Meeting transcript, diarized dictation

**Meeting summary**:
The model-written overview, decisions, action items and open questions of a call, each item linked to a time in the call transcript. Qwen3 4B writes it in its own llama-server (8,192-token window), started when a call ends and stopped after; the weights (about 2.5 GB) download on the first summary. A long call is summarised in chunks, then the parts are merged. The transcript stays the record: the page labels the summary as model-written. Once the transcript is saved the call audio is deleted, so a failed summary is retried from the text.
_Avoid_: Minutes, meeting notes

**Calls page**:
Lists recorded calls by day; opening one shows the summary above the transcript, with rename speaker (the name replaces the label in the transcript and summary), Copy and Export as Markdown. Hidden below macOS 14.4.

### Cleanup

**Rules cleanup**:
Deterministic, non-model text tidying applied to every English dictation. Costs under a millisecond. It does all cleanup except break placement and the light edit, which the rewrite model server decides and performs. It is English-specific (filler words, repeats, capitalisation), and it interprets no spoken commands: the text is the words that were said, cleaned, so a dictation in another language (#252) skips it and gets whitespace tidy-up only. In "auto" mode that call is sharpened by the transcript's own script (#401) rather than guessed from the setting alone - there is no detected-language API to ask instead.
_Avoid_: Post-processing, formatting pass

**Light edit**:
A model pass after rules cleanup on English dictations of 12 words or more (ADR-0005). It may fix punctuation and capitals, split run-ons and delete abandoned or repeated words, and nothing else. The **word check** accepts its reply only if every word is one the speaker said, in order, with at most one word in six removed; otherwise the rules text is used. History keeps the pre-edit text as the original.
_Avoid_: LLM cleanup, rewrite, polish

**Term correction**:
A user-supplied "heard this, write that" pair (#321), applied during rules cleanup after the built-in vocabulary. It rewrites one exact word or phrase the transcription reliably gets wrong, most often a name. Deterministic and literal - it never guesses at a near-miss it was not told about.
_Avoid_: vocabulary biasing (that acts during transcription, not after), autocorrect, dictionary

**Context detection**:
Resolving the frontmost application and the focused field via the macOS Accessibility API. It is the input to break-safe determination, not the decision itself: it reports the bundle id and the AX role, and what is done with them is defined separately.
_Avoid_: App detection, focus detection, context

**Break-safe application**:
An application where inserting a line break does not submit or send. Anything that would put a newline at the cursor - an automatically placed paragraph break - happens only in these. Every application is treated as unsafe until it is listed.
_Avoid_: Allow-listed app, multi-line app, safe app

**Break placement**:
The choice of where paragraph breaks belong in one dictation. The rewrite model server decides it, and answers with sentence numbers rather than with text.
_Avoid_: Paragraph inference, auto-formatting, LLM cleanup

**Post-processing hook** (#259):
An optional, user-supplied script the finished text is piped through (stdin in, stdout out) as the very last step before delivery - after rules cleanup and break placement, not instead of them. Unlike those, it is off by default, arbitrary (the script can do anything, including call out to a local model), and never blocks delivery: a failure, a timeout, or a missing script falls back to the text as it stood before the hook ran.
_Avoid_: Post-processing plugin, middleware, filter
