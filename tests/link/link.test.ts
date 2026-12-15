import { describe, expect, test } from "vitest";
import { bootPlan, decodeLink, encodeLink, type LinkState } from "../../src/link/link";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const gh: LinkState["src"] = { kind: "gh", owner: "octo", repo: "hello-world", sha: SHA };

describe("encodeLink / decodeLink", () => {
  test("round trip with every field", () => {
    const s: LinkState = {
      src: gh,
      lv: 1,
      focus: "src/a b&c=d",
      collapsed: ["node_modules", "x,y"],
    };
    const hash = encodeLink(s);
    expect(hash).toBe(
      `#src=gh:octo/hello-world@${SHA}&lv=1&focus=src%2Fa%20b%26c%3Dd&collapsed=node_modules,x%2Cy`,
    );
    expect(decodeLink(hash)).toEqual(s);
  });

  test("minimal link", () => {
    expect(encodeLink({ src: { kind: "local" }, lv: 1 })).toBe("#src=local&lv=1");
    expect(decodeLink("#src=local&lv=1")).toEqual({ src: { kind: "local" }, lv: 1 });
  });

  test("the root folder can be the focus", () => {
    const s: LinkState = { src: gh, lv: 1, focus: "" };
    expect(decodeLink(encodeLink(s))).toEqual(s);
  });

  test("an empty collapsed list is left out", () => {
    expect(encodeLink({ src: gh, lv: 1, collapsed: [] })).not.toContain("collapsed");
  });

  test("old dungeon links still open the same repo; their lab list becomes collapsed", () => {
    const old = `#src=gh:octo/hello-world@${SHA}&seed=ember-4&fog=1&gv=2&layout=down&rooms=50&lab=dist,out`;
    expect(decodeLink(old)).toEqual({ src: gh, collapsed: ["dist", "out"] });
  });

  test("errors are one plain sentence", () => {
    expect(decodeLink("#lv=1")).toEqual({ error: "The link has no source." });
    expect(decodeLink("#src=gh:octo/x@nothex")).toHaveProperty("error");
    expect(decodeLink("#src=gh:bad name/x@" + SHA)).toHaveProperty("error");
    expect(decodeLink("#src=local&lv=0")).toHaveProperty("error");
    expect(decodeLink("#src=local&focus=%E0%A4%A")).toHaveProperty("error");
    expect(decodeLink("#src=local&collapsed=a,,b")).toHaveProperty("error");
  });
});

describe("bootPlan", () => {
  test("empty hash: home", () => {
    expect(bootPlan("")).toEqual({ kind: "home" });
    expect(bootPlan("#")).toEqual({ kind: "home" });
  });
  test("GitHub, local and broken links", () => {
    expect(bootPlan(`#src=gh:octo/hello-world@${SHA}&lv=1`).kind).toBe("gh");
    expect(bootPlan("#src=local&lv=1").kind).toBe("local");
    expect(bootPlan("#nonsense").kind).toBe("error");
  });
});
