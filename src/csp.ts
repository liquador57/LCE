// The page's Content-Security-Policy (spec-explorer.md section 6.3). vite.config.ts puts it in a meta tag
// in production builds; tests/csp.test.ts pins every directive.
//
// - script-src: our own origin only. 'wasm-unsafe-eval' lets those scripts compile WebAssembly, which
//   the hand tracker (MediaPipe) needs; no other script source is allowed.
// - connect-src: our own origin (the hand-tracking pack) and the two GitHub hosts the loader reads from.
// - font-src 'none': the app uses system fonts only, and the page cannot load any other.
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self' https://api.github.com https://raw.githubusercontent.com",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "font-src 'none'",
].join("; ");

/** Splits a policy into directive name -> sources, in order. */
export function cspDirectives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) out.set(name, sources);
  }
  return out;
}
