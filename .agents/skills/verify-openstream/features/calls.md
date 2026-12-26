# Calls

OpenStream notices a call, offers to transcribe it, and keeps a transcript and a summary on the Calls page. The audio is deleted.

- **A person:** joins a call, presses Transcribe on the prompt, presses Stop at the end, opens Calls.
- **A script:** `node $D call silent` and `node $D call two-sided`. Run both.

`silent` is the call that used to lose its transcript: you speak and the other side says nothing.

## What shows it worked

- Nothing is recorded before Transcribe is pressed.
- `silent`: your words are there, and the other side is given none.
- `two-sided`: both sides are there, under different names.
- Only `call.json` is left in the call's folder; the audio is gone.
- The Calls page shows the transcript, and the summary is written.
- Pictures: `call-silent-prompt.png`, `call-silent.png`, and the same for `two-sided`.

## Known traps

- **`call-helper` is a stand-in here** (`scripts/call-standin.cjs`). It announces a call and hands over two recorded tracks. Noticing a real call and recording it are not checked. A change to `native/call-helper` needs a real call: a person speaking, since the helper's echo removal takes speaker sound out of the microphone track.
- The summary needs a 2.5 GB model. Without `resources/models/Qwen3-4B-Q4_K_M.gguf` the line says `summary NOT CHECKED`, the app starts downloading it, and the next call waits behind that download: run `stop` and `start` between the two calls.
- An open call stays open when Calls is pressed again. Go back with "All calls".
