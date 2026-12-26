# Files

Turns audio files into text.

- **A person:** opens Files, drops in one or more files, presses Save.
- **A script:** `node $D files`. It drops a broken file and a good one on the page together.

## What shows it worked

- The good file is transcribed and marked Done, though the one before it failed.
- Save writes a `.txt` with the same words beside the audio file.
- Picture: `files.png`.

## Known traps

- "Choose files..." opens a system dialog a script cannot use, so the check drops the files.
- Copy is not pressed: it would replace what the person has on their clipboard.
- Run it once per start; it expects an empty queue.
