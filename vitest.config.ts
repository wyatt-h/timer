import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    /*
     * Node 25+ ships its own global `localStorage`, which shadows jsdom's and is
     * undefined without a backing file. Turning it off lets jsdom's storage show
     * through; on Node 22 (the deployed runtime) the flag changes nothing.
     */
    execArgv: ["--no-experimental-webstorage"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      /*
       * Next's compiler aliases `server-only` per bundling layer; outside a Next
       * build the package throws by design. Tests exercise the server modules
       * directly, so the marker resolves to the same empty module Next uses for
       * its server layer.
       */
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
});
