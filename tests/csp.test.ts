import { describe, expect, test } from "vitest";
import { APP_CSP, cspDirectives } from "../src/csp";

describe("APP_CSP", () => {
  const d = cspDirectives(APP_CSP);

  test("scripts come from our own origin; WebAssembly may be compiled (hand tracking)", () => {
    expect(d.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  test("web fonts cannot load at all", () => {
    expect(d.get("font-src")).toEqual(["'none'"]);
  });

  test("the network is limited to our origin and the two GitHub hosts", () => {
    expect(d.get("connect-src")).toEqual([
      "'self'",
      "https://api.github.com",
      "https://raw.githubusercontent.com",
    ]);
  });

  test("everything else falls back to our own origin", () => {
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("worker-src")).toEqual(["'self'", "blob:"]);
  });

  test("no wildcard, plain http or CDN anywhere", () => {
    for (const sources of d.values()) {
      for (const s of sources) {
        expect(s).not.toContain("*");
        expect(s.startsWith("http:")).toBe(false);
        expect(s).not.toMatch(/jsdelivr|unpkg|cdnjs|googleapis|gstatic/);
      }
    }
  });
});

describe("cspDirectives", () => {
  test("splits a policy into directives and sources", () => {
    const d = cspDirectives("default-src 'self';  img-src data: blob: ;");
    expect([...d.keys()]).toEqual(["default-src", "img-src"]);
    expect(d.get("img-src")).toEqual(["data:", "blob:"]);
  });
});
