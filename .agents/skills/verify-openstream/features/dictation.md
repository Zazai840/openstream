# Dictation

Hold a key, speak, let go: the words appear at the cursor of the app in front.

- **A person:** puts the cursor in any text field, holds Option, speaks, releases.
- **A script:** `node $D dictation`. It opens TextEdit, holds a real Option key while a recorded sentence plays into the stand-in microphone, and reads the field back.

## What shows it worked

- The sentence is in TextEdit once, with at most one word in five misheard.
- It arrived within one second of the release.
- The app knew it was typing into TextEdit.
- The first dictation after a launch passes the same checks as the next one; the check runs both.
- The microphone was closed before the press and after the text landed.
- Pictures: `dictation-recording.png` (pill with a level meter), `dictation-landed.png`, `dictation-textedit.png`.

## Known traps

- Pressing while the target app is still opening makes OpenStream name the previous app and hold the text. The script waits for the cursor, as a person does.
- The menu bar icon is a window too. The pill is the one on layer 3.
- For accuracy on many clips, use `npm run eval`; this check reads one sentence.
