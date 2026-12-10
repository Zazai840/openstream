const test = require("node:test");
const assert = require("node:assert/strict");
const { isSamePage, isTrustedSender } = require("./windowSecurity");

// Group C of the release audit: a dropped .html file took over the window.
const APP = "file:///Applications/OpenStream.app/Contents/Resources/app/dist/index.html";

test("a dropped HTML file is not the same page as the app", () => {
  assert.equal(isSamePage(APP, "file:///Users/me/Downloads/evil.html"), false);
});

test("a remote page is not the same page as the app", () => {
  assert.equal(isSamePage(APP, "https://example.com/"), false);
});

test("the app page, with or without a hash, is allowed", () => {
  assert.equal(isSamePage(APP, APP), true);
  assert.equal(isSamePage(APP, `${APP}#/settings`), true);
});

test("the dev server page is allowed, another localhost port is not", () => {
  assert.equal(isSamePage("http://localhost:5173/", "http://localhost:5173/#x"), true);
  assert.equal(isSamePage("http://localhost:5173/", "http://localhost:9999/"), false);
});

test("an unparseable URL is not the same page", () => {
  assert.equal(isSamePage(APP, "not a url"), false);
  assert.equal(isSamePage("", APP), false);
});

function senderOf(webContents, frame) {
  return { sender: webContents, senderFrame: frame };
}

test("only the window's own top frame is a trusted sender", () => {
  const mainFrame = {};
  const webContents = { mainFrame };
  const window = { webContents, isDestroyed: () => false };
  assert.equal(isTrustedSender(senderOf(webContents, mainFrame), window), true);
  assert.equal(isTrustedSender(senderOf(webContents, {}), window), false, "an iframe");
  assert.equal(isTrustedSender(senderOf({ mainFrame: {} }, mainFrame), window), false, "another window");
  assert.equal(isTrustedSender(senderOf(webContents, mainFrame), null), false, "no window");
  assert.equal(isTrustedSender(senderOf(webContents, mainFrame), { ...window, isDestroyed: () => true }), false);
});
