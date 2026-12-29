# Visual identity: blue glass

*Direction for the app, the overlay, the icons, and the landing page.*

> **Direction, December 2026: `DESIGN.md` now holds the app's look**, from a design interview whose answers are in `design/answers.md`. It replaces the Paper theme below as the direction for new UI work. The desktop window now uses `DESIGN.md` (all six screens, `src/index.css`); the push-to-talk overlay uses the same tokens (`electron/overlay/overlay.css`).
>
> **Update, December 2026: the app window and push-to-talk overlay now use the Paper theme.** This section is current for those two surfaces. Where the rest of this file describes blue glass, vibrancy, the brand blue `#8FC4FF`, glow, or "dark only, no light variant" for the window or overlay, the Paper theme replaces it, except the push-to-talk pill's glass (described below). The icon, menu-bar icons, landing page and installer art still use blue glass until a later recolouring change.

## Paper theme (window and overlay)

Warm paper, ink-blue accent, New York serif headings. Calm to read transcripts in, and deliberately not a developer-tool look. The maintainer picked it from four proposals (Clear glass, Native, Studio, Paper) and chose to follow the Mac's light/dark setting. Layout, wording and behaviour are unchanged; this pass changes colour, type, material, spacing and motion only.

- **Appearance:** follows macOS through `prefers-color-scheme` (`color-scheme: light dark`). `nativeTheme.themeSource` stays `"system"`. `electron/main.js` repaints the window ground when the Mac switches, and never shows or focuses the window to do so.
- **Material:** solid. No vibrancy, no `backdrop-filter`, no gradients, no glows, no drop shadows in the window. Depth is a 1px line. The one exception is the push-to-talk pill (below).
- **Overlay pill is glass:** the pill and its one-line messages use the window's native `vibrancy: "popover"` (follows light/dark; `"hud"` is always dark and looked muddy in light mode; `visualEffectState: "active"`, reapplied with `setVibrancy("popover")` after creation) under a light sheen: a bright top edge fading to a 14% surface tint, with a half-pixel ring instead of a border (a flat 35% tint read as a grey slab). CSS `backdrop-filter` cannot blur the desktop through a transparent Electron window, so the material is native and CSS adds only the sheen, a half-pixel rim and a top highlight that brighten with the voice level. The "Couldn't place your text" panel is a solid 22px card with a danger New York heading, an inset for the text and one "Got it" button (the text is already on the clipboard): `main.js` turns the vibrancy off while it shows and back on when it is dismissed. Reduce Transparency falls back to a solid surface in CSS. Motion: bars move on a lively spring (response 0.14 s, damping 0.62), the pill contents swell with the voice (the native material cannot scale), "Writing…" cross-fades in with a shimmer, a tick and "N words in App" shows for about two seconds when the text lands, and the pill then fades out over 150 ms. It still appears instantly on key-down. Reduce Motion turns springs, swell and shimmer off. While recording, hovering the pill shows a cross that cancels the dictation like Escape; `main.js` polls the cursor (the window ignores the mouse, and forwarded mouse moves were unreliable with no window open) and accepts clicks only over the cross.
- **Colour roles** (`:root` in `src/index.css`; the overlay repeats the subset it uses in `electron/overlay/overlay.css` and must be kept in step). No raw colour appears outside those blocks.

| Role | Light | Dark | Use |
|---|---|---|---|
| `--ground` | `#F4F1EA` | `#181715` | window |
| `--surface` | `#FBF9F4` | `#211F1C` | cards, toolbar, overlay panel |
| `--inset` | `#ECE7DC` | `#121110` | fields, keycaps, pills, tiles |
| `--line` / `--line-hi` | `#D9D2C2` / `#8F8672` | `#34312B` / `#7C7567` | hairlines / control edges |
| `--fg-hi` / `--fg` | `#1C1913` / `#2B2822` | `#F6F2E9` / `#E4DFD2` | headings / body |
| `--muted` / `--faint` | `#5A5448` / `#675F50` | `#B8B1A2` / `#A39C8C` | secondary / small labels |
| `--acc`, `--btn`, `--live` | `#2B4C8C` | `#9DB4E8` | links, primary button, recording signal |
| `--ok` / `--wait` / `--err` | `#2F6B3F` / `#7F5400` / `#B0301C` | `#8CC49A` / `#E3B764` / `#F29682` | ready, starting, error (each with a `-tint` pill ground) |

