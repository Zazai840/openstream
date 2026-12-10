// Issue G of the OPEN-111 audit: the DMG must ship notices for FluidAudio
// (Apache-2.0) and JetBrains Mono (OFL-1.1), each with its full licence text.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test("the build copies THIRD_PARTY_NOTICES.md into the app", () => {
  const entry = pkg.build.extraResources.find((r) => r.to === "THIRD_PARTY_NOTICES.md");
  assert.ok(entry, "extraResources has no notices entry");
  assert.ok(fs.existsSync(path.join(root, entry.from)), "notices source file is missing");
});

test("the notices carry the full FluidAudio and JetBrains Mono licence texts", () => {
  const text = fs.readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.match(text, /TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
  assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(text, /Copyright 2020 The JetBrains Mono Project Authors/);
});
