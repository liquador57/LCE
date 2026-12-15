import { describe, expect, test } from "vitest";
import { buildLayout } from "../../src/layout/build";
import { LAYOUT_VERSION } from "../../src/layout/grid";
import { normalize } from "../../src/scanner/normalize";
import type { FileTree } from "../../src/core/types";
import {
  SNAPSHOT_CSP,
  buildSnapshotData,
  buildSnapshotHtml,
  parseSnapshotData,
  snapshotFilename,
  type Snapshot,
} from "../../src/ui/snapshot";
import { fixtureEntries } from "../helpers/fixture";

const local: FileTree["source"] = { kind: "local", name: "sample" };
const tree = normalize(fixtureEntries(), local);
const scan = { "README.md": { lines: 3, todos: [{ line: 2, tag: "TODO" as const }] } };
const base = { tree, scan };

const parsed = (json: string): Snapshot => {
  const r = parseSnapshotData(json);
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("snapshot data", () => {
  test("round-trips tree, collapsed list, focus and scan", () => {
    const json = buildSnapshotData({
      ...base,
      collapsedNames: ["dist"],
      focus: "src/app",
      texts: null,
    });
    const s = parsed(json);
    expect(s.tree).toEqual(tree);
    expect(s.collapsedNames).toEqual(["dist"]);
    expect(s.focus).toBe("src/app");
    expect(s.scan).toEqual(scan);
    expect(s.rootName).toBe("sample");
    expect(s.layoutVersion).toBe(LAYOUT_VERSION);
  });

  test("opens a version-1 file from the dungeon version, ignoring its seed and fog", () => {
    const v1 = JSON.stringify({
      format: "lce-snapshot",
      version: 1,
      generatorVersion: 2,
      rootName: "sample",
      source: { kind: "local" },
      nodes: tree.nodes,
      truncated: false,
      seed: "ember-7",
      options: { maxRooms: 20, labyrinthNames: ["dist"] },
      fog: true,
      scan,
    });
    const s = parsed(v1);
    expect(s.tree).toEqual(tree);
    expect(s.collapsedNames).toEqual(["dist"]);
    expect(s.layoutVersion).toBe(0);
    expect(s).not.toHaveProperty("seed");
  });

  test("a GitHub source keeps owner, repo and sha", () => {
    const gh = {
      ...tree,
      source: { kind: "github" as const, owner: "o", repo: "r", sha: "a".repeat(40) },
    };
    const s = parsed(buildSnapshotData({ ...base, tree: gh, texts: null }));
    expect(s.tree.source).toEqual(gh.source);
    expect(s.rootName).toBe("r");
  });

  test("lays out the same picture after the round trip", () => {
    const s = parsed(buildSnapshotData({ ...base, texts: null }));
    expect(JSON.stringify(buildLayout(s.tree, s.rootName))).toBe(
      JSON.stringify(buildLayout(tree, "sample")),
    );
  });

  test("has no texts key unless the user opted in", () => {
    const json = buildSnapshotData({ ...base, texts: null });
    expect(JSON.parse(json)).not.toHaveProperty("texts");
    expect(parsed(json).texts).toBeNull();
    const withText = parsed(
      buildSnapshotData({ ...base, texts: { "README.md": "# hi\nTODO x\n" } }),
    );
    expect(withText.texts).toEqual({ "README.md": "# hi\nTODO x\n" });
  });

  test("is safe inside a <script> element", () => {
    const json = buildSnapshotData({
      ...base,
      texts: { "a.html": "</script><!-- x \u2028 \u2029 </SCRIPT>" },
    });
    expect(json).not.toContain("<");
    expect(json).not.toContain("\u2028");
    expect(json).not.toContain("\u2029");
    expect(parsed(json).texts?.["a.html"]).toBe("</script><!-- x \u2028 \u2029 </SCRIPT>");
  });

  test.each([
    ["not json", "{nope"],
    ["wrong format", JSON.stringify({ format: "other", version: 1 })],
    [
      "wrong version",
      JSON.stringify({ ...JSON.parse(buildSnapshotData({ ...base, texts: null })), version: 3 }),
    ],
    ["null", "null"],
    [
      "bad node",
      JSON.stringify({
        ...JSON.parse(buildSnapshotData({ ...base, texts: null })),
        nodes: [{ path: 1 }],
      }),
    ],
    [
      "bad source",
      JSON.stringify({
        ...JSON.parse(buildSnapshotData({ ...base, texts: null })),
        source: { kind: "ftp" },
      }),
    ],
    [
      "bad scan",
      JSON.stringify({
        ...JSON.parse(buildSnapshotData({ ...base, texts: null })),
        scan: { "a.ts": { lines: "x" } },
      }),
    ],
    [
      "bad texts",
      JSON.stringify({
        ...JSON.parse(buildSnapshotData({ ...base, texts: null })),
        texts: { "a.ts": 5 },
      }),
    ],
    [
      "bad collapsed list",
      JSON.stringify({
        ...JSON.parse(buildSnapshotData({ ...base, texts: null })),
        collapsedNames: [1],
      }),
    ],
  ])("rejects %s", (_name, json) => {
    expect("error" in parseSnapshotData(json)).toBe(true);
  });
});

describe("snapshotFilename", () => {
  test("replaces unsafe characters with -", () => {
    expect(snapshotFilename("my repo", "ember-7")).toBe("lce-my-repo-ember-7.html");
    expect(snapshotFilename('a/b\\c:d*e?f"g<h>i|j', "s")).toBe("lce-a-b-c-d-e-f-g-h-i-j-s.html");
    expect(snapshotFilename("x", "seed & co")).toBe("lce-x-seed-&-co.html");
  });
});

describe("buildSnapshotHtml", () => {
  const BS = String.fromCharCode(92); // a single backslash
  const index = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;">
<meta charset="UTF-8" />
<script type="module" crossorigin src="./assets/index-1.js"></script>
<link rel="modulepreload" href="./assets/x.js">
<link rel="stylesheet" crossorigin href="./assets/index-1.css">
</head><body><main id="app"></main></body></html>`;
  const assets: Record<string, string> = {
    "./assets/index-1.js": 'const a = "$& </script> <!-- </body> <head> ";',
    "./assets/index-1.css": "body{color:red}",
  };
  const read = (href: string): Promise<string> => Promise.resolve(assets[href] ?? "");

  test("inlines script and style, swaps the CSP and embeds the data", async () => {
    const data = buildSnapshotData({ ...base, texts: null });
    const html = await buildSnapshotHtml(index, read, data);
    expect(html).not.toContain("src=");
    expect(html).not.toContain("<link");
    expect(html).toContain("<style>body{color:red}</style>");
    expect(html).toContain(`content="${SNAPSHOT_CSP}"`);
    expect(html).not.toContain("default-src &#39;self&#39;");
    expect(html).toContain(
      `<script type="module">const a = "$& <${BS}/script> <${BS}!-- </body> <head> ";</script>`,
    );
    expect(html).toContain(`<script type="application/json" id="lce-snapshot">${data}</script>`);
    // exactly three script blocks' worth of "</script>": module, json (and none stray from the JS)
    expect(html.match(/<\/script>/g)?.length).toBe(2);
  });

  test("the snapshot CSP forbids network access", () => {
    expect(SNAPSHOT_CSP).toBe(
      "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; connect-src 'none'",
    );
  });
});