- **Contrast:** every text role is at least 4.5:1 on ground, surface and inset in both appearances (lowest: faint on inset, light, 5.1:1; error pill, light, 4.8:1). Control edges are at least 3:1 against the surface they sit on. State is never colour alone: pills keep their words.
- **Type:** system sans at 13px; sizes 11, 12, 13, 15 and 21px. Headings (`h1`, group and setting names, drop-zone title, overlay error title) use `--font-head` (`ui-serif`, New York on macOS). JetBrains Mono stays for keys, commands and held text. Numerals are tabular.
- **Spacing:** a 4px scale (4, 8, 12, 16, 20, 24, 32).
- **Motion:** ease-out `cubic-bezier(0.23, 1, 0.32, 1)`; button press scales to 0.97 over 120ms; nothing over 300ms; no entrance animation on the overlay. Reduce Motion drops the press scale and the recording-mark fade.
- **Accessibility settings:** Increase Contrast (`prefers-contrast: more`) raises muted/faint text to body text and hairlines to control edges. Reduce Transparency needs no fallback because nothing is translucent.

## History

The material below this heading records the previous blue-glass identity. It does not describe the current window or overlay, which follow the Paper theme above. Keep this history for reference when reviewing older assets or decisions.

This identity has moved twice. Phase 4's window pass (#242) gave the app a macOS-native look. The launch rebrand (#276, #278-#282) then committed to a **terminal / phosphor** direction: Space Mono, phosphor green on near-black, hard edges, and a scanline. Days later (#300, August 2026) the direction changed again to **blue glass**: the terminal structure stays, but the green rotates to blue, the geometry softens, the font changes, and the push-to-talk overlay becomes a real macOS glass panel. This doc describes the blue-glass identity as shipped; the earlier passes are in the git history.

## The direction in one line

This describes the earlier blue-glass direction, not the current Paper theme. OpenStream is a dictation tool whose product thesis is that **a spoken line break should never submit your command**. The earlier identity used white text, a soft blue accent, rounded panels, and near-clear glass. The app window and push-to-talk bar used native macOS vibrancy. In the app, low-opacity panels and a low blur let the desktop show through (the "Liquid" direction, `upstream #350`). The landing page had its own treatment.

## Why navy + blue-glow needs care

This palette sits right next to a look that reads as generated: *the cyberpunk dashboard*: a navy background, bright cyan accent, glow on everything, and a grid or scanline. It's the same trap the phosphor green fell into (near-black + a lone acid pop). Blue glass avoids it the same way: by being a coherent, restrained world rather than a dark theme with a loud accent.

- **Glow is a highlight, not a coat of paint.** After `upstream #341` it belongs on the mark and nothing else. The first cut of the identity put a bloom on labels, headings, pills, the primary button, the focus ring and more, and the window read as generated. If everything glows, nothing reads.
- **Glass is a material, not a filter.** Both the window and the overlay use native `vibrancy`. The app panels (Liquid, `upstream #350`) are a bright film at `rgba(255,255,255,0.07)`, `blur(8px) saturate(1.7)`, with an inset rim so the light catches the edge. Low blur and low tint are what make it read as clear rather than frosted. Text carries one shadow pass for the bright-wallpaper case, never stacked. Reduce Transparency swaps the whole thing to a solid navy via `@media (prefers-reduced-transparency: reduce)`.
- **Hierarchy is shades of blue-grey**, not blue-vs-grey. `--fg` is a warm off-white; `--muted` and `--faint` step down through blue-greys; the two accents (`--acc`, `--acc-2`) are the only saturated colour.
- **Soft, not round.** `10px` radius, `7px` on small controls, pill on toggles and tags. Not pronounced, not pill-shaped buttons.
- **Terse, man-page copy.** `SYNOPSIS / SAFETY / INSTALL`. No marketing throat-clearing. The `> ` prompt prefix and `──` rule marks survive as quiet nods to where this tool lives.

