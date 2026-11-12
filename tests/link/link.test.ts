import { describe, expect, test } from "vitest";
import {
  bootPlan,
  decodeLink,
  defaultSeed,
  encodeLink,
  isWellFormedSeed,
  type LinkState,
} from "../../src/link/link";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const gh = (over: Partial<LinkState> = {}): LinkState => ({
  src: { kind: "gh", owner: "octo", repo: "my.repo-1", sha: SHA },
  seed: "ember-42",
  fog: true,
  gv: 1,
  ...over,
});

describe("encodeLink", () => {
  test("exact format and key order for a known state", () => {
    expect(encodeLink(gh())).toBe(`#src=gh:octo/my.repo-1@${SHA}&seed=ember-42&fog=1&gv=1`);
  });

  test("optional keys come last, in the order rooms, lab", () => {
    expect(encodeLink(gh({ fog: false, rooms: 50, lab: ["dist", "a,b"] }))).toBe(
      `#src=gh:octo/my.repo-1@${SHA}&seed=ember-42&fog=0&gv=1&rooms=50&lab=dist,a%2Cb`,
    );
  });

  test("local source", () => {
    expect(encodeLink({ src: { kind: "local" }, seed: "moss-3", fog: false, gv: 1 })).toBe(
      "#src=local&seed=moss-3&fog=0&gv=1",
    );
  });

  test("isWellFormedSeed rejects lone surrogates only", () => {
    expect(isWellFormedSeed("ember-42")).toBe(true);
    expect(isWellFormedSeed("caf\u00e9 \u{1F409}")).toBe(true); // a proper surrogate pair is fine
    expect(isWellFormedSeed("a\uD800b")).toBe(false); // lone high half
    expect(isWellFormedSeed("a\uDC00")).toBe(false); // lone low half
    expect(isWellFormedSeed("\uDC00\uD800")).toBe(false); // wrong order
    expect(() => encodeURIComponent("a\uD800b")).toThrow(); // why it matters
  });

  test("seed is percent-encoded", () => {
    expect(encodeLink(gh({ seed: "a b&c" }))).toContain("&seed=a%20b%26c&");
  });
});

describe("decodeLink round trips", () => {
  test("github", () => {
    const s = gh({ rooms: 120, lab: ["node_modules", "my,dir", "é #"] });
    expect(decodeLink(encodeLink(s))).toEqual(s);
  });

  test("local", () => {
    const s: LinkState = { src: { kind: "local" }, seed: "x", fog: true, gv: 3 };
    expect(decodeLink(encodeLink(s))).toEqual(s);
  });

  test.each(["a#b", "a&b", "a%b", "é", "#&% é", "k=v", "100%", " "])("seed %j", (seed) => {
    expect(decodeLink(encodeLink(gh({ seed })))).toEqual(gh({ seed }));
  });

  test("lab names with commas stay separate names", () => {
    const decoded = decodeLink(encodeLink(gh({ lab: ["a,b", "c"] })));
    expect(decoded).toMatchObject({ lab: ["a,b", "c"] });
  });

  test("the leading # is optional", () => {
    expect(decodeLink(encodeLink(gh()).slice(1))).toEqual(gh());
  });
});

