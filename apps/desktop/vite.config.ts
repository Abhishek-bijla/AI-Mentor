import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";

// Strict CSP for the production build only (Vite dev needs inline HMR preamble).
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; connect-src 'self' blob:; font-src 'self'; media-src 'self' blob:; " +
  "object-src 'none'; base-uri 'self'; form-action 'self'";

function cspPlugin(): Plugin {
  return {
    name: "mentoros-csp",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}

// React's production build embeds an error-decoder web URL inside error-message strings
// (never fetched). Rewrite it to a neutral local marker so dist/ has no external URLs.
function stripReactErrorUrl(): Plugin {
  return {
    name: "mentoros-strip-react-error-url",
    apply: "build",
    renderChunk(code) {
      const url = "https://reactjs.org/docs/error-decoder.html?invariant=";
      if (!code.includes(url)) return null;
      return { code: code.split(url).join("react-error-code:"), map: null };
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), cspPlugin(), stripReactErrorUrl()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8765", changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    // Keep everything inline/bundled; no external resources.
    assetsInlineLimit: 0,
    // three.js lives in the lazily loaded Model3dView chunk (~600 kB); the main bundle stays small.
    chunkSizeWarningLimit: 700,
  },
});