<a id="anti-references--do-not-do-these"></a>
### Anti-references: do not do these

Animated grid / "tron" lines · a full glow on every element · gradient-mesh backgrounds · pure `#00BFFF` cyan (too electric) · a dark blue *tint* on every panel (the frosted look the Liquid pass moved away from) · pronounced `border-radius: 16px+` everywhere · a second bright hue competing with the blue.

## Tokens

### Colour

The app window runs on `vibrancy: "hud"` (`upstream #350` swapped it from `"under-window"`, which is too dark and desaturated to read as clear glass), so its surfaces are `rgba` over the material, not solid. Values below are the Liquid set; the Reduce-Transparency fallback swaps `--screen*` and `--line*` to opaque navy in a media query at the end of `index.css`.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0A1420` | solid navy for the Reduce-Transparency fallback ground |
| `--screen` | `rgba(255,255,255,0.07)` | a bright near-clear film for panels and cards |
| `--screen-2` | `rgba(255,255,255,0.055)` | keycaps, fields, the select, buttons, insets |
| `--rim` | `inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -1px 0 rgba(255,255,255,0.06)` | a highlight that catches panel edges, used on every glass surface |
| `--acc` | `#8FC4FF` | primary: prompts, the live state, links, primary button |
| `--acc-2` | `#52E6D6` | secondary: "starting" / pending state |
| `--err` | `#FF6B54` | genuine errors only: a missing permission, a dead server. Never decoration. |
| `--fg` | `#EAF2FF` | body text |
| `--fg-hi` | `#FFFFFF` | headings, active labels |
| `--muted` | `#C2D2E6` | captions, secondary text, disabled |
| `--faint` | `#93A6BF` | small labels, the beta tag, empty-state text |
| `--line` | `rgba(255,255,255,0.12)` | hairlines between rows |
| `--line-hi` | `rgba(255,255,255,0.22)` | visible borders |
| `--glow` | `rgba(143,196,255,0.5)` | the one tight halo on the mark, nowhere else |
| `--shadow-text` | `0 1px 3px rgba(0,0,0,0.42)` | one pass on text over near-clear glass, never stacked |

Cards and panels also carry `backdrop-filter: blur(8px) saturate(1.7)` plus `--rim`. The **overlay** uses a lighter set again, with whiter text and a brighter rim. See its section. The **landing page** has its own palette entirely and is not glass.

### Type

