<div align="center">

# OpenStream

![macOS 14+](https://img.shields.io/badge/macOS-14%2B-0b0f14?logo=apple&logoColor=white)
&nbsp;![Apple Silicon](https://img.shields.io/badge/Apple_Silicon-arm64-0b0f14)
&nbsp;![Licence: MIT](https://img.shields.io/badge/licence-MIT-3B9EFF)
&nbsp;![Status: beta](https://img.shields.io/badge/status-beta-3B9EFF)

Local-first voice dictation for developers. Hold a key, talk, let go.<br>
The words land at your cursor and never leave your Mac.

</div>

<img src="assets/demo.gif" alt="Dictation into Apple Notes." width="100%">

## Why

Wispr Flow is good, but it wants a subscription and an account, and your voice goes to their servers. OpenStream does the same job for free, on your Mac, with no sign-up.

It also tries not to break your flow. Before it types a line break it checks which app you are in, so a break in a long dictation cannot fire off a half-typed command or send an unfinished message.

## What it does

- **Dictation.** Hold the key (Option on its own by default), speak, release. The text is cleaned up and typed at the cursor in whatever app is frontmost. The words come out as you said them: punctuation comes from the transcription engine, and filler words, repeats and capitalisation are tidied by a fixed rules engine that runs in about a millisecond. There are no spoken commands.
- **Paragraph breaks, safely.** A paragraph break in a long dictation only lands in apps on the break-safe list. Every other app is treated as unsafe until you add it in Settings. Press Escape while recording to cancel it.
- **Your own corrections.** Add "heard this, write that" pairs for names and terms the transcription keeps getting wrong.
- **Held results.** If the text cannot be typed (the target app changed, or it cannot take the line breaks), it stays in the overlay so you can copy it.
- **Transcribe files.** Drop audio files (WAV, MP3, M4A, FLAC and more) onto the Files page or pick them, and get a transcript back. Files go through a queue, one at a time.
- **History.** Recent dictations are kept on your Mac so a misheard word is recoverable without speaking it again. You choose how many to keep and for how long; only the text is stored, never the audio.
- **Post-processing hook (optional, off by default).** Point Settings at an executable script and your finished text is piped through it (stdin in, stdout out) just before it is typed. If the script fails or times out, the text is typed as it was. The script runs with your full access, so only point it at something you trust.
- **Settings you would expect.** Remap the push-to-talk key, pick a microphone, choose a dictation language, move the overlay, turn sound cues on, pause Music and Spotify while recording, free the models when idle, and launch at login.
- **Failed-dictation count (off unless you say yes).** The app asks once. If you agree, a press that ends without text at the cursor sends one of eleven fixed code words, such as `no-speech` or `model-timeout`, to a [GoatCounter](https://www.goatcounter.com) site the maintainer reads. No words, audio, app names, error text or ID are sent. The counting service sees your IP address in transit, as any web server does. Switch it off in Settings.
- **Crash log.** Crashes are written to a local log, never sent anywhere. Settings can copy your diagnostics for a bug report.

## Install

From source, which is the supported path. One command builds the app, signs it and puts it in Applications:

```bash
git clone https://github.com/Zazai840/openstream.git
cd openstream && ./install.sh
```

You need Apple Silicon, macOS 14 or newer, Node 22.12+ and the Xcode command line tools; the script checks all of these first and says what is missing (`./install.sh --check` only does that). The first run compiles the four Swift helpers (`native/`), so it takes a few minutes. The models are not part of the build: the app downloads the transcription model you choose (about 220 MB to 2 GB; the default is about 470 MB) and the rewrite model (about 1 GB) the first time you open it, and a small names-boost model (about 100 MB) the first time you dictate with names to recognise.

The installed app asks GitHub about this repository's `main` at launch and every six hours, with no sign-in. When the version in `package.json` there is higher than yours, the menu bar and the window offer **Update and reopen**, which pulls and rebuilds in the folder you built it from; nothing touches that folder until you press it. To update by hand, pull and run `./install.sh` again. To release a new version, run `npm version patch --no-git-tag-version`, commit and merge. For development, `npm install && npm start` runs it straight from the checkout instead.

## Permissions

macOS makes you allow three things, once: Microphone, Input Monitoring and Accessibility. The first time you open the app, one setup window walks through each one with an Allow button and ticks it the moment you switch it on in System Settings, with no re-check and no restart. It opens again at launch while a required grant is missing; you can check from a terminal with `npm run doctor`. OpenStream lives in the menu bar; its Dock icon shows only while its window is open. The microphone is open only while you hold the hotkey (and for a 0.2 s tail after you let go), so the macOS microphone indicator is off the rest of the time.

`./install.sh` signs every build with a certificate it creates once on your Mac, in its own keychain file under `~/Library/Application Support/OpenStream/signing` (your login keychain is not touched, and there is no password prompt). Because the certificate never changes, macOS keeps these permissions when you rebuild. The certificate is self-signed and only good for this Mac; it is not a distribution signature. The app is signed with the hardened runtime and Electron's run-as-node, `NODE_OPTIONS` and `--inspect` switches are turned off in the build, so another program cannot inject code into it or start it as plain Node to reuse its grants. `scripts/verify-hardening.sh /Applications/OpenStream.app` checks this. A program running as you can still sign its own binary with the same certificate; that risk is accepted. If you run the app from `npm start` or `npm run dist`, rebuilds still reset the grants, so delete the old OpenStream under System Settings > Privacy & Security before adding the new one.

## How it works

- **Transcription.** One of five open-source models (Parakeet Unified, Parakeet TDT v2, v3 and 110M, or Cohere Transcribe) runs through FluidAudio and stays loaded while the app runs, so a dictation pays inference time only. It is served by its own process. Settings lists all five with a description of each and recommends one from your dictation language, memory, macOS version and free disk; the choice is yours (`electron/modelCatalog.js`).
- **Rewrite model.** A small local model (Qwen3 1.7B) does two jobs on long dictations. It decides where paragraph breaks go, answering with sentence numbers. And for dictations of 12 words or more it lightly edits the text: punctuation, capitals, run-ons, and words you abandoned or repeated. A word check throws the edit away unless every word is one you said, in your order, with at most one word in six removed; then the rules text is pasted as it was. History keeps the original, with a Copy original button ([ADR-0005](docs/adr/0005-word-checked-light-edit.md)).
- **Separate processes.** The hotkey and the text injection run as their own Swift helpers, so a stuck Accessibility call cannot take the shortcut down with it.
- **Model supervisor.** One component starts, restarts and releases the model processes. After several fast crashes in a row it reports the model as failed instead of going silent.
- **Latency.** Measured from key release to the text at the cursor, on an Apple Silicon laptop with the models loaded:

  | Dictation | Typical time |
  |---|---|
  | Under 12 words | 150 to 260 ms (no model call) |
  | 12 to 200 words, light edit | about 0.5 to 0.7 s at about 30 words; 2.0 to 3.7 s at 120 to 190 words |
  | Paragraph breaks added (4 or more sentences, break-safe app) | adds 0.3 to 1.1 s |
  | Browser targets (settle before paste) | about 880 ms |

  The one-second target applies to short dictations. Long ones pay for the light edit and break placement, which is the trade in [ADR-0005](docs/adr/0005-word-checked-light-edit.md); dictations over 200 words skip the edit. The first dictation after launch is slower (about 1.3 to 1.8 s).

## Calls

OpenStream can notice that a call has started in apps such as Zoom, Meet or Teams. This detection is on by default and can be switched off in Settings. It only shows a prompt: nothing is recorded until you press **Transcribe**, and **Not now** dismisses it.

When you do press it, OpenStream records the call's audio and your microphone on your Mac, transcribes it locally and keeps the transcript in your call list. Recording laws differ from place to place, and many require the other people to know. The prompt reminds you to tell the others first; getting their consent is up to you.

## Status

Beta. The latest release is `v1.1.0`. The on-device verification pass for `v1.0.0` is done. The known rough edges are proper nouns on short clips, a slower first dictation right after launch, and spoken numbers that come out as words. The full list and what's next are on the [issues page](https://github.com/Zazai840/openstream/issues); questions and ideas go in [Discussions](https://github.com/Zazai840/openstream/discussions).

## Development

```bash
npm run dev         # Vite renderer + Electron, with reload
npm start           # run the app from the checkout
npm run build       # typecheck and build the renderer
npm run typecheck
npm test            # vitest (renderer) + node --test (Electron main process)
npm run doctor      # report which macOS permissions are missing
npm run dist        # unsigned DMG under release/
```

The Swift helpers have their own suites: `swift test --package-path native/hotkey-helper`, `swift test --package-path native/accessibility-helper` and `swift test --package-path native/call-helper`.

For the design, read [ROADMAP](ROADMAP.md) for the plan and what has shipped, [CONTEXT](CONTEXT.md) for the glossary, [ADRs](docs/adr/) for the decisions and why they were made, and [research](docs/research/) and [testing notes](docs/testing/) for the investigations behind them.

## Contributing

Anything on the [issues page](https://github.com/Zazai840/openstream/issues) is fair game. Pick one, say so on the issue so nobody doubles up, then open a PR from a branch.

Every PR gets a review before it merges. CI runs the build, `npm test` and both Swift suites, and it has to pass. Run `npm test` and `npm run typecheck` locally first. Keep commits small and the messages plain.

Before a change that touches how the pipeline behaves, read the matching doc: `CONTEXT.md` is the glossary, `docs/adr/` records the decisions and why they went that way. `AGENTS.md` lists the few hard invariants.

Not a coder? There's no company behind OpenStream and no marketing budget. If it's useful to you, [a star and a word to one other person](docs/marketing/spread-the-word.md) is the biggest help there is.

## Licence

[MIT](LICENSE)

The models OpenStream downloads keep their own licences (Parakeet is CC-BY-4.0, Qwen3 is Apache-2.0), and FluidAudio and JetBrains Mono are bundled under theirs. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); it also ships inside the app.

OpenStream began as a fork of [Nabzx/openstream](https://github.com/Nabzx/openstream).
