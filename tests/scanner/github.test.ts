import { describe, expect, test } from "vitest";
import { GithubError, fetchRaw, loadGithubTree, parseGithubInput } from "../../src/scanner/github";
import repoJson from "../fixtures/github/repo.json";
import commitJson from "../fixtures/github/commit.json";
import treeJson from "../fixtures/github/tree.json";
import treeTruncatedJson from "../fixtures/github/tree-truncated.json";

const SHA = commitJson.sha;

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

/** Fake fetch: records every URL (and Accept header) and answers from a url -> reply table. */
function fakeFetch(table: Record<string, Reply>) {
  const calls: { url: string; accept: string | null }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, accept: new Headers(init?.headers).get("accept") });
    const r = table[url];
    if (!r) return new Response("not found", { status: 404 });
    const body = typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {});
    return new Response(body, { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fn, calls };
}

const API = "https://api.github.com/repos/o/r";
const TREE_URL = `${API}/git/trees/${SHA}?recursive=1`;
const happy = (extra: Record<string, Reply> = {}): Record<string, Reply> => ({
  [API]: { body: repoJson },
  [`${API}/commits/main`]: { body: SHA },
  [TREE_URL]: { body: treeJson },
  ...extra,
});

describe("parseGithubInput", () => {
  const cases: [string, unknown][] = [
    ["o/r", { owner: "o", repo: "r" }],
    ["o/r@main", { owner: "o", repo: "r", ref: "main" }],
    ["o/r@feature/x", { owner: "o", repo: "r", ref: "feature/x" }],
    ["https://github.com/o/r", { owner: "o", repo: "r" }],
    ["https://github.com/o/r/", { owner: "o", repo: "r" }],
    ["http://github.com/o/r", { owner: "o", repo: "r" }],
    ["https://www.github.com/o/r.git", { owner: "o", repo: "r" }],
    ["github.com/o/r", { owner: "o", repo: "r" }],
    ["github.com/o/r/tree/feature/x", { owner: "o", repo: "r", ref: "feature/x" }],
    ["https://github.com/o/r/tree/v1.2/src/lib", { owner: "o", repo: "r", ref: "v1.2/src/lib" }],
  ];
  test.each(cases)("parses %s", (input, expected) => {
    expect(parseGithubInput(input)).toEqual(expected);
  });

  test.each(["", "not a url", "https://gitlab.com/o/r", "https://github.com/o", "o/r/extra"])(
    "rejects %j",
    (input) => {
      expect(parseGithubInput(input)).toHaveProperty("error");
    },
  );
});