- **The app UI and prose run on the system sans** (`system-ui` / SF Pro), set in `upstream #342`. A monospace chrome read as a terminal cosplay rather than a Mac app.
- **[JetBrains Mono](https://www.jetbrains.com/lp/mono/)** is kept, still bundled, for the places where the literal characters matter: the wordmark, the commands table, keycaps, and the hotkey readout. Ligatures off. Rounder letterforms than Space Mono, which is why it won over the earlier terminal direction.
- Bundled, not fetched: the app and overlay share one variable `electron/overlay/jetbrains-mono.woff2` (latin subset, ~56 KB) locally so an offline first run still renders; the landing page pulls it from Google Fonts. Fallbacks: `system-ui, -apple-system, sans-serif` for the UI, `ui-monospace, "SF Mono", Menlo, monospace` for the mono.
- The wordmark is JetBrains Mono bold: `~ openstream`.
- Scale: `13.5px` base in the app, `15-16px` on the landing page, `line-height` ~`1.6`. Headings step up modestly.
- Uppercase labels get `letter-spacing: 0.05-0.13em`.

### Geometry & motion

- `--r: 10px` (cards, panels, the mark), `--r-sm: 7px` (buttons, fields, keycaps, tabs), `999px` (pills, the toggle, tags).
- Borders `1px solid var(--line-hi)`, whiter since the Liquid pass. No box-drawing marks on labels any more (`upstream #345`).
- Shadows: no drop shadows. Every glass surface carries `--rim` (a bright inset top edge, a faint bottom one). The one glow shadow left is the mark's tight halo (`upstream #343`).
- **Motion budget: one orchestrated moment per surface.** The landing hero gets its boot-and-demo sequence. In the app: the blinking block cursor, the mark's pulse while recording, the waveform. The scanline does not move and is dialled almost to nothing. Respect `prefers-reduced-motion`.

### The wordmark

`~ openstream` lowercase in JetBrains Mono, shell-prompt prefix and a blinking block cursor:

```
~ openstream █
```

The **mark** in the app is a small glass tile (32px, `--screen` fill, `--rim`, one tight `--glow` halo) with the stream glyph in `--acc` (`upstream #352`). The old glowing ring suited the frosted look, not the clear one. The app icon still carries the full two-line stream; the Home hero and the menu-bar icon, at ~18px, carry a single wave, since two lines tangle into a blob that small. `assets/icon.svg` and `scripts/build-icons.sh` hold the app icon and the menu-bar icon, kept in step; the window no longer shows the mark.

### Window layout

The window has a 176px sidebar (148px at the 560px minimum width) with `OpenStream` in the serif and a Beta tag at its top, then Home, History, Files and Settings with icons. Every screen shares one frame (`src/components/PageFrame.tsx`): a serif title, one line of context, a content column of at most 640px, 24px between groups, 8px inside a group and a 32px page edge (20px at 560px). Settings is a search field over collapsible group cards (one open at a time, each showing a 13px summary of its values when closed), each setting a row with its control on the right. The push-to-talk overlay is a 172 by 44px pill showing a red dot, the waveform and a running time while the key is held, and "Writing…" until the text lands.

## Per-surface

<a id="1-app-window--srcindexcss--electronmainjs--done-upstream-300-glass-in-upstream-301-refined-in-upstream-341-liquid-in-upstream-350"></a>
### 1. App window: `src/index.css` + `electron/main.js` (done, `upstream #300`, glass in `upstream #301`, refined in `upstream #341`, Liquid in `upstream #350`)

`createWindow` runs on `vibrancy: "hud"` + `visualEffectState: "active"` + `backgroundColor: "#00000000"` (transparent, so the material shows; the CSS carries the fallback). `index.css` keeps `body` near-transparent and every card/panel a bright film with `blur(8px) saturate(1.7)` + `--rim`, so the desktop reads through as clear glass. `--r` / `--r-sm` radius across cards, buttons, fields, keycaps, the mark; pills and the toggle full-round. The macOS chrome (traffic lights, hidden-inset title bar) stays. An in-app gradient behind the glass was tried and dropped: the maintainer preferred the plain clear glass showing the real desktop.

**#341** was the first follow-up, once the identity was live and reading as generated: system sans for the UI (mono only for literal characters, see Type); glow cut back to the mark; flat de-saturated panels; the `──` and `>` decoration off the labels and links; tinted sentence-case pills; bigger controls; the wordmark-plus-segmented-control toolbar. Before/after: [claude.ai/code/artifact/9aea174f](https://claude.ai/code/artifact/9aea174f-3d78-4db2-b08c-35f734025d4c).

**#350 (Liquid)** took the still-generic cyan-on-navy to a near-clear material: bright film panels, low blur, a refracting rim, the accent softened to `#8FC4FF`, the mark redrawn as a glass tile, and a `@media (prefers-reduced-transparency: reduce)` block that swaps the whole window to a solid navy. It also rebuilt the Settings page as one repeated block (name, context, control) instead of three competing treatments. Five blue-glass options were mocked first: [claude.ai/code/artifact/91d4610a](https://claude.ai/code/artifact/91d4610a-0c35-4c5f-934a-8b3403fb51d3).

<a id="2-push-to-talk-overlay--electronoverlay--electronmainjs--done-upstream-300--upstream-301-liquid-in-upstream-358"></a>
### 2. Push-to-talk overlay: `electron/overlay/` + `electron/main.js` (done, `upstream #300`, `upstream #301`, Liquid in `upstream #358`)

The overlay window runs `vibrancy: "hud"`, `visualEffectState: "active"` (it's only ever shown `showInactive()`), `roundedCorners: true`, `hasShadow: true`, `13px` radius to match. **#358** brought it up to the app's Liquid look, a release behind: `overlay.css` now uses the same near-clear film as the app cards (`--screen` at `rgba(255,255,255,0.09)`, `blur(8px) saturate(1.7)`, `--rim`, one soft drop shadow) instead of the old blue wash and inner glow. The status word is the system sans in sentence case, the `>` prefix and the blinking cursor are gone, the held-result panel matches the app's inset and buttons, and only the held text stays mono. The waveform is taller, drawn in `--acc`, and rides a slow ripple (`overlay.js` `idleLevel()`, `prefers-reduced-motion`-aware) while the mic is quiet.

**Not shipped: true Liquid Glass.** The macOS 26 material (`NSGlassEffectView`) is not exposed to Electron. A native Swift overlay (`upstream #301`, post-launch) is the only way to get it, and carries real upside (drops a Chromium view and sharpens the waveform), but it is a one-to-two-week project with a `NSVisualEffectView` fallback for macOS 13-25.

<a id="3-app-icon--menu-bar-icons--assetsiconsvg-electronicons--done-upstream-300"></a>
### 3. App icon + menu-bar icons: `assets/icon.svg`, `electron/icons/` (done, `upstream #300`)

Navy tile with a soft radial, the stream-in-ring mark in `--acc` with a Gaussian glow (two-line stream on the tile, single wave in the menu bar). Menu bar: idle stays a black macOS *template* glyph; recording is `#5CB8FF`, transcribing `#4FE0D4`. Regenerate via `scripts/build-icons.sh`.

<a id="4-launch-surfaces--dmg-background-social-image-readme-banner--done-upstream-300"></a>
### 4. Launch surfaces: DMG background, social image, README banner (done, `upstream #300`)

Sources in `assets/branding/*.svg`, rasterised by `scripts/build-branding.sh` (rsvg-convert + JetBrains Mono). Navy gradient grounds, blue wordmark and mark. The social preview PNG is uploaded by hand in repo Settings.

<a id="5-landing-page--siteindexhtml--done-liquid-in-upstream-363"></a>
### 5. Landing page: `site/index.html` (done; Liquid in `upstream #363`)

A single self-contained HTML file. It stays its **own surface**, not a port: dark by design, its own sharper web-native character, but the palette, the type discipline and the voice now match the app. Dark navy ground (`#0A1420`), the `#8FC4FF` accent, the system sans for the headline and prose, JetBrains Mono kept for the wordmark, the hero demo terminal and the install block. No glow text-shadows.

Structure: a 100vh hero with the looping demo terminal (which now shows the break-safety behaviour, not a film quote), then `why` (the 40-vs-150 wpm bars), `what`, `install`, `status`. `upstream #365` dropped the terminal costume: the fixed bright-blue status bar, the scanline, the `──` on section labels, the `>` on the install button, the forced lowercase (the `~ openstream` wordmark stays lowercase). Google Fonts is allowed here (not offline-first, unlike the app). British spelling, no em or en dashes.

### 6. Tray menu / notification wording

Can't theme the OS chrome. Tray tooltips use lowercase idle and listening states. Menu items are lowercase.

## Decisions

- **2026-12: Paper theme for the window and overlay**, following the Mac's light/dark setting. Replaces blue glass (#300, #350, #358) and the dark-only rule for those surfaces; the brand blue, icon, site and installer art are recoloured in a separate later change. Chosen by the maintainer from four prototypes.

- **Reference direction**: *(Aug 30 2026)* blue glass: calm, luminous, and soft-cornered. Supersedes the terminal / phosphor direction settled two weeks earlier, which itself superseded the macOS-native look. Each pivot was the maintainer's call, made against prototypes.
- **Colour** *(blue-glass direction, #350)*: `#8FC4FF` soft blue accent, white text, and navy `#0A1420` fallback ground. `#52E6D6` aqua was for pending state only. One red `#FF6B54` was reserved for genuine errors. There was no second bright hue or light variant. The previous colours were `#7FCBFF` on `#14335F`.
- **Glass window** *(#301, pre-launch)*: the app window runs on `vibrancy: "under-window"`, panels translucent, text shadowed, solid-navy fallback. The overlay is the same idea at a lighter setting. True Liquid Glass (`NSGlassEffectView`, macOS 26) is still a native rewrite and still out of scope.
- **Window refinement** *(#341, post-launch)*: the first cut of blue glass read as generated. The fix, a skin pass with no layout change: system sans for the UI, glow on the mark only, flat de-saturated panels, no terminal decoration, tinted pills, bigger controls, a proper toolbar.
- **Liquid** *(#350, post-launch)*: #341 was cleaner but still generic. Moved to a near-clear material (bright film panels, low blur, refracting rim, softer `#8FC4FF`), redrew the mark as a glass tile, added the reduced-transparency fallback, and rebuilt Settings as one repeated block. Chosen from five blue-glass mocks. Follow-up: the window vibrancy went `"under-window"` to `"hud"` because the dark background material read as flat blue-grey under the clear film; a painted in-app gradient behind the glass was tried and dropped in favour of the real desktop showing through.
- **Overlay to Liquid** *(#358, post-launch)*: the overlay onto the app's near-clear material, the terminal decoration gone (`>`, blinking cursor, lowercase, `[ ]` buttons), the waveform taller and drawn in the accent with a quiet idle ripple.
- **Landing to Liquid** *(#363, post-launch)*: the landing page's palette, type and voice brought in line with the app (`#8FC4FF`, system sans for reading, sentence case), the terminal costume dropped (status bar, scanline, `──`, `>`). Kept as its own dark web-native surface, not a port. Its hero demo now shows the break-safety behaviour instead of a film quote.
- **Font**: JetBrains Mono, bundled locally for the app and overlay (one variable woff2), Google Fonts on the landing page. No separate display face.
- **Geometry**: `10px` / `7px` / pill radius. Soft, not round.
- **Overlay**: native `vibrancy: "hud"` + rounded + shadow; CSS glass on top. `upstream #358` brought it to the app's Liquid material and dropped the terminal decoration (the `>` prefix, the blinking cursor, lowercase, `[ ]` buttons). True Liquid Glass is still a post-launch native rewrite (`upstream #301`).
- **Name**: stays *OpenStream*. A rename (`upstream #299`) is parked. It is not coupled to this change or planned for v1.0.
- **App window**: keep the macOS structure (traffic lights, hidden-inset title bar). No custom chrome. Keep every layout, flow, and the Permissions gate. Change only the skin.
- **Scope**: this pivot is a pre-launch pass. It changes tokens, geometry, fonts, overlay glass, icons, brand art, and the landing page. It does not move layout or behaviour, so `upstream #228`'s functional checks are unaffected; the overlay `vibrancy` change gets one manual-verification line.
