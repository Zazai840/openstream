# site/

The OpenStream landing page: one self-contained `index.html` with inline CSS
and JS, no build step, no dependencies, no fonts or images to fetch. It uses
the app's Paper look and follows the visitor's light or dark setting.

Sections: first screen with a drawn "hold to try" demo, how it works, what it
does, privacy, and the four-step install guide. The install steps must match
`install.sh` and the README; change them together.

## Preview locally

```bash
open site/index.html
```

## Publishing

The page is served at `zazai.dev/openstream` from the portfolio site, which
holds a copy of this file as `openstream/index.html`. Re-copy it there after
any change here. Every link in the page is absolute, so the copy needs nothing
else.