describe("loadGithubTree", () => {
  test("uses default branch when no ref; makes exactly 3 requests", async () => {
    const { fn, calls } = fakeFetch(happy());
    const tree = await loadGithubTree({ owner: "o", repo: "r" }, fn);
    expect(calls.map((c) => c.url)).toEqual([API, `${API}/commits/main`, TREE_URL]);
    expect(calls[0]?.accept).toBe("application/vnd.github+json");
    expect(calls[1]?.accept).toBe("application/vnd.github.sha");
    expect(tree.source).toEqual({ kind: "github", owner: "o", repo: "r", sha: SHA, ref: "main" });
  });

  test("with ref makes exactly 2 requests; tree URL contains resolved sha", async () => {
    const { fn, calls } = fakeFetch(happy({ [`${API}/commits/dev`]: { body: `${SHA}\n` } }));
    const tree = await loadGithubTree({ owner: "o", repo: "r", ref: "dev" }, fn);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toContain(SHA);
    expect(tree.source).toMatchObject({ sha: SHA, ref: "dev" });
  });

  test('ref with slashes falls back: "feature/x/src" 404 then "feature/x" 200', async () => {
    const { fn, calls } = fakeFetch(happy({ [`${API}/commits/feature/x`]: { body: SHA } }));
    const tree = await loadGithubTree({ owner: "o", repo: "r", ref: "feature/x/src" }, fn);
    expect(calls.map((c) => c.url).slice(0, 2)).toEqual([
      `${API}/commits/feature/x/src`,
      `${API}/commits/feature/x`,
    ]);
    expect(tree.source).toMatchObject({ ref: "feature/x" });
  });

  test("fallback ends in not_found when no prefix resolves", async () => {
    const { fn, calls } = fakeFetch({});
    await expect(loadGithubTree({ owner: "o", repo: "r", ref: "a/b/c" }, fn)).rejects.toMatchObject(
      { code: "not_found" },
    );
    expect(calls).toHaveLength(3); // a/b/c, a/b, a
  });

  test("maps blob/tree/commit, ignores other types, passes truncated", async () => {
    const { fn } = fakeFetch(happy());
    const tree = await loadGithubTree({ owner: "o", repo: "r" }, fn);
    const by = Object.fromEntries(tree.nodes.map((n) => [n.path, n]));
    expect(by["README.md"]).toMatchObject({ type: "file", size: 1200 });
    expect(by["src"]).toMatchObject({ type: "dir", size: 0 });
    expect(by["vendor/dep"]).toMatchObject({ type: "link" });
    expect(by["bin/run"]).toBeUndefined();
    expect(tree.truncated).toBe(false);

    const t = fakeFetch(happy({ [TREE_URL]: { body: treeTruncatedJson } }));
    expect((await loadGithubTree({ owner: "o", repo: "r" }, t.fn)).truncated).toBe(true);
  });

  test("403 with x-ratelimit-remaining 0 is rate_limited with resetAt", async () => {
    const { fn } = fakeFetch({
      [API]: {
        status: 403,
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" },
      },
    });
    const err = await loadGithubTree({ owner: "o", repo: "r" }, fn).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubError);
    expect(err).toMatchObject({ code: "rate_limited", resetAt: 1700000000 * 1000 });
  });

  test("other 403 and 404 are not_found", async () => {
    const a = fakeFetch({ [API]: { status: 403 } });
    await expect(loadGithubTree({ owner: "o", repo: "r" }, a.fn)).rejects.toMatchObject({
      code: "not_found",
      message: "Repository not found or private",
    });
    const b = fakeFetch({ [API]: { status: 404 } });
    await expect(loadGithubTree({ owner: "o", repo: "r" }, b.fn)).rejects.toMatchObject({
      code: "not_found",
      message: "Repository not found or private",
    });
  });

  test("a missing ref is reported as a ref problem (the UI words it differently)", async () => {
    // The repo exists (default-branch lookup would be fine) but the branch does not.
    const { fn } = fakeFetch({ [API]: { body: repoJson } });
    await expect(loadGithubTree({ owner: "o", repo: "r", ref: "nope" }, fn)).rejects.toMatchObject({
      code: "not_found",
      message: "Repository or ref not found",
    });
  });

  test("fetch throwing is network", async () => {
    const fn = (async () => {
      throw new TypeError("offline");
    }) as typeof fetch;
    await expect(loadGithubTree({ owner: "o", repo: "r" }, fn)).rejects.toMatchObject({
      code: "network",
    });
  });

  test("bad JSON, wrong shape, and bad sha are bad_response", async () => {
    const a = fakeFetch({ [API]: { body: "<html>" } });
    await expect(loadGithubTree({ owner: "o", repo: "r" }, a.fn)).rejects.toMatchObject({
      code: "bad_response",
    });
    const b = fakeFetch({ [API]: { body: { nope: 1 } } });
    await expect(loadGithubTree({ owner: "o", repo: "r" }, b.fn)).rejects.toMatchObject({
      code: "bad_response",
    });
    const c = fakeFetch(happy({ [`${API}/commits/main`]: { body: "not-a-sha" } }));
    await expect(loadGithubTree({ owner: "o", repo: "r" }, c.fn)).rejects.toMatchObject({
      code: "bad_response",
    });
  });
});

describe("fetchRaw", () => {
  const src = { kind: "github", owner: "o", repo: "r", sha: SHA } as const;

  test('encodes "weird #&% name.ts"', async () => {
    const { fn, calls } = fakeFetch({});
    await fetchRaw(src, "dir/weird #&% name.ts", fn).catch(() => undefined);
    expect(calls[0]?.url).toBe(
      `https://raw.githubusercontent.com/o/r/${SHA}/dir/weird%20%23%26%25%20name.ts`,
    );
  });

  test("returns text; non-2xx throws GithubError", async () => {
    const ok = fakeFetch({
      [`https://raw.githubusercontent.com/o/r/${SHA}/a.ts`]: { body: "export {};" },
    });
    expect(await fetchRaw(src, "a.ts", ok.fn)).toBe("export {};");
    await expect(fetchRaw(src, "missing.ts", ok.fn)).rejects.toMatchObject({ code: "not_found" });
  });
});
