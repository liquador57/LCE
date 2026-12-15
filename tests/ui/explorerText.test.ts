import { describe, expect, test } from "vitest";
import { buildLayout } from "../../src/layout/build";
import { indexCards } from "../../src/layout/hit";
import { normalize } from "../../src/scanner/normalize";
import {
  CATEGORY_TAG,
  GROUP_ABOVE,
  breadcrumb,
  countsLine,
  fileNote,
  fileRows,
  folderRows,
  groupChips,
  legendRows,
  parseTypeQuery,
} from "../../src/ui/explorerText";
import type { FolderFile } from "../../src/worker/protocol";
import { fixtureEntries } from "../helpers/fixture";

const layout = buildLayout(normalize(fixtureEntries(), { kind: "local", name: "s" }), "sample");
const ix = indexCards(layout.cards);
const card = (id: string) => ix.byId.get(id)!;
const BANNED =
  /\b(dungeon|room|corridor|door|player|walk|fog|labyrinth|boss|trap|monster|chest|cobweb|lectern|chamber|seed|reroll)s?\b/i;

describe("folder text", () => {
  test("counts line", () => {
    expect(countsLine(card("docs"))).toMatch(/^4 files · 4 in subtree · \d/);
    expect(countsLine(card("node_modules"))).toMatch(/^collapsed · 1 file · /);
  });

  test("details rows", () => {
    const rows = Object.fromEntries(folderRows(card("assets")));
    expect(rows["Files here"]).toBe("3");
    expect(rows.Types).toBe("CSS 1 · DATA 1 · IMG 1");
    expect(Object.fromEntries(folderRows(card(""))).Path).toBe("(repository root)");
    expect(Object.fromEntries(folderRows(card("node_modules"))).Contents).toMatch(/not listed/);
  });

  test("no game words anywhere", () => {
    for (const c of layout.cards) {
      expect(countsLine(c)).not.toMatch(BANNED);
      for (const [k, v] of folderRows(c)) expect(`${k} ${v}`).not.toMatch(BANNED);
    }
  });
});

const ff = (path: string, category: FolderFile["category"], tag: string): FolderFile => ({
  path,
  type: "file",
  size: 2048,
  ext: tag.toLowerCase(),
  category,
  tag,
});

describe("file text", () => {
  test("rows grow when the details arrive", () => {
    const f = ff("src/a.ts", "ts", "TS");
    expect(fileRows(f, null).map((r) => r[0])).toEqual(["Path", "Type", "Size"]);
    const rows = Object.fromEntries(
      fileRows(f, {
        text: "x\ny\n",
        scan: { lines: 2, todos: [{ line: 1, tag: "TODO" }] },
        symbols: [{ kind: "function", name: "a", line: 1 }],
      }),
    );
    expect(rows).toMatchObject({
      Type: "TypeScript (TS)",
      Lines: "2",
      "TODO notes": "1",
      Outline: "1 entry",
    });
  });

  test("notes for binary, missing and empty files", () => {
    const base = { text: "", scan: { lines: 0, todos: [] }, symbols: [] };
    expect(fileNote({ ...base, binary: true })).toMatch(/Binary/);
    expect(fileNote({ ...base, unavailable: true })).toMatch(/not included/);
    expect(fileNote(base)).toMatch(/empty/);
    expect(fileNote({ ...base, text: "x" })).toBeNull();
  });
});

describe("groupChips", () => {
  test("small folders are one group; big ones are grouped by category in order", () => {
    const few = [ff("a.md", "docs", "MD"), ff("b.ts", "ts", "TS")];
    expect(groupChips(few)).toEqual([{ category: null, files: few }]);
    const many = Array.from({ length: GROUP_ABOVE + 1 }, (_, i) =>
      i % 2 ? ff(`f${i}.md`, "docs", "MD") : ff(`f${i}.ts`, "ts", "TS"),
    );
    expect(groupChips(many).map((g) => g.category)).toEqual(["ts", "docs"]);
  });
});

describe("legend", () => {
  test("one row per category in use; counts add up to the listed files", () => {
    const rows = legendRows(layout);
    expect(rows.map((r) => r.tag)).toEqual(rows.map((r) => CATEGORY_TAG[r.category]));
    const total = rows.reduce((s, r) => s + r.count, 0);
    const listed = layout.cards.reduce((s, c) => s + c.stats.directFiles, 0);
    expect(total).toBe(listed);
  });
});

describe("parseTypeQuery", () => {
  test("type: filters come out, the rest stays", () => {
    expect(parseTypeQuery("type:ts foo")).toEqual({ categories: ["ts"], rest: "foo" });
    expect(parseTypeQuery("type:ts,tests bar baz")).toEqual({
      categories: ["ts", "test"],
      rest: "bar baz",
    });
    expect(parseTypeQuery("TYPE:CSS")).toEqual({ categories: ["style"], rest: "" });
  });
  test("unknown types are kept as text", () => {
    expect(parseTypeQuery("type:cobol x")).toEqual({ categories: [], rest: "type:cobol x" });
  });
});

describe("breadcrumb", () => {
  test("ancestors, root first, the root named after the repo", () => {
    expect(breadcrumb(ix, "src/app/ui", "sample").map((b) => b.label)).toEqual([
      "sample",
      "src",
      "app",
      "ui",
    ]);
    expect(breadcrumb(ix, null, "sample")).toEqual([{ id: "", label: "sample" }]);
  });
});