describe("decodeLink leniency and errors", () => {
  const ok = `src=local&seed=s&fog=0&gv=1`;

  test("unknown keys are ignored", () => {
    expect(decodeLink(`#${ok}&utm=1&x`)).toEqual({
      src: { kind: "local" },
      seed: "s",
      fog: false,
      gv: 1,
    });
  });

  test("a missing seed is an error", () => {
    expect(decodeLink("#src=local&fog=0&gv=1")).toHaveProperty("error");
    expect(decodeLink("#src=local&seed=&fog=0&gv=1")).toHaveProperty("error");
  });

  test("a seed over 200 characters is an error; exactly 200 is fine", () => {
    expect(decodeLink(`#src=local&seed=${"a".repeat(201)}&fog=0&gv=1`)).toHaveProperty("error");
    expect(decodeLink(`#src=local&seed=${"a".repeat(200)}&fog=0&gv=1`)).not.toHaveProperty("error");
  });

  test("missing src, fog or gv are errors", () => {
    expect(decodeLink("#seed=s&fog=0&gv=1")).toHaveProperty("error");
    expect(decodeLink("#src=local&seed=s&gv=1")).toHaveProperty("error");
    expect(decodeLink("#src=local&seed=s&fog=0")).toHaveProperty("error");
  });

  test("sha must be 40 lowercase hex characters", () => {
    for (const sha of ["abc", SHA.slice(1), SHA + "0", SHA.toUpperCase(), "g".repeat(40)]) {
      expect(decodeLink(`#src=gh:o/r@${sha}&seed=s&fog=0&gv=1`)).toHaveProperty("error");
    }
  });

  test("bad src forms are errors", () => {
    for (const src of [
      "gh:o/r",
      "gh:o@" + SHA,
      "gh:o/r/x@" + SHA,
      "gh:o r/x@" + SHA,
      "gl:o/r@" + SHA,
      "local2",
      "",
    ]) {
      expect(decodeLink(`#src=${src}&seed=s&fog=0&gv=1`)).toHaveProperty("error");
    }
  });

  test("fog is 0 or 1 only", () => {
    for (const fog of ["2", "true", "", "01"])
      expect(decodeLink(`#src=local&seed=s&fog=${fog}&gv=1`)).toHaveProperty("error");
  });

  test("gv must be a positive integer", () => {
    for (const gv of ["0", "-1", "1.5", "x", ""])
      expect(decodeLink(`#src=local&seed=s&fog=0&gv=${gv}`)).toHaveProperty("error");
  });

  test("rooms must be an integer from 1 to 2000", () => {
    expect(decodeLink(`#${ok}&rooms=2000`)).toMatchObject({ rooms: 2000 });
    expect(decodeLink(`#${ok}&rooms=1`)).toMatchObject({ rooms: 1 });
    for (const r of ["0", "2001", "-3", "2.5", "x", ""])
      expect(decodeLink(`#${ok}&rooms=${r}`)).toHaveProperty("error");
  });

  test("lab names must be non-empty", () => {
    expect(decodeLink(`#${ok}&lab=a,,b`)).toHaveProperty("error");
    expect(decodeLink(`#${ok}&lab=`)).toHaveProperty("error");
  });

  test("broken percent-encoding is an error, not a throw", () => {
    expect(decodeLink("#src=local&seed=%E0%A4%A&fog=0&gv=1")).toHaveProperty("error");
    expect(decodeLink(`#${ok}&lab=%zz`)).toHaveProperty("error");
  });

  test("errors are short human sentences", () => {
    const r = decodeLink("#nonsense");
    expect(r).toHaveProperty("error");
    expect((r as { error: string }).error.length).toBeGreaterThan(5);
  });
});

describe("defaultSeed", () => {
  test("is word-number and wraps through the 64-word list", () => {
    const first = defaultSeed(0);
    expect(first).toMatch(/^[a-z]+-0$/);
    expect(defaultSeed(64)).toBe(first.replace(/-0$/, "-1"));
    expect(defaultSeed(64 * 100)).toBe(first); // the number wraps at 100
  });

  test("64 distinct words", () => {
    const words = new Set(Array.from({ length: 64 }, (_, i) => defaultSeed(i).split("-")[0]));
    expect(words.size).toBe(64);
  });

  test("a default seed survives a link round trip", () => {
    const seed = defaultSeed(1_700_000_000_000);
    expect(decodeLink(encodeLink(gh({ seed })))).toMatchObject({ seed });
  });
});

describe("bootPlan", () => {
  test("no hash -> home", () => {
    expect(bootPlan("")).toEqual({ kind: "home" });
    expect(bootPlan("#")).toEqual({ kind: "home" });
  });

  test("a github link -> gh plan carrying the state", () => {
    const s = gh({ rooms: 10 });
    expect(bootPlan(encodeLink(s))).toEqual({ kind: "gh", state: s });
  });

  test("a local link -> local plan", () => {
    const s: LinkState = { src: { kind: "local" }, seed: "t", fog: false, gv: 1 };
    expect(bootPlan(encodeLink(s))).toEqual({ kind: "local", state: s });
  });

  test("a bad hash -> error plan with the message", () => {
    const plan = bootPlan("#src=local&fog=0&gv=1");
    expect(plan.kind).toBe("error");
    expect((plan as { message: string }).message).toMatch(/seed/);
  });
});

describe("layout parameter (spec-layouts section 8)", () => {
  test("down is written right after gv and before rooms", () => {
    expect(encodeLink(gh({ layout: "down", rooms: 50 }))).toBe(
      `#src=gh:octo/my.repo-1@${SHA}&seed=ember-42&fog=1&gv=1&layout=down&rooms=50`,
    );
  });

  test("procedural (absent) writes no layout key", () => {
    expect(encodeLink(gh())).not.toContain("layout");
  });

  test.each([["down"], ["right"], [undefined]] as const)("round-trips layout %s", (layout) => {
    const s = layout === undefined ? gh() : gh({ layout });
    expect(decodeLink(encodeLink(s))).toEqual(s);
  });

  test.each([["diagonal"], ["procedural"], [""]])("rejects layout=%s", (bad) => {
    expect(decodeLink(`#src=local&seed=a&fog=0&gv=2&layout=${bad}`)).toEqual({
      error: "The link's layout must be down or right.",
    });
  });
});
