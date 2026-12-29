# Manual check: the break-safe applications setting (#19)

CI covers the store, the bundle-id reader, and the name map. What it can't
drive: the real file dialog, the persisted list surviving a relaunch, and a
line break actually landing (or not) in the chosen app.

## Steps

1. Open **Settings → Break-safe applications**. The defaults show with
   friendly names (TextEdit, Notes, Obsidian, Bear, iA Writer,
   Ulysses, Scrivener, Pages, Word, Xcode, Sublime Text, Notion - the
   list widened in #307) and their bundle id underneath.
2. **Add application…** → pick an app from `/Applications` (say iA Writer).
   It appears in the list with its name; no bundle id typing.
3. Pick a non-`.app` file or an `.app` without `Info.plist`. An error
   line appears, and the list stays unchanged.
4. Add one by hand: type a bundle id into the field, press **Add**.
5. Dictate the same four-or-more-sentence text in the app you added and in
   Terminal. Any paragraph breaks should appear only in the app on the
   break-safe list. The phrases "new paragraph" and "bullet point" are ordinary
   words, not commands, and should remain in the dictated text. Then dictate in
   a just-opened Notes document before its body is Accessibility-ready. The
   console should show `[dictation] context.oneLineGuessOverridden: com.apple.Notes`,
   because Notes is break-safe (#307).
6. **Remove** an app, then **Restore defaults**. The list returns to the
   defaults.
7. Quit and relaunch OpenStream. The list (minus anything removed, plus
   anything added) is exactly as left. Picker-resolved names for non-default
   apps fall back to the bare bundle id after a relaunch. This is expected.
8. This step is historical. The Microphone section was added in #137. Use the [microphone selector manual check](microphone-selector-137.md) to check that setting.
