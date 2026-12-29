# Real dictation fixtures (#15)

`real-dictation.json` is the assertion corpus for the rules-cleanup engine in `../rules.js`. `../realDictation.test.js` runs each sample. Run `npm test` to check whether a change to `rules.js` still matches the reviewed expected output.

## Why this file is separate from `samples.json`

`samples.json` contains speech generated with `say`. The cleanup tests use it for broad invariants and latency checks. It is not an accuracy corpus. Text-to-speech says "um" as a clear word. A transcription model may convert that sound into another word. A person often says "um" without a clear lexical form, and the transcription model may drop it. Text-to-speech therefore cannot show how real speech fillers behave.

Add new samples from real recordings transcribed by the transcription helper used by OpenStream. The app currently supports five models through FluidAudio. Do not use `say` or other text-to-speech output for these samples. See [ADR 0003](../../../docs/adr/0003-parakeet-for-transcription.md) for the Parakeet integration history.

## Schema

```json
{
  "id": "short-unique-slug",
  "raw": "verbatim transcription-helper output, unedited",
  "expected": "hand-verified cleanup() output for that raw text",
  "options": { "oneLineBox": false, "breakSafe": false },
  "notes": "what this sample stresses, such as a real non-lexical um dropped on its own"
}
```

`options` is optional. When it is absent, the test uses `{}`, which represents a normal multiline field that is not break-safe. Set `oneLineBox`, `breakSafe`, or `runOnSplit: false` only when the sample tests that behavior. `runOnSplit` controls whether the light edit receives the text, as described in [ADR 0005](../../../docs/adr/0005-word-checked-light-edit.md).

## Adding a new sample

1. Build the transcription helper with `npm run build:transcription-helper`. The first build can take several minutes because it compiles FluidAudio. The helper downloads model bundles from Hugging Face on its first run.
2. Record a short real dictation as a 16 kHz, mono, 16-bit PCM WAV file. The capture path in `electron/capture/capture.js` produces this format. You can also record one with `sox -d -r 16000 -c 1 -b 16 sample.wav`.
3. Send the WAV to the helper and save its raw response. This bypasses app cleanup. The helper uses newline-delimited JSON over standard input and output. This command sends one WAV and prints the raw text:

   ```bash
   node -e '
     const { spawn } = require("child_process"), fs = require("fs");
     const wav = fs.readFileSync(process.argv[1]).toString("base64");
     const p = spawn("resources/bin/transcription-helper");
     let buf = "";
     p.stdout.on("data", (d) => {
       buf += d;
       for (let i; (i = buf.indexOf("\n")) >= 0; ) {
         const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
         if (msg.event === "ready")
           p.stdin.write(JSON.stringify({ id: "1", cmd: "transcribe", wav, lang: "en" }) + "\n");
         else if (msg.id === "1") { console.log(msg.text ?? msg.reason); p.kill(); }
       }
     });
   ' sample.wav
   ```

4. Run the raw text through `cleanup()` from `electron/cleanup/`. For example, run `node -e 'console.log(require("./rules").cleanup(process.argv[1]))' "<raw text>"`. Check the result against the intended behavior. If cleanup produces an incorrect result, add the incorrect output as a regression case and describe the bug in `notes`. Do not use an incorrect result as the expected behavior you want to keep.
5. Add the sample to `real-dictation.json` and run `npm test`.

Choose speech patterns that text-to-speech cannot represent well: non-lexical fillers, false starts, self-corrections, and real transcription errors. Do not add a clean sentence with a typed "um" as a substitute.

## Provenance of the current samples

The two existing samples are an exception to the raw-output requirement. They come from one message dictated by the project owner. The stored `raw` text is what reached the owner after rules cleanup, not the helper's pre-cleanup output. Keep this provenance visible when interpreting those assertions. The owner approved this one message as a test sample. Get approval before adding another message from them.
