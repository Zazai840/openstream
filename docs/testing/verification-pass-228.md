<a id="pre-launch-verification-pass--results"></a>
# Pre-launch verification pass: results

> **A record, not a current setup.** This is the pass on `v1.0.0`. Since then the rewrite model is Qwen3 1.7B ([ADR-0005](../adr/0005-word-checked-light-edit.md)), its server uses a random loopback port with a per-launch key, and long dictations also pay for the light edit, so the latency figures below are for short dictations. Current timing figures are in the [How OpenStream works guide](../guide/how-it-works.md).

Issue `upstream #228`. The manual checks CI cannot
drive, run against a clean pull of `main` shortly before the `v1.0.0` tag. The individual
procedures live in the other files in this folder (the voice-edit matrix has no procedure file here; its results are below) ([hotkey-transcribe](hotkey-transcribe-manual-check.md),
[settings-hotkey-remap](settings-hotkey-remap-manual-check.md),
[ide-terminal](ide-terminal-dictation-227.md),
[break-safe apps](break-safe-apps-settings-19.md)); this file records what the pass found.

## Environment

- Apple Silicon MacBook Pro, macOS 14+, source build (`git clone` … `npm start`).
- Run twice: from a plain Terminal, and from the VS Code integrated terminal.
- Transcription: Parakeet TDT 0.6b v3 (CoreML / ANE, via FluidAudio , [ADR-0003](../adr/0003-parakeet-for-transcription.md)).
  First run downloaded the model bundles (~470 MB); subsequent runs load from the FluidAudio cache.
- Rewrite model: SmolLM2-1.7B, `llama-server` on 127.0.0.1:8179.

## Passed

| Area | Result |
|---|---|
| **Basic dictation** | Text lands at the cursor. Tray goes recording → transcribing → idle; the overlay appears with a sound meter that tracks the voice. |
| **Break safety (allowed)** | A spoken "new paragraph" lands as a real break in TextEdit and in a Notes note body. `context.bundleId` correctly names the app. |
| **Break safety (denied)** | The same command in Terminal is dropped. The text runs on as one line, nothing is submitted, and the console logs `[dictation] context.breakCommandDropped: com.apple.Terminal`. |
| **The Notes regression (`upstream #307`)** | Fixed. `context.bundleId: "com.apple.Notes"` identifies the app, and the paragraph break lands. The feature had been broken for weeks because context detection resolved the wrong frontmost app (see below). |
| **Spoken breaks with a pause (`upstream #320`)** | Fixed. "first line … *pause* … new paragraph … *pause* … second line" produces `First line\n\nSecond line.` without a stray period at the start of the new line. Parakeet's prosody-driven punctuation used to leave one there. |
| **Bullet points** | "shopping list, bullet point, milk, bullet point, eggs" → `Shopping list\n- Milk\n- Eggs.` |
| **Voice editing (`upstream #17`)** | "make this uppercase" → `HELLO WORLD`; "wrap this in quotes" → quoted; an unrecognised command leaves the selection untouched with a brief overlay message; with nothing selected, push-to-talk is ordinary dictation. |
| **IDE-terminal dictation (`upstream #227`)** | Launched from VS Code's integrated terminal, dictating into TextEdit puts the text in TextEdit, not stuck on VS Code. |
| **Latency** | Warm dictations took 150 to 260 ms from release to cursor, within the one-second budget. Parakeet transcription alone took about 150 to 300 ms on a short clip. Browser targets add a roughly 400 ms settle before paste. See the Google Docs section below. |
| **Window-close JavaScript error** | Fixed in `upstream #330`. Closing the app, including when an editor kills its integrated terminal, no longer opens Electron's error dialog. The teardown-race exception is logged in the terminal instead. |

<a id="findings-moved-to-v11--not-launch-blockers"></a>
## Findings moved to v1.1: not launch blockers

