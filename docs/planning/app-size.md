# Plan: dramatically reduce the app size

*Historical investigation written in August 2026 and measured in September 2026. Its measurements and tier recommendations describe the build at that time, not the current app. Check current issues before treating any listed tier or open item as active work.*

## Why

App size is OpenStream's most visible competitive weakness. OpenSuperWhisper's DMG is **11 MB**; ours, after #249 and Tier 0, is **128 MB**, and most of that is still the Electron runtime. To be the obvious choice for a local dictation tool, the download has to feel light.

**Hard guardrail:** transcription accuracy (Parakeet TDT 0.6b v3, since [ADR-0003](../adr/0003-parakeet-for-transcription.md)) and the deterministic cleanup must not regress. The only quality lever genuinely at risk is paragraph-break placement and the light edit of long dictations (ADR-0005), the two things the resident rewrite model does.

## Where the bytes are (measured, post-#326/#272, arm64 `.app` → DMG, `npm run dist` on real hardware)

| Component | Measured | Notes |
|---|---|---|
| **DMG (the actual download)** | **128 MB** | Was 142 MB before Tier 0. |
| **.app installed** | **274 MB** | Was 324 MB. |
| Electron Framework.framework | ~276 MB | The largest component. Locale packs had already been reduced to `en` and `en_GB` (#410), from about 60 languages and 47 MB. |
| `resources/bin/llama/` | 26 MB | `llama-server` and its dylibs. Tier 0 did not change them. See the remaining Tier 0 work below. |
| `resources/bin/transcription-helper` | 16 MB | A Swift helper that links FluidAudio statically. Parakeet's CoreML bundles (about 460 MB, confirmed in `~/Library/Application Support/FluidAudio`) download on first run instead of shipping in the app. |
| Native helpers (`hotkey-helper`, `accessibility-helper`) | ~0.3 MB | Small Swift binaries. |
| `app.asar` (project JavaScript) | 720 KB | It was 5.4 MB before unused `react` and `react-dom` were moved to devDependencies (#409). |

Confirmed arm64-only via `lipo -info` on the Electron binary - no accidental universal/x64 duplication. Resident RAM of `transcription-helper` + `llama-server` warm is still **not measured** - needs a human with Activity Monitor during a real dictation, not something safe to get from an automated session.

## The levers, by how far they get us

<a id="tier-0--trim-keep-electron-142-mb--128-mb-dmg--done"></a>
### Tier 0: trim, keep Electron (142 MB → 128 MB DMG). Done.

- ~~electron-builder pruning: drop unused locales~~ - done, #410 (47 MB).
- ~~Stop bundling react/react-dom unused~~ - done, #409 (4.7 MB in `app.asar`, mostly absorbed by DMG compression).
- Still open: drop `libmtmd` (multimodal) and the unused CLI binaries from the llama bundle if `llama-server` still links; strip symbols from `transcription-helper` and the llama dylibs.

Confirmed marginal against the Electron runtime, as expected - do the rest, but it doesn't change the story below.

<a id="tier-1--replace-the-runtime-128-mb-dmg--3045-mb"></a>
### Tier 1: replace the runtime (128 MB DMG → about 30-45 MB)

**Tauri** (Rust core and macOS `WKWebView`). The runtime is about 5 to 10 MB instead of the 276 MB Electron Framework measured above. The React renderer could remain unchanged because Tauri loads the same `dist/`. The Swift helpers (`hotkey-helper`, `accessibility-helper`) would also remain unchanged.

The work would port `electron/*.js`, including the main process, IPC surface, dictation and voice-edit coordinators, and model supervisors, to Rust. The coordinators are already pure, tested modules, and the orchestration logic is settled. The plan describes a substantial but bounded project.

**The central decision this plan needs an answer to.** It's a big rewrite with a clear payoff; the alternative is staying at ~128 MB forever.

<a id="tier-2--drop-the-resident-rewrite-model-45--18-mb"></a>
### Tier 2: drop the resident rewrite model (~45 → ~18 MB)

The rewrite model (now Qwen3 1.7B, ADR-0005; SmolLM2 when this was written) is about 1 GB on disk and about 1 GB of resident memory. It places paragraph breaks in dictations of four or more sentences in break-safe apps and makes the light edit of dictations of 12 or more words. Removing it would also remove the light edit, `resources/bin/llama/` (~26 MB), and about half of resident memory.

Options, in rising quality:
1. **Deterministic break placement:** a topic-shift heuristic or sentence-count rule. The project already has `segmentSentences`. This option may be lower quality; the plan called for measuring the difference.
2. **A tiny purpose-built model:** a 5 to 30 MB classifier or Core ML model that only answers "which sentence starts a paragraph".
3. **Make it opt-in:** do not download the model by default. The user could enable "smart paragraphs" and accept the 1 GB download.

This is a **quality-vs-size decision**. Needs the #67 / #126 break-placement evidence and a prototype.

<a id="tier-3--native-18--58-mb"></a>
### Tier 3: native (~18 → ~5-8 MB)

A Swift and SwiftUI rewrite with no web view, following OpenSuperWhisper's approach. It would rewrite everything and take an estimated six to twelve months. The plan considered it only if Tiers 1 and 2 were insufficient and the project had the runway.

## Recommended shape of the investigation

This decision tree spans many sessions, so the original author considered it a good fit for `/wayfinder`. The map's destination: **a decision on how far down the tiers to go, and a spec for the chosen tier.** The first tickets:

1. ~~**Measure the real breakdown**~~. Completed as #269.
2. **Tauri feasibility:** test whether the React renderer, Swift helpers, and Rust coordinator port work together, and estimate the port's cost. (Prototype.)
3. **Break placement without SmolLM2:** measure how much quality a deterministic rule loses against a small model. (Prototype; needs #67 and #126 data.)
4. **Tier 0 quick wins:** electron-builder pruning and llama-bundle trim were marked done in #272, with #409 covering React dependencies and #410 covering locales. The proposed llama-bundle trim (`libmtmd`, unused CLI binaries, symbol stripping) remained open.
5. **The risk-appetite call:** decide whether to pursue Tier 1, Tiers 1 and 2, or a native rewrite. (The original plan left this product decision to the user.)
