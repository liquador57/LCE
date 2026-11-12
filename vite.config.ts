import { defineConfig, type Plugin } from "vite";

const CSP =
  "default-src 'self'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:";

// Adds the Content-Security-Policy meta tag to production builds only.
// The dev server needs inline scripts for hot reload, which this CSP would block.
function productionCsp(): Plugin {
  return {
    name: "lce-production-csp",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

export default defineConfig({
  // Relative base so the build works under GitHub Pages subpaths.
  base: "./",
  worker: { format: "es" },
  plugins: [productionCsp()],
});
