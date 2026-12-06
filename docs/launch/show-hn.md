# Show HN draft

The angle: developers who dictate prompts to coding agents. It is the one
audience whose own words in Hacker News threads match what OpenStream does
(see the plan in docs/launch/README.md). Nothing here has been posted.

The first comment is written in the poster's voice. Change any sentence that
is not true of you ("I dictate a lot of my prompts", "every dictation tool I
tried") before you paste it.

## Title (80 characters at most)

Recommended:

    Show HN: OpenStream – Local Mac dictation that never sends a half-typed prompt

Alternates, same angle:

    Show HN: OpenStream – Free, local Mac dictation for talking to coding agents
    Show HN: OpenStream – Dictate to Claude Code without a stray Enter

Hacker News strips marketing words, so keep it plain. Use an en dash as above.

## URL

    https://github.com/Zazai840/openstream

The repository, not the landing page: the README has the demo and the install
command, and the traffic this launch is scored on is the repository's.

## Text (HN posts it as your first comment when you submit with a URL)

Paste the first comment below into the text box. Do not add a second post.

## First comment

I dictate a lot of my prompts to coding agents, and every dictation tool I tried had the same failure: a long dictation types a line break somewhere (a spoken "new paragraph", or a break the tool decides on), and in a terminal or a chat box a line break is Enter. Half a prompt goes off to the agent.

OpenStream is a menu-bar Mac app: hold Option, talk, let go, and the text lands at the cursor of whatever app is in front. The one idea I would like you to try to break: it asks macOS which app and field has focus before it types a paragraph break, and only lets one through in a short list of apps where a newline is harmless (Notes, TextEdit, editors). Terminals and chat apps are not on the list, so in them you get one clean block and you press Enter yourself. Every other app is treated as unsafe until you add it in Settings. The list lives in `electron/breakSafety.js`.

What it is under the hood:

- Transcription is NVIDIA's Parakeet through FluidAudio on the Apple Neural Engine. You pick from five models in Settings; the default is about 470 MB. Warm dictations took 150 to 260 ms from the end of speech to the text in our own verification pass; the first one after launch is slower.
- A small local model (Qwen3 1.7B) only decides where paragraph breaks go in long dictations, and lightly tidies runs of 12 words or more. A word check throws the edit away unless every word is one you said, in your order. History keeps the original.
- No account, no telemetry, no auto-update. From reading the code, the only network traffic is the model downloads from Hugging Face on first run. Audio is never stored; only text history, and you choose how much.
- MIT, Apple Silicon, macOS 14 or newer.

The honest part: it is a build from source, not a download. I do not have an Apple Developer account, so there is no signed or notarised app. `./install.sh` builds it, signs it with a certificate it creates once on your Mac, and copies it to Applications, which is also what makes macOS keep the three permissions (Microphone, Input Monitoring, Accessibility) when you rebuild. You need Node 22.12+ and the Xcode command line tools. The build takes a few minutes, then the models download. It is beta.

It began as a fork of Nabzx/openstream and has diverged; the link to the original is in the README.

I am trying to find out where this breaks for people who really work this way. Which apps does it get wrong? Does your agent's terminal behave? What would stop you installing it? I will be here all day.

## Prepared replies (post only if asked; do not paste them in unprompted)

These come from the objections people raised in the Hacker News and GitHub
threads about Wispr Flow and Superwhisper alternatives. Keep each answer short,
and say "I don't know" where that is true.

- **Why not Handy / VoiceInk / OpenSuperWhisper?** They are good, and Handy is
  signed and cross-platform, which this is not. OpenStream's difference is the
  break-safety check and the Mac-only, Neural Engine path. Try them side by side.
- **Why is it not a signed download?** No Apple Developer account, and I would
  rather say so than hide it. A signed build would be easier to install; if the
  interest is there, that is the first thing to change.
- **My permissions reset after a rebuild.** `./install.sh` signs every build
  with the same local certificate, so macOS keeps the grants. Running `npm start`
  or `npm run dist` does not; delete the old entry in System Settings first.
- **Why Electron?** The app is 274 MB installed, most of it the Electron
  runtime (docs/planning/app-size.md has the measurements). The speech and
  injection work is in Swift helpers, not in the web layer.
- **Is anything sent anywhere?** Only the model downloads, as far as the code
  shows. Point Little Snitch at it and tell me if I am wrong.
- **Does it work in my terminal / editor / agent?** Say which; I have not tested
  every one. If a focused field is unreadable the text is held in the overlay
  for you to copy, not dropped.
- **Windows or Linux?** No, and not planned.

## Video

The post carries no video: Hacker News does not embed one. The launch video
is `assets/launch-video.mp4` (21 seconds, with voice-over): link it from the
README and the first reply if someone asks for a demo.

Gap, stated plainly: that video shows dictation into Notes and call notes, not
the coding-agent angle this post leads with. A 15-second screen recording of
the break-safety moment would carry the title better. Shot list, if you record
one (QuickTime, 1280 x 720 or larger, no voice-over needed, captions only):

1. Terminal with an agent prompt open. Hold Option and dictate a long prompt
   of five or six sentences, long enough that a paragraph break would be
   placed in it. Release.
2. The text arrives as one block. The agent has not received anything. Hold
   the shot for two seconds.
3. Press Enter yourself. The agent starts.
4. Cut to Notes: the same dictation lands with the paragraph break.

Credit in the video's description: music by Sascha Ende (ende.app, CC BY 4.0),
voice by ElevenLabs.

## Before posting

- Both outside developers have installed it from the README and their clean
  install time and result are recorded in docs/launch/README.md. Do not post
  with that figure empty.
- The "It worked" Discussion category exists (see docs/launch/README.md).
- Post on a Tuesday to Thursday morning, US Eastern, 12 to 14 January 2027.
  Set `postDate` in docs/launch/launch.json to that date (UTC) and merge.
- Do not ask anyone to upvote, and do not share the link in chat groups to
  upvote it: Hacker News detects voting rings and buries the post.
- Keep the repository quiet for the window: no pushes or pull requests that
  run CI, because every CI run counts as a clone in the traffic being scored.
