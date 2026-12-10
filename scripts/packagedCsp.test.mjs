import { test, expect } from "vitest";
import { build } from "vite";
import { createRequire } from "node:module";

const { PACKAGED_POLICY } = createRequire(import.meta.url)("../electron/contentSecurityPolicy.js");

// The packaged window loads index.html from file:, where no response header can
// carry the policy, so the built page itself must.
test("the built index.html carries the packaged CSP as a meta tag", async () => {
  const out = await build({ logLevel: "silent", build: { write: false } });
  const html = [out].flat().flatMap((o) => o.output).find((f) => f.fileName === "index.html").source;
  expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${PACKAGED_POLICY}">`);
});
