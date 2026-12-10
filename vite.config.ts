import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";

const { PACKAGED_POLICY } = createRequire(import.meta.url)("./electron/contentSecurityPolicy.js");

// The packaged page loads from file:, where no response header carries a policy.
const packagedCsp = {
  name: "packaged-csp",
  apply: "build" as const,
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: PACKAGED_POLICY }, injectTo: "head-prepend" as const },
  ],
};

export default defineConfig({
  plugins: [react(), packagedCsp],
  base: "./",
  build: {
    outDir: "dist",
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/**/*.test.mjs"],
    exclude: [".claude/**", "vendor/**", "node_modules/**"],
  },
});
