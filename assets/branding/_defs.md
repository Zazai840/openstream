# assets/branding/

These SVGs preserve the earlier blue-glass identity for artwork outside the app. The current app window follows the Paper theme described in [Visual identity](../../docs/design/visual-identity.md).

Build the raster images with `scripts/build-branding.sh`. The script needs `rsvg-convert` and Space Mono. Install `rsvg-convert` with `brew install librsvg`, then place `SpaceMono-*.ttf` in `~/Library/Fonts`.

The generated images are committed with their SVG sources:

| Source | Output | Size | Use |
|---|---|---|---|
| `dmg-background.svg` | `../dmg-background.png` and `../dmg-background@2x.png` | 640 × 384 | `electron-builder` DMG background |
| `social-preview.svg` | `../social-preview.png` | 1280 × 640 | Repository social preview, uploaded through repository settings |
| `readme-banner.svg` | `../readme-banner.png` | 1280 × 360 | Available banner image. The root README currently uses `assets/demo.gif` instead. |
