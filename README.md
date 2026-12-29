<div align="center">

# OpenStream

![macOS 14+](https://img.shields.io/badge/macOS-14%2B-0b0f14?logo=apple&logoColor=white)
&nbsp;![Apple Silicon](https://img.shields.io/badge/Apple_Silicon-arm64-0b0f14)
&nbsp;![Licence: MIT](https://img.shields.io/badge/licence-MIT-3B9EFF)
&nbsp;![Status: beta](https://img.shields.io/badge/status-beta-3B9EFF)

Local-first voice dictation for developers. Hold a key, speak, then release it.<br>
OpenStream types the words at your cursor and keeps them on your Mac.

</div>

<img src="assets/demo.gif" alt="Dictation into Apple Notes." width="100%">

## Why

Wispr Flow requires a subscription and account, and sends voice to its servers. OpenStream is a free local alternative. It does not require an account and keeps dictation on your Mac. It checks the target app before inserting a paragraph break, so a break cannot submit a partial command or message in an unsafe app.

## What it does

Hold the push-to-talk key, speak, and release it. OpenStream transcribes your speech and types the result into the frontmost app. It also supports audio-file transcription, call transcripts, local history, term corrections, optional script hooks, and settings for your microphone and shortcut. See [How OpenStream works](docs/guide/how-it-works.md) for details.

## Install

Build the app from source:

```bash
git clone https://github.com/Zazai840/openstream.git
cd openstream && ./install.sh
```

You need an Apple Silicon Mac, macOS 14 or newer, Node 22.12 or newer, and the Xcode command line tools. The install script checks these requirements first. Run `./install.sh --check` to check without installing. The first build compiles the Swift helpers and can take several minutes. OpenStream downloads its models when needed. See the [install and permissions guide](docs/guide/install.md) for model sizes, first launch, permissions, updates, and build details.

## Permissions

OpenStream needs Microphone, Input Monitoring, and Accessibility permissions. It opens the microphone only while you hold the push-to-talk key, with a 0.2-second tail after release. See the [permissions and install guide](docs/guide/install.md) for setup and signing details.

## How it works

OpenStream uses a local transcription model, deterministic text cleanup, and a checked light edit for longer English dictations. The separate [technical guide](docs/guide/how-it-works.md) describes transcription, text processing, processes, calls, and latency.

## Calls

OpenStream can detect a call and ask whether you want to transcribe it. It records only after you choose **Transcribe**. Tell other participants first and get any consent required where you are. See [call behavior](docs/guide/how-it-works.md#calls).

## Status

OpenStream is in beta. The latest release is `v1.3.0`. The on-device verification pass for `v1.0.0` is complete. Known rough edges include proper nouns on short clips and spoken numbers that remain words. See the [issues page](https://github.com/Zazai840/openstream/issues) for tracked work, or [Discussions](https://github.com/Zazai840/openstream/discussions) for questions and ideas.

## Development

Install dependencies and run the app from the checkout:

```bash
npm install
npm start
```

For a patch release, run `npm version patch --no-git-tag-version`, then commit and merge the version change. After it reaches the default branch, push a `v*` tag to start the release workflow. The workflow builds an unsigned arm64 DMG. The commands below run development, type checks, tests, and builds:

```bash
npm run dev         # Vite renderer + Electron, with reload
npm start           # run the app from the checkout
npm run build       # typecheck and build the renderer
npm run typecheck
npm test            # vitest (renderer) + node --test (Electron main process)
npm run doctor      # report which macOS permissions are missing
npm run dist        # unsigned DMG under release/
```

Run the Swift helper suites with `swift test --package-path native/hotkey-helper`, `swift test --package-path native/accessibility-helper`, and `swift test --package-path native/call-helper`.

For project direction, see the [roadmap guide](docs/guide/roadmap.md), the [CONTEXT glossary](CONTEXT.md), and the [architecture decision records](docs/adr/). The [research](docs/research/) and [testing notes](docs/testing/) explain investigations and manual checks.

## Contributing

Choose an issue from the [issues page](https://github.com/Zazai840/openstream/issues) and comment there before you start. Open a pull request from a branch after your change. A review is required before merge. CI runs the build, `npm test`, and both Swift suites. Run `npm test` and `npm run typecheck` before opening a pull request.

Before changing pipeline behavior, read the relevant terms in `CONTEXT.md`, decisions in `docs/adr/`, and invariants in `AGENTS.md`.

If you do not code, you can help other people find OpenStream. See [ways to spread the word](docs/marketing/spread-the-word.md).

## Licence

The app is licensed under [MIT](LICENSE). Downloaded models and bundled dependencies keep their own licences. Parakeet uses CC-BY-4.0, and Qwen3 uses Apache-2.0. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which also ships inside the app.

OpenStream began as a fork of [Nabzx/openstream](https://github.com/Nabzx/openstream).
