# Term corrections

Replaces a word that is always misheard with the right one.

- **A person:** opens Settings, then Text, and fills in "heard" and "write instead" under Names & terms.
- **A script:** `node $D corrections`. It adds Tom -> Thomasina, dictates a sentence with "Tom", then removes the correction.

## What shows it worked

- "Thomasina" is typed into TextEdit and "Tom" is not.
- The correction is gone from Settings afterwards.
- Pictures: `corrections.png`, `corrections-textedit.png`.

## Known traps

- Settings shows one group at a time. Text is closed at first, and pressing it again closes it.
