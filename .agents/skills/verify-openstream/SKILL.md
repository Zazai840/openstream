---
name: verify-openstream
description: Runs the real OpenStream app from this checkout with its own empty data, uses a feature the way a person does, and keeps proof. Use when a change touches dictation, calls, files, history or term corrections, before asking for a merge, or when asked to refresh this list.
---

# Check OpenStream

`scripts/drive.mjs` does the work. Run it from the repository root, macOS only:

```bash
D=.agents/skills/verify-openstream/scripts/drive.mjs
```

A changed feature runs its own check, not the whole list: start, health, that feature, stop.

## Before the first run

- `npm ci`, then `npm run build`. Rebuild after a change under `src/`; run the matching `npm run build:*` script after a change under `native/`.
- Quit an installed OpenStream. `start` refuses while it runs, because one key press would reach both.
- The app that runs these commands, such as your terminal, needs Accessibility and Input Monitoring; `npm run doctor` says whether it has them. Granting them is the person's step. So is Screen Recording, for the pictures.

## Start

```bash
node $D start
```

Runs `npm run doctor`, then this checkout's app with empty data under `$TMPDIR/openstream-check` (`OPENSTREAM_CHECK_DIR` moves it). It is ready when the line `PASS start` appears. With no speech model cached, the first start downloads about 470 MB.

The app's window comes up once. Two parts are stand-ins:

- **Microphone:** a sound file, silent except during a dictation. The real microphone is never opened.
- **Call detection and recording:** see [features/calls.md](features/calls.md).

Everything else is real: the hotkey, capture, speech model, text placement and screens.

## Health check

```bash
node $D health
```

Reads permissions, both models and the hotkey helper, and exits 1 unless `ready` is true.

## Use

| Feature | Command | How it works |
| --- | --- | --- |
| Dictation | `node $D dictation` | [features/dictation.md](features/dictation.md) |
| Calls | `node $D call silent`, `node $D call two-sided` | [features/calls.md](features/calls.md) |
| Files | `node $D files` | [features/files.md](features/files.md) |
| History | `node $D dictation`, then `node $D history` | [features/history.md](features/history.md) |
| Term corrections | `node $D corrections` | [features/corrections.md](features/corrections.md) |

Dictation and corrections open a TextEdit of their own in front for about ten seconds and hold Option. They wait for three seconds without typing first, and press nothing unless that TextEdit is in front.

## Proof

Everything is in `$TMPDIR/openstream-check/proof`: `results.txt` (one line per check), pictures, transcripts and `app.log`. Look at the pictures; a PASS line does not judge how a screen looks. A `KNOWN FAULT` line is an app fault that is already recorded, not a pass.

Pictures and `app.log` can name other apps on the computer. Read them before sharing them, and never commit them.

## Clean up

```bash
node $D stop
```

Quits only the app and TextEdit it started, deletes their data and keeps the proof. The next `start` adds to the same proof folder.

## Refresh this list

Read what changed since this folder's last commit, run every command above once, and correct what the documents say. A feature that stopped working is a bug to report, never a line to edit away.

## Not covered

Noticing a real call and recording it, the real microphone, the system permission prompts, the signed download and updates. A person has to be there for these.
