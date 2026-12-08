---
status: accepted
---

# One opt-in code word for a failed press

OpenStream sent nothing about its use, so nobody could tell how often a press of the
push-to-talk key ends without text at the cursor.

**A press that fails sends one of a fixed list of code words to a GoatCounter site,
only after the person has said yes.** The app asks once, in its window, and Settings
has the switch. `electron/failureCounter.js` owns the list, the address and the
request. The request is `GET /count?p=/failed/<code>&e=true&ns=true` with a fixed
User-Agent and language, no cookies and no referrer. Words, audio, app names, error
text, versions and identifiers are never part of it: a reason is read only to pick a
code, and only a code on the list can be sent.

Rejected: a count kept only on the Mac (it says nothing about other people's Macs),
GoatCounter's token API (an open-source build would publish the token) and a service
of our own (more code to run).

## Consequences

- `ns=true` tells GoatCounter not to group sends into a visit, so one person's
  repeated failures each count, whatever the site's Sessions setting is.
- The counter site should have all its data collection switched off, so that it
  keeps nothing beyond the count.
- Successful dictations are not counted, so the numbers give how often failure
  happens, not what share of presses fail.
- The count is rough. A press that never reaches the app cannot be counted, a count
  made while offline is dropped, and the address is public, so anyone can add to it.
- `no-speech` includes Option pressed for another shortcut, since the standalone
  Option key starts a recording either way.
- The service sees the sender's IP address in transit.
