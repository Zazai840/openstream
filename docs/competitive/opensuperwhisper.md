# Competitive read: OpenSuperWhisper

*Historical snapshot fetched in August 2026 from [Starmel/OpenSuperWhisper](https://github.com/Starmel/OpenSuperWhisper), including its README, releases, and issues #8 to #204. Product details and issue counts may have changed. OpenStream details in this comparison are not current status. Check the README and current issues before using this note to make a product decision.*

## Where each project stands

| | OpenSuperWhisper | OpenStream |
|---|---|---|
| Stars / forks | 2,739 / 233 | 0 / not recorded (not launched) |
| Created | Feb 2025 | Aug 2026 |
| Last release | 0.1.0, Mar 2026 | none at the time |
| Stack | native Swift menu bar app | Electron + React |
| Install | `brew install opensuperwhisper` (core cask), signed DMG | `git clone` and compile from source |
| DMG size | **11 MB** (models downloaded on first run) | **about 1.3 GB** (models bundled) |
| Engines | whisper.cpp and Parakeet (FluidAudio / CoreML) | whisper.cpp `base.en` only |
| Text processing | Asian-language autocorrect only | deterministic rules cleanup, break safety, and voice edits |

In this snapshot, OpenSuperWhisper had 87 open issues. A community collective (`my-monkeys`) had forked it to v0.2.1 to work through the pull request backlog. Issue [#151](https://github.com/Starmel/OpenSuperWhisper/issues/151) asked the maintainer to hand over the project. The project had a working Homebrew install, while OpenStream had not launched.

## The wedge

Both projects transcribed speech. OpenStream's focus was text delivery after transcription. At the time, it checked whether an app could safely accept a line break, applied deterministic cleanup, supported spoken corrections and voice edits, and used context-aware delivery. OpenSuperWhisper had no cleanup layer according to the snapshot. Users had reported problems such as a missing space between sentences ([#107](https://github.com/Starmel/OpenSuperWhisper/issues/107)).

The proposed strategy was to compete on what happens after transcription, not transcription accuracy. The projects both supported whisper.cpp and Parakeet. OpenSuperWhisper's reported feature requests included cleanup hooks ([#55](https://github.com/Starmel/OpenSuperWhisper/issues/55)), custom vocabulary ([#19](https://github.com/Starmel/OpenSuperWhisper/issues/19), [#202](https://github.com/Starmel/OpenSuperWhisper/issues/202)), profiles ([#203](https://github.com/Starmel/OpenSuperWhisper/issues/203)), and workflow routing ([#14](https://github.com/Starmel/OpenSuperWhisper/issues/14)).

<a id="parity-gaps--what-they-have-that-we-must-match"></a>
## Parity gaps: what they have that we must match

1. **Signing, notarisation, and Homebrew** (#11), to reduce install friction.
2. **A smaller app** (#249), with models downloaded on first run rather than bundled. This would reverse #30.
3. **An in-app model picker** (#251), **multiple languages** (#252), **Parakeet** (#176/#204/#205), and **drag-and-drop file transcription** (#253).
4. **Common settings and features:** a microphone picker (#137), recording history (#136), a completion chime and indicator position (#256), and a mouse-button trigger (#258).

<a id="where-openstream-already-wins--press-it"></a>
## Where OpenStream already wins: press it

- **Deny-by-default line breaks.** A line break is inserted only in apps on the break-safe list.
- **Deterministic cleanup.** The rules handle fillers, spoken punctuation, "scratch that", emoji, currency, and number spelling.
- **Voice editing.** People can edit selected text with spoken commands. The Commands tab makes those commands discoverable.
- **Context-aware delivery.** OpenStream checks break-safe apps and one-line fields, and holds text when it cannot deliver it.
- **Robust injection.** The AX-write, clipboard, and keystroke fallback addressed OpenSuperWhisper's reported non-US-keyboard issue ([#90](https://github.com/Starmel/OpenSuperWhisper/issues/90)).
- **Process isolation.** A blocked Accessibility call cannot stop the hotkey helper. The comparison cited OpenSuperWhisper reports about an M1 crash and a microphone hang.

<a id="overtake--build-what-their-users-beg-for-that-neither-app-has"></a>
## Overtake: build what their users beg for, that neither app has

- **Custom vocabulary** (#250). Work from #16 existed but had been shelved.
- **Post-processing hooks** (#259). Issue #55 requested this feature. The proposal used one adapter stage and considered semantic voice edits as a possible script use.
- **Per-app profiles** (#260). Issue #203 requested profiles. OpenStream already detected the frontmost app.
- **Coding-agent dictation mode** (#261). Issue #188 requested it from OpenSuperWhisper. The snapshot treated it as a potential OpenStream differentiator.

## The honest risk

The reported DMG sizes were 1.3 GB for OpenStream and 11 MB for OpenSuperWhisper. The note also expected a slower cold start for OpenStream and possible skepticism about another Electron menu bar app. Issue #249 proposed reducing the app size. The React interface still carried the Electron runtime cost. The original estimate put the competitive timeline at six to twelve months. It recommended first serving developers who want to avoid submitting half-typed commands, then expanding the audience.
