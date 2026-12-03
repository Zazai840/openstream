# LibriSpeech test clips

Eleven utterances from the LibriSpeech `dev-clean` set (Panayotov, Chen, Povey
and Khudanpur, "Librispeech: an ASR corpus based on public domain audio
books", ICASSP 2015), converted to 16 kHz mono 16-bit WAV. The corpus is
licensed CC BY 4.0: <https://www.openslr.org/12>. `manifest.json` holds each
clip's reference text.

Ten clips are 1.5 to 3.5 seconds long, the length of a typical dictation, and
one is about 19 seconds. `scripts/transcription-eval` plays them through the
real capture code.
