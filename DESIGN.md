---
name: OpenStream
colors:
  primary: "#2B4C8C"
  on-primary: "#FFFFFF"
  neutral: "#F2F2F4"
  on-neutral: "#1D1D21"
  surface: "#FFFFFF"
  muted: "#5C5C66"
  success: "#1F7340"
  warning: "#8A5300"
  danger: "#B42318"
  input-border: "#8E8E96"
  primary-dark: "#9DB4E8"
  on-primary-dark: "#16112E"
  input-border-dark: "#6A6A75"
  neutral-dark: "#131316"
  on-neutral-dark: "#ECECF1"
  surface-dark: "#1E1E23"
  muted-dark: "#A3A3AE"
  success-dark: "#6FD49A"
  warning-dark: "#F2B851"
  danger-dark: "#FF8A80"
typography:
  heading:
    fontFamily: 'ui-serif, "New York", Georgia, serif'
    fontSize: 28px
  body:
    fontFamily: '-apple-system, "SF Pro Text", system-ui, sans-serif'
    fontSize: 15px
rounded:
  card: 22px
  keycap: 12px
  button: 999px
spacing:
  xs: 8px
  sm: 16px
  md: 24px
  lg: 32px
  xl: 48px
  2xl: 64px
  row: 60px
elevation:
  layer: "0 1px 2px rgba(0,0,0,0.08), 0 8px 24px rgba(0,0,0,0.10)"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    fontWeight: 600
    rounded: "{rounded.button}"
  input:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.input-border}"
    borderWidth: 1px
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    shadow: "{elevation.layer}"
  keycap:
    rounded: "{rounded.keycap}"
  problem-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    shadow: "{elevation.layer}"
    headingColor: "{colors.danger}"
  nav-sidebar: {}
---

## Overview
- Native to the Mac, premium, minimalistic, promoting creativity and depth; never cute. [A5, A6]
- On the scales: lively 4 of 5, playful 5 of 5, rich 4 of 5, unusual 5 of 5. [A7]
- Premium comes from layered material: layered surfaces, soft light and edges. [A10]
- Depth is depth you see: stacked layers, things sit above others. [A11]
- Playful in both motion and composition. [A12]
- A few things, each rich: one or two elements, highly finished. [A14]
- When everything works, Home gives a small moment of delight. [A9]
- When something is wrong, the whole screen is the problem, with nothing else until it is fixed. [A8]

## Colors
- Light and dark both, following the Mac's setting. [A15]
- Light uses {colors.neutral}, {colors.surface}, {colors.on-neutral}, {colors.muted}, {colors.success}, {colors.warning} and {colors.danger}. [A18]
- Dark uses {colors.neutral-dark}, {colors.surface-dark}, {colors.on-neutral-dark}, {colors.muted-dark}, {colors.success-dark}, {colors.warning-dark} and {colors.danger-dark}. [A18]
- The accent is ink blue: {colors.primary} in light, {colors.primary-dark} in dark. [A32]
- Text on the accent is {colors.on-primary} in light and {colors.on-primary-dark} in dark. [A18]
- The accent marks one action only. [A19]

## Typography
- Headings are New York at 28px: {typography.heading}. [A16, A20]
- Body text is SF Pro at 15px: {typography.body}. [A17, A20]

## Layout
- Spacing steps are 8, 16, 24, 32, 48 and 64px. [A22]
- List rows are 60px tall. [A22]
- Navigation is a sidebar. [A25, A26]
- Settings groups are accordion cards: collapsed, each shows its values in a 13px summary; one is open at a time; a search opens them all. [A39]

## Elevation & Depth
- Things are separated by a surface with the {elevation.layer} shadow, with no lines. The one exception is the four-step pipeline on Home, whose steps are joined by thin lines. [A23, A38]
- Keep the shadows under the layers. [A29]

## Shapes
- Cards have 22px corners, keycaps 12px, and buttons are fully round. [A21]

## Components
- button-secondary has a neutral fill and no border; ghost buttons are transparent. [A42]
- button-primary is solid: filled with the accent, on-accent text, weight 600. [A24]
- input sits on the surface with a 1px {colors.input-border} border, {colors.input-border-dark} in dark: 3:1 against the surface, as WCAG 1.4.11 asks. [A24, A35]
- card is a raised surface with {rounded.card} corners and the {elevation.layer} shadow. [A21, A23]
- keycap has {rounded.keycap} corners. [A21]
- problem-panel is a raised surface whose heading is in the danger colour. On Home the first failing step of the pipeline is the whole screen. [A27, A38]
- held-text panel in the overlay takes the window's look: a 22px card, a danger heading in New York, a neutral inset for the text, one "Got it" button. The text is already on the clipboard. [A40, A41]
- nav-sidebar: navigation is a sidebar. [A25, A26]

## Do's and Don'ts
- Never give it a generic AI look. [A30]
- Never make it cute. [A6]
- The wording drawn in the interview's preview is not the product's voice. [A28]

## Open
- Icons and imagery (the sidebar has none; status rows keep the monoline set)
- Reference apps

## Settled in the build
- Motion: the overlay's spring (response 0.14 s, damping 0.62), as a cubic-bezier on the window; press 0.97 over 140 ms; nothing over 300 ms; Reduce Motion cuts every spring. [A33]
- The moment of delight is Today, now one line under the pipeline: words today, and when and where the last dictation landed, counted from local History. Nothing shows when History is empty. [A34, A38]
- The overlay shows a red dot, bars and m:ss while recording, "Writing…", then a tick and "N words in App". [A41]
- The microphone opens only while the hotkey is held; Settings lists devices without opening one. [A43]
- Where a staged version and a recorded answer differ, the staged version wins. [A37]
- Voice is Warm: second person, full sentences. [A36]
- Keycap font is SF Pro; JetBrains Mono stays for paths and scripts only. [A33]
