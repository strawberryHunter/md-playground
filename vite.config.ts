import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Lets the page share memory between threads. On GitHub Pages public/isolate.js does the same. */
const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  // WebKit refuses a worker that is answered with "304 not modified": it does not find the headers there
  "Cache-Control": "no-store",
};

/** The engine's own JavaScript is served as it is; the development server would refuse to import it from public/. */
const engineAsItIs: Plugin = {
  name: "engine-as-it-is",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      if (request.url?.startsWith("/engine/")) request.url = request.url.replace(/\?import$/, "");
      next();
    });
  },
};

export default defineConfig({
  // Relative base so the build works on GitHub Pages under any repo name.
  base: "./",
  plugins: [react(), engineAsItIs],
  worker: { format: "es" },
  server: { headers },
  preview: { headers },
  build: { target: "es2022" },
  test: { environment: "node", include: ["src/**/*.test.ts", "tests/**/*.test.ts"] },
});
