# The Show HN launch: what is predicted, how it is saved, how it is scored

One Show HN post, on the coding-agent angle, scored against numbers written down
before it happens. The draft is [show-hn.md](show-hn.md). Everything below is
checkable by someone who was not there: the data is raw GitHub readings, and the
scorer is a script.

## The prediction

Post: a Tuesday to Thursday morning (US Eastern), 12 to 14 January 2027. Day 1
is the post date in UTC.

| Measure, on the fork's own GitHub counters | Baseline | Predicted |
|---|---|---|
| Days 1 to 7: unique visitors | 5 a week | at least 1,000 |
| Days 1 to 7: unique cloners | 3 a week | at least 60 |
| Days 1 to 7: new stars | 0 a week | at least 100 |
| Days 1 to 7: issues or Discussions from people outside the team | 0 | at least 5 |
| Days 8 to 14: unique cloners | | at least 15 |
| Days 8 to 14: visits to the "It worked" link | 0 | at least 10 |

The approach is wrong if either of these holds at day 7:

1. The post passes 100 points but unique cloners are under 2% of unique
   visitors. Install is the wall; the next work is friction, not more channels.
2. The post stays under 20 points and under 200 visitors. The angle is wrong;
   try once more with privacy and no subscription, then stop posting.

About one in three open-source Mac dictation launches reaches the front page
(6 of 19 passed 200 points in the planning research), so a miss on the first
post is likely and planned for.

The numbers live in [launch.json](launch.json); the scorer reads them from
there, so change them in one place.

## The baseline

Saved on 6 December 2026, because GitHub keeps traffic for only 14 days:

- [baseline/Zazai840_openstream/2026-12-06.json](baseline/Zazai840_openstream/2026-12-06.json)
  and [baseline/Nabzx_openstream/2026-12-06.json](baseline/Nabzx_openstream/2026-12-06.json):
  one full snapshot each (traffic, stargazers with dates, forks, issues,
  Discussions, release downloads).
- [baseline/planning-evidence-2026-12-06/](baseline/planning-evidence-2026-12-06/):
  the fork's traffic as read on the same morning for the plan, which reaches back to 21 November.

The fork over the 14 days to 4 December: 10 unique visitors and 88 unique
cloners. 86 of those cloners were the team's own machines and CI on 3 and 4
December, so outside that burst the fork had 2 unique visitors and 6 unique
cloners in 12 days. Two stars, no forks.

## Friction figure to beat

The build alone, from a fresh clone with cold caches, took **110 seconds** on a
Mac that already had Node and the Xcode command line tools. Not yet timed: the
tools install, the three permissions, the model downloads and the first
dictation. Two outside developers install from the README before posting, and
their results go here:

| Tester | Mac and macOS | Clone to first dictation | Worked first time? | What stopped them |
|---|---|---|---|---|
| | | | | |
| | | | | |

Post only after both rows are filled. That clone-to-first-dictation time is the
friction figure the launch has to beat.

## Saving the traffic

[`.github/workflows/launch-traffic.yml`](../../.github/workflows/launch-traffic.yml)
runs daily at 05:17 UTC and, while today is inside the window (5 days before
the post to the morning after day 14), saves one snapshot with
[`scripts/launch/traffic.js`](../../scripts/launch/traffic.js) to the
`launch-data` branch. The branch is separate so the snapshots neither trigger
the build checks nor clutter main.

To switch it on:

1. Create a token that can read the fork's traffic: a fine-grained token on
   `Zazai840/openstream` with repository permissions Administration: read-only,
   Contents: read-only, Issues: read-only and Discussions: read-only, or a
   classic token with `repo`. Traffic is refused to the built-in workflow token.
2. Save it as the repository secret `LAUNCH_TRAFFIC_TOKEN` (Settings, Secrets and
   variables, Actions).
3. Run the workflow once by hand with "Save a snapshot even outside the capture
   window" ticked, and check that a file appears on `launch-data`.
4. When the post date is fixed, set `postDate` in `launch.json` (UTC,
   `YYYY-MM-DD`) and merge it at least five days before the post.

Without the secret the job fails loudly each day inside the window. The manual
fallback, with the GitHub CLI signed in as the owner, is
`node scripts/launch/traffic.js snapshot`; it must run at least once every 10
days, and daily in the window, because each reading holds only the last 14.

## Scoring

At day 7 (the morning after day 7, or later) and day 14 (the morning after day
14, or later), with the `launch-data` branch checked out as `launch-data/`:

```bash
git worktree add launch-data launch-data
node scripts/launch/score.js --day 7 --hn-id <the Hacker News item number>
node scripts/launch/score.js --day 14
```

`--points <n>` replaces `--hn-id` if the lookup is unavailable. Paste each
output under "Results" below, unedited.

Conventions (also at the top of `score.js`):

- Visitors and cloners are the sum of GitHub's daily uniques, so someone who
  returns on another day counts twice: an upper bound.
- Own clones count. CI runs on every push and pull request and each is a clone,
  which is how the baseline reached 88. Keep the repository quiet from day -5 to
  day 14.
- "Outside the team" is anyone not listed in `launch.json` and not a bot.
- "It worked" visits are growth in the popular-paths count of the link between
  the day-7 and day-14 snapshots; the path comes from `itWorkedUrl` in
  `package.json`.

## Results

Not yet. The post has not happened.

## Funnel, and what each step reads from

| Step | Where it is read | Measurable now |
|---|---|---|
| Landing page or GitHub visit | fork traffic, views and referrers | Yes |
| Clone | fork traffic, clones | Yes, inflated by our own CI |
| `install.sh` finished | the "It worked" link in its closing message, in top paths | Only for people who open it |
| Three permissions granted | nothing leaves the Mac | No |
| First dictation | the same link, shown again after it | Only for people who open it |
| Still dictating a week later | nothing leaves the Mac | No; ask in the "It worked" Discussion |

Nothing is collected from anyone's Mac. The two steps that cannot be measured
stay unmeasured on purpose.

## Needs the owner

- Create a Discussions category named **It worked** (Settings, Discussions,
  Categories; the API cannot do this). `package.json`'s `itWorkedUrl` points at
  `/discussions/categories/it-worked`, and today that is a 404.
- Detach the fork from Nabzx/openstream, if you still want it findable in
  GitHub search. A fork is hidden from search results.
- Add `LAUNCH_TRAFFIC_TOKEN` as above.
- Post the Show HN from your own Hacker News account.

## Credits

Launch video: music by Sascha Ende (ende.app, CC BY 4.0), voice by ElevenLabs.
