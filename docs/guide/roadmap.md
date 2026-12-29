# Roadmap

> **Current state:** the latest release is `v1.3.0`. This roadmap preserves the original plan and its progress notes. Its unchecked items are historical and do not necessarily represent current work. Check the [issues page](https://github.com/Zazai840/openstream/issues) for current tasks. For current model decisions, see [ADR-0003](../adr/0003-parakeet-for-transcription.md) and [ADR-0005](../adr/0005-word-checked-light-edit.md).

The original plan split work between two contributors. It began with a shared vertical slice, then divided work into two tracks. Each phase was meant to end with a tagged, runnable build. The track assignments were intended to change based on contributor interest.

## Ground rules

These rules describe the original plan. They are not a statement of the current contribution or release process.

- Every PR is reviewed by the other person before merge. No self-merges. This is what "human devs held accountable" means in practice.
- Every phase ends with a tagged build (`v0.1`, `v0.2`, ...) that actually runs, even if narrow. Don't let a phase balloon past its goal.
- If a track's task is blocked or boring, swap. Don't stall.

---

## Phase 0: Bootstrap (both, together, target: 2-3 days)

Get to "clone and build" for both of you before splitting up.

- [ ] Electron + React + TypeScript (Vite) scaffold, menu bar tray app shell (no functionality yet)
- [ ] whisper.cpp integrated: build script **compiles whisper.cpp from source at a pinned tag** and fetches `ggml-base.en.bin` from a **pinned Hugging Face revision**, SHA-256 verified (no prebuilt macOS arm64 binary is published - see #30), **resident `whisper-server` started at app launch and supervised for the life of the app** (not a per-dictation subprocess - see #29), one hardcoded hotkey triggers record → transcribe → print to console
- [ ] GitHub Actions workflow: build check on every PR
- [ ] Branch protection on `main`: PRs required, one review required

**Definition of done:** both of you can `git clone`, `npm install`, hit a hotkey, and see transcribed text in the console.

---

## Phase 1: v0.1 - "It types" (both, split trivially, target: ~1 week)

- [ ] Global push-to-talk hotkey handling via native macOS helper binary (**Person A**)
- [ ] Text injection at cursor via native Accessibility API helper (**Person B**)
- [ ] Menu bar tray icon states: idle / recording / transcribing (either)
- [ ] Push-to-talk overlay shows a **live sound level** while the key is held - **added by #31.** Provisional text is never shown and never injected; the level is the only in-dictation feedback, because the user is looking at the target app rather than reading
- [ ] Audio capture feeds the transcription model server **in parts during speech**, not one file at key release - **added by #31**, so the latency budget pays for the final part only. Assumption under test in #76; if it fails, whole-recording capture is the fallback. Also a new requirement on #33

**Definition of done:** a DMG that lets anyone dictate plain text into any app. No context-awareness yet, no LLM cleanup yet. But it's a real, usable, shippable tool. Tag `v0.1`.

---

## Phase 2: v0.2 - Split into two tracks (target: 2-3 weeks)

### Track A: Input & Delivery
Owns: audio capture, STT, text delivery, packaging.

- [ ] Harden the build-time compile + model fetch: cached artifacts, re-verification on rebuild, loud failure messages. **No first-launch download and no progress UI** - #30 moved model acquisition entirely into the build
- [ ] ~~Support multiple whisper.cpp model sizes; settings toggle for speed versus accuracy~~ - **removed by #30.** One model, `ggml-base.en.bin`. The setting existed so low-RAM Macs could dodge the 2 GB LLM, and that LLM left the dictation path in #24; `small.en` is ~3x the work and would put long dictations past the sub-1s budget
- [ ] Harden text injection across app types. This breaks in Electron apps, terminals, and some Java/Swing apps; needs real cross-app testing
- [ ] Decide the injection mechanism itself, its guard against a stale target, and what the user sees when injection fails (`upstream #62`). The hardening item above assumes a mechanism that has never been chosen

### Track B: Intelligence
Owns: context awareness, prose cleanup rules, break safety.

- [ ] Accessibility API: native helper detects the frontmost app + focused field type. **No discrete modes** - #45 deleted terminal mode and editor mode, and #44 closed as invalidated on the same finding. What detection feeds is a break-safe allow-list keyed on bundle id, plus a one-line-field modifier from the AX role
- [ ] One prose rules-cleanup profile applied to every dictation, plus two modifiers (one-line field; break-safe app). Break placement in long dictation is asked of the **rewrite model server**, which answers with sentence numbers and never with text - see #45, #13, #67. **Resolved:** the `llama-server` plumbing shipped with the break-placement work (see Phase 3), so break placement is live and this track is no longer rules-only
- [ ] Prompt design + a small eval set to judge rewrite quality before/after changes

**Definition of done:** Track A ships more reliable, faster, easier-to-install dictation. Track B ships visibly smarter output. Tag `v0.2`.

---

## Phase 3: v0.3, Deepen (done, tagged `v0.3`)

Same tracks, harder problems. This is where it got genuinely complex.

- ~~**Track A:** codebase vocabulary scanner~~ - **moved to the After-v1.0 backlog.** Built and unit-tested (#16, PR #185), but deprioritised - an MVP needs plain dictation working excellently first. The Settings UI is unhooked, not deleted; the scanning/caching/pipeline wiring stays in place.
- **Track B:** `llama-server` plumbing - **done** (folded into the break-placement work already shipped in Phase 2).
- **Track B:** voice-driven editing. **Shipped as a deterministic spoken-command transform layer** (#17, PR #225). The `upstream #222` spike (later, SmolLM2 was replaced by Qwen3 1.7B in ADR-0005) measured SmolLM2-1.7B failing to follow a rewrite instruction reliably (returned the selection unchanged 6-7/15, or with an example did the wrong transform), and the commands it *did* handle - case conversions, wraps - are pure string transforms that need no model. So v0.3 ships those deterministically, no rewrite model call; semantic commands ("shorter", "fix grammar") are deferred behind a better model in the rewrite role (#222, → Phase 4).
- **Track B:** #173 (IDE-terminal app-switch tracking). **Fixed** (#226). The notification observer was on a run loop the helper never pumps; replaced with a direct poll.
- **Pulled forward from Phase 4:** the desktop app UI. A resizable, navigable window (Home + Settings, toolbar tabs, a design-token layer, an application menu, regular Dock app). Designed on the `upstream #206` map, built in #212/#220.

**Definition of done:** the deterministic subset of voice editing for existing text ships. **Manual verification** (the voice-edit matrix, IDE-terminal dictation, the end-to-end dictation pass) is deliberately deferred to a single pre-launch pass (`upstream #228`) rather than gating the tag. `v0.3` tagged at the feature-complete point.

---

## Phase 4: v1.0 - Polish & launch (both, target: 1-2 weeks)

> **Update (late Phase 4).** Three decisions changed the shape below:
> - **Transcription moved to Parakeet TDT 0.6b v3** (CoreML / Neural Engine, via FluidAudio - `upstream #317`, [ADR-0003](../adr/0003-parakeet-for-transcription.md)), replacing `whisper base.en`. The "After v1.0" Parakeet line is now history. macOS floor rose to 14.
> - **v1.0 ships as a source repo, not a distributed app.** Devs clone and build. No DMG focus, no Gatekeeper story. Code signing / notarisation / Homebrew (`upstream #11`) moved to **v2.0** - it only matters once OpenStream is something you download rather than build.
> - **The eval corpus (`upstream #171`) and the semantic-voice-edit spike (`upstream #222`) moved to v1.1.** Neither blocks a beta.
>
> What's left for the tag: `upstream #228` verification pass, the demo recording (`upstream #21`), the stray-punctuation fix (`upstream #320`), then `upstream #22`.

- [x] **Permission state check**. The app probes all three grants at launch (functionally, since a System Settings toggle can read ON while the binary is denied) and blocks on Accessibility / Input Monitoring, opening on a Permissions screen; `npm run doctor` runs the same check from the terminal (`upstream #47`). The rebuild/TCC-identity problem (`upstream #46`, `upstream #88`) is documented, not solved. It is a source-only fact of life.
- [x] **Settings UI complete.** It included hotkey remapping (Zazai's `upstream #218`), an editable break-safe app list with a native app picker (`upstream #19`), and launch-at-login (`upstream #135`). It had no mode rules (`upstream #45`) or model choice (`upstream #30`).
- [x] **Release automation**. A `v*` tag builds an unsigned arm64 DMG and cuts a GitHub release; hyphenated tags publish as pre-releases (`upstream #20`, proven end to end with a `v0.4.0-rc.1` dry run). No Homebrew bump yet. That waits on signing.
- [x] **Window redesign**. The desktop window got a real visual pass: refreshed tokens, an app mark, a calmer Home page, a proper Permissions gate screen, live dictation activity (`upstream #242`, and the app/menu-bar icons in `upstream #244`).
- [x] **Track-A pipeline fixes**. Escape-to-cancel (`upstream #134`), the AX-readiness fallback so a slow Chromium tree no longer fails a dictation (`upstream #181`), and the IDE-terminal delivery gaps (`upstream #227`).
- [x] **Short landing page** (`upstream #21`). The page is `site/index.html`. The demo GIF was still outstanding.
- [x] **Model weights leave the bundle** (`upstream #249`). The rewrite model downloads on first run; Parakeet's CoreML bundles (~470 MB) download on the transcription helper's first run via FluidAudio. A `git clone` install stages the rewrite model in `postinstall`. Full first-run download UX for a packaged app is a v1.1 concern now that v1.0 is source-only.
- [x] **Pre-launch manual verification pass** (`upstream #228`; results in [docs/testing/verification-pass-228.md](../testing/verification-pass-228.md), with the voice-edit matrix run as part of it). The checks CI cannot drive, against the near-final build: the voice-edit matrix, IDE-terminal dictation, end-to-end dictation + latency, the shortcut matrix, the break-safe apps setting, plus Parakeet's first-run download and accuracy. This is what stands between here and the tag.
- [ ] **Demo GIF.** The plan called for a short screen recording of a real dictation. The README shows it (`assets/demo.gif`); the landing page still shows a drawn demo, not the recording.
- [ ] **Public launch** (`upstream #22`). The planned outlets included Show HN and r/macapps.

**Deferred:**

- **Code signing, notarisation, Homebrew cask, auto-update** (`upstream #11`) → **v2.0**. V1.0 is a source repo; a signing identity and a cask only matter once OpenStream is downloaded rather than built.
- **Real-dictation eval corpus** (`upstream #171`) → **v1.1**. Clears the one deliberately-red test; not a beta blocker. Its capture recipe needs updating for the Parakeet helper first.
- **Semantic voice edits** (`upstream #222`) → **v1.1**. The deterministic command subset ships; "make this shorter" waits on a capable local rewrite model.

**Definition of done:** something you'd hand to a stranger without caveats. Tag `v1.0.0` once `upstream #228` passes.

---

## After v1.0

The read on the competition is in [docs/competitive/opensuperwhisper.md](../competitive/opensuperwhisper.md): OpenSuperWhisper leads on distribution and model options; OpenStream leads on everything that happens *after* the transcript. The plan below closes the parity gap while pressing that advantage. Milestones `v1.1` and `v1.2` on the tracker hold these issues.

### Shipped since v1.0 planning

- **Parakeet TDT 0.6b v3 is the transcription model server.** It replaced `whisper base.en` (`upstream #317`, [ADR-0003](../adr/0003-parakeet-for-transcription.md)). It runs through CoreML on the Neural Engine via FluidAudio. The pipeline shape is unchanged ([ADR-0002](../adr/0002-no-one-model-dictation-engine.md)). Accuracy follow-ups `upstream #320`, `upstream #321`, and `upstream #322` are marked done.

### v1.1: parity + the quick wins their users are begging for

- **Codebase vocabulary biasing** (`upstream #250`) (done). Un-shelved `upstream #16`. Parakeet has no `initial_prompt`; the scanned vocabulary and the written side of the term corrections (`upstream #321`) feed the helper's FluidAudio CTC names boost (`upstream #322`).
- **Remove the dormant whisper.cpp path** (`upstream #326`) (done). Kept as a revert path while Parakeet proved out; removed once `upstream #228` confirmed it.
- **Eval corpus** (`upstream #171`), **semantic voice edits spike** (`upstream #222`).
- **In-app model picker + download** (`upstream #251`) (done), **multiple languages + auto-detect** (`upstream #252`) (done), **drag-and-drop file transcription** (`upstream #253`) (PR open, pending a manual pass on the native Swift piece).
- **Polish parity**. Surface model-server failures to the user (`upstream #254`) (done), copy-to-clipboard option (`upstream #255`) (done), completion chime + indicator position (`upstream #256`) (done), idle model unload (`upstream #257`) (done), mouse-button trigger (`upstream #258`), recording history (`upstream #136`) (done) with retention controls (`upstream #264`) (done), and a microphone device selector (`upstream #137`) (PR open, pending a manual pass - no second mic in the build environment to test against).

### v1.2: the overtake features (neither app has them)

- **Post-processing hooks after cleanup** (`upstream #259`) (done). OpenSuperWhisper had a related request in issue [#55](https://github.com/Starmel/OpenSuperWhisper/issues/55). The implementation uses a shell script, not a second LLM path. See [ADR-0004](../adr/0004-shell-script-post-processing-hook.md). Semantic voice edits (`upstream #222`) could use a script once a capable local model exists, rather than a separate hook type.
- **Per-app / profile behaviour** (`upstream #260`). OpenSuperWhisper had a related request in issue [#203](https://github.com/Starmel/OpenSuperWhisper/issues/203). The plan was to extend OpenStream's existing frontmost-app detection for break-safety.
- **Coding-agent dictation mode** (`upstream #261`). OpenSuperWhisper had a related request in issue [#188](https://github.com/Starmel/OpenSuperWhisper/issues/188). The plan identified this as an area for OpenStream to pursue.
- **Live partial-text display during recording** (`upstream #262`).

### v2.0: a real install path

- **Signing, notarisation, Homebrew, and auto-update** (`upstream #11`). This would let people download OpenStream instead of building from source. It needs an Apple Developer identity, so the original plan deferred it until demand justified the work.

### Backlog

- **Call transcripts** (speaker-labelled transcript and summary of a call, built in three parts). All three parts are in: the transcription helper's `transcribeCall` command diarizes the call-app track with FluidAudio's offline diarizer and returns ordered turns labelled You and Speaker 1..N; a call helper detects calls and records both sides; the Calls page shows the transcript and a Qwen3 4B meeting summary. Diarization and echo-cancellation quality on real calls is still unmeasured. Needs a Parakeet TDT model, since only it reports word timings.
- **CLI** (`upstream #263`), **recording retention controls** (`upstream #264`), **auto-pause media during recording** (`upstream #265`), **crash reporting** (`upstream #138`).
- Not scoped: Linux/Windows ports, Intel macOS, an iOS companion, a CLI daemon.