| Finding | Detail | Tracked |
|---|---|---|
| **Cold first dictation** | The first dictation after launch takes ~1.3-1.8 s and its context read falls back to the NSWorkspace tracker, because the system-wide AX read returns `kAXErrorCannotComplete` (-25204) until an app-scoped AX call has thawed the messaging channel. Every dictation after the first is instant and resolves context from AX. Two warm-up attempts shipped (`upstream #329`, `upstream #331`); the residual is `upstream #333`. A stale tracker could give the wrong break-safe verdict. This failure mode was narrow and did not occur in testing. **Fixed since; the cause given here was wrong, see [below](#the-cold-first-dictation-explained).** |
| **Transcription accuracy on short clips** | Parakeet mishears proper nouns and some words on brief utterances ("world" → "Wald", "Nabil" → "Nabeel"). | `upstream #321` (correction table), `upstream #322` (FluidAudio keyword boosting), `upstream #171` (eval corpus to measure it) |
| **Spoken numbers spelled out** | "twenty three" produces "twenty three", not "23". The rules engine only converts number words in a currency context today. | `upstream #332` |

## Not run

- **Push-to-talk shortcut remapping** (`upstream #198`) , Zazai's area. The known edge (a chosen shortcut can still interfere with ordinary typing in some configurations) is v1.1 polish.

## Root cause worth recording: the frontmost-app tracker

The Notes regression (`upstream #307`) and the cold-start finding had the same underlying cause. Context detection used to get the frontmost app from `RealAppSwitchTracker`, which then polled `NSWorkspace.shared.frontmostApplication`. That value could lag or freeze on the app that was frontmost when OpenStream launched from a terminal, as in the `upstream #113` and `upstream #173` class of bug. Injection resolved the focused element again for delivery, so the text landed correctly while the break-safe verdict used the wrong app.

The fix (`upstream #318`) reads the focused application from the system-wide AX element (`kAXFocusedApplicationAttribute`), the same source injection uses. The system-wide read remains the primary answer for context detection. `RealAppSwitchTracker` still supplies the `upstream #62` settle guard, which stops character-by-character typing during an app switch, and provides a fallback when AX cannot report the focused app. It observes workspace activations on the main run loop while a serial worker handles stdin and injection.
## The cold first dictation, explained

The accessibility helper had no connection to the macOS window server when it started, and the system-wide read of the focused app returns -25204 for as long as a process has none. Neither waiting nor an app-scoped read opens one. The first dictation cleared the fault because its synthetic paste did, which is why both warm-up attempts failed. The helper now connects at start (`NSApplication.shared` in `main.swift`) and the warm-up is gone.

## Found after the pass: Google Docs (`upstream #368`)

The pass did not cover Google Docs, a difficult target. None of its procedures used Docs. A user reported that dictation into a Google Doc did nothing after the first attempt.

Docs renders the document to a `<canvas>` and manages keystrokes through a hidden `contenteditable` iframe it fully controls, so the injection ladder mishandled it three ways:

- **Rung 1 trusted a silent AX write.** `kAXSelectedTextAttribute` set on Docs' focused element returned `.success` and did nothing; the engine reported `delivered, verified`. Rung 1 now reads the field back and only claims success if the text is actually there (`upstream #369`).
- **The browser check read the wrong source.** A paste-first list for browser bundles skips rung 1. It consulted the frontmost-app tracker, the same lagging source described above, so it missed Chrome. When rung 1 *did* land the write in Docs but the value didn't reflect it, verification failed and the fall-through paste inserted the text a second time. `FieldInfo` now carries the bundle id of the app that owns the focused element, resolved from its pid (`upstream #370`).
- **The paste fired too soon.** Once the AX channel is warm, injection runs about 150 ms after hotkey release. That is before Docs re-focuses its editing iframe, so the synthetic Cmd+V landed nowhere. The first dictation only worked because the cold-start delay pushed it past that window. There is now a 400 ms settle before pasting into a browser, and the keystroke synthesis moved to a private `CGEventSource` so a still-settling hotkey modifier can't turn the Cmd+V into Cmd+*modifier*+V (`upstream #370`).

Verified: dictation into a Doc lands once, on every dictation. Browser dictations now take ~880 ms release-to-cursor (the settle plus the paste), inside the 1 s budget.
