# How OpenStream works

OpenStream runs transcription and text processing on your Mac. It types the result into the frontmost app after you release the push-to-talk key.

## Dictation and text delivery

Hold the push-to-talk key, speak, and release it. Option is the default key. OpenStream cleans the text and types it at the cursor in the frontmost app. The transcription engine supplies punctuation. A deterministic rules engine tidies filler words, repeats, and capitalization in about one millisecond. It converts spoken numbers and currency, but leaves commands such as "comma", "new line", and "scratch that" as words.

OpenStream inserts paragraph breaks only in apps on the break-safe list. It treats other apps as unsafe until you add them in Settings. Press Escape while recording to cancel the dictation.

If OpenStream cannot type the result because the target app changed or cannot accept the line breaks, it keeps the text in the overlay and copies it to the clipboard. Recent dictations are stored on your Mac so you can recover misheard or misdelivered text without speaking again. Settings controls the history count and retention period. OpenStream stores text, not audio.

## File transcription

Drop an audio file onto the **Files** page or choose files with the picker. Supported formats include WAV, AIFF, CAF, M4A, MP4, MP3, AAC, and FLAC. The queue transcribes one file at a time and returns a transcript. A live dictation fails quickly with a busy message while a file is transcribing. Live dictation works again when the file job finishes.

## Corrections and hooks

Add a "heard this, write that" pair in Settings to correct a name or term the transcription model gets wrong.

The optional post-processing hook is off by default. In Settings, select an executable script. OpenStream sends the finished text to the script through standard input and uses its standard output before typing. If the script fails or times out, OpenStream types the text without the hook. The script runs with your permissions. Only select a script you trust.

## Settings

Settings lets you change the push-to-talk key, choose a microphone and dictation language, move the overlay, turn sound cues on or off, pause Music and Spotify while recording, release models when they are idle, and launch OpenStream at login.

## Failed-dictation count and crash log

The failed-dictation count is off until you agree to enable it. When enabled, a press that ends without text at the cursor sends one of eleven fixed code words, such as `no-speech` or `model-timeout`, to a [GoatCounter](https://www.goatcounter.com) site the maintainer reads. It does not send words, audio, app names, error text, or an identifier. The counting service sees your IP address in transit, as any web server does. Turn the count off in Settings.

OpenStream writes crash details to a local log and does not send them. Settings can copy diagnostics for a bug report.

## Transcription

OpenStream supports five transcription models: Parakeet Unified 0.6B (595 MB), Parakeet TDT v2 (452 MB), Parakeet TDT v3 (461 MB), Parakeet TDT-CTC 110M (219 MB), and Cohere Transcribe (about 2 GB). Parakeet TDT v3 is the default. Settings recommends a model based on the selected language, memory, macOS version, and free disk space. FluidAudio runs the selected model in a separate process. The model list is in `electron/modelCatalog.js`.

The transcription model stays loaded while OpenStream runs, so a dictation pays inference time rather than model-load time. The first dictation that needs term boosting may also download a names-boost model of about 100 MB. The model supervisor starts, restarts, and releases model processes. After several rapid crashes, it reports the model as failed instead of remaining silent.

## Rewrite model

A local Qwen3 1.7B model places paragraph breaks in longer dictations. It answers with sentence numbers, not rewritten text. For English dictations of 12 words or more, it can also make a light edit to punctuation, capitalization, run-on sentences, and abandoned or repeated words. A word check rejects edits that add words, change their order, or remove more than one word in six. If the edit is rejected, OpenStream uses the rules-cleaned text. History keeps the original text, which you can copy. See [ADR 0005](../adr/0005-word-checked-light-edit.md).

Dictations under 12 words skip the light edit. Dictations over 200 words also skip it. On an Apple Silicon laptop with models loaded, key-release-to-text timing is typically 150 to 260 ms for short dictations, about 0.5 to 0.7 seconds for a 30-word light edit, and 2.0 to 3.7 seconds for 120 to 190 words. Paragraph placement runs only for eligible dictations with at least four sentences in a break-safe app. It adds 0.3 to 1.1 seconds. Browser targets take about 880 ms to settle before paste. The one-second target applies to short dictations. These measurements depend on the device and target app.

## Processes

The hotkey and text injection run in separate Swift helper processes. A stuck Accessibility call therefore does not stop the hotkey helper.

## Calls

OpenStream can detect a call in apps such as Zoom, Meet, or Teams. Detection is enabled by default and can be disabled in Settings. Detection only shows a prompt. OpenStream does not record until you choose **Transcribe**. **Not now** dismisses the prompt.

When you choose **Transcribe**, OpenStream records microphone audio and, when macOS 14.4 or newer grants System Audio Recording, the call app's audio. It transcribes the audio locally and keeps the transcript in your call list. Without the system-audio permission, the transcript includes only your microphone. Recording laws vary by location. Tell the other participants first and get any consent required where you are.
