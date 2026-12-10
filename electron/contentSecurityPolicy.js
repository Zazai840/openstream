// The renderer only reaches the main process over the contextBridge and makes
// no network requests of its own, so the packaged page locks every resource to
// 'self'. Shared by the packaged index.html (a meta tag, injected at build)
// and the dev header, which additionally allows Vite's HMR.
const PACKAGED_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

const DEV_POLICY =
  "default-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:5173 ws://localhost:5173 data:";

module.exports = { PACKAGED_POLICY, DEV_POLICY };
