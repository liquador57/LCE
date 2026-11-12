import type { FileTree, RawEntry, SourceRef } from "../core/types";
import { normalize } from "./normalize";

// Loads a public repo's file tree straight from the browser. No tokens: only
// unauthenticated calls to api.github.com and raw.githubusercontent.com.

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const NAME = /^[A-Za-z0-9._-]+$/;

export type GithubErrorCode = "not_found" | "rate_limited" | "network" | "bad_response";

/** A failure with a machine-readable code the UI can switch on. */
export class GithubError extends Error {
  readonly code: GithubErrorCode;
  /** For rate_limited: when the limit resets, in ms since epoch (if GitHub told us). */
  readonly resetAt?: number;

  constructor(code: GithubErrorCode, message: string, resetAt?: number) {
    super(message);
    this.name = "GithubError";
    this.code = code;
    if (resetAt !== undefined) this.resetAt = resetAt;
  }
}

type Parsed = { owner: string; repo: string; ref?: string };

/**
 * Accepts "o/r", "o/r@ref", and github.com URLs (scheme and "www." optional,
 * ".git" suffix and trailing slashes fine, "/tree/<ref>" gives the ref).
 */
export function parseGithubInput(input: string): Parsed | { error: string } {
  const bad = { error: "Enter a GitHub repo like owner/repo or https://github.com/owner/repo" };
  let s = input
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "");
  if (s === "") return bad;

  let owner: string;
  let repo: string;
  let ref: string | undefined;

  if (/^github\.com\//i.test(s)) {
    // URL form: github.com/owner/repo[/tree/<ref...>]
    const seg = s
      .slice("github.com/".length)
      .split("/")
      .filter((p) => p !== "");
    owner = seg[0] ?? "";
    repo = seg[1] ?? "";
    if (seg[2] === "tree" && seg.length > 3) {
      ref = seg.slice(3).join("/");
      try {
        ref = decodeURIComponent(ref);
      } catch {
        // keep the raw text if it is not valid percent-encoding
      }
    }
  } else {
    // Shorthand form: owner/repo[@ref] (the ref may itself contain slashes)
    const at = s.indexOf("@");
    if (at >= 0) {
      ref = s.slice(at + 1);
      s = s.slice(0, at);
    }
    const seg = s.split("/").filter((p) => p !== "");
    if (seg.length !== 2) return bad;
    owner = seg[0] ?? "";
    repo = seg[1] ?? "";
  }

  if (repo.toLowerCase().endsWith(".git")) repo = repo.slice(0, -4);
  if (!NAME.test(owner) || !NAME.test(repo)) return bad;
  if (ref === "") return bad;
  return ref === undefined ? { owner, repo } : { owner, repo, ref };
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * Turns a failed response into the right GithubError. `askedForRef` is true while resolving a ref
 * (branch, tag or commit): a 404 there may mean the ref is wrong rather than the repository, and the
 * message says so; the UI words its sentence from it.
 */
function errorFor(res: Response, askedForRef = false): GithubError {
  const limited =
    (res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0";
  if (limited) {
    const reset = res.headers.get("x-ratelimit-reset");
    const resetAt = reset !== null && reset !== "" ? Number(reset) * 1000 : undefined;
    return new GithubError(
      "rate_limited",
      "GitHub rate limit reached",
      resetAt !== undefined && Number.isFinite(resetAt) ? resetAt : undefined,
    );
  }
  // 403 without a spent rate limit is how GitHub answers for private repos.
  if (res.status === 403) return new GithubError("not_found", "Repository not found or private");
  if (res.status === 404 || res.status === 422) {
    return new GithubError(
      "not_found",
      askedForRef ? "Repository or ref not found" : "Repository not found or private",
    );
  }
  return new GithubError("bad_response", `Unexpected response from GitHub (${res.status})`);
}

async function request(url: string, accept: string, fetchFn: typeof fetch): Promise<Response> {
  try {
    return await fetchFn(url, { headers: { Accept: accept } });
  } catch {
    throw new GithubError("network", "Could not reach GitHub");
  }
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new GithubError("bad_response", "GitHub returned something that is not JSON");
  }
}

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    throw new GithubError("network", "Connection to GitHub was interrupted");
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Encodes each segment separately so "/" stays a separator. */
const encodePath = (p: string): string => p.split("/").map(encodeURIComponent).join("/");

/**
 * Loads the full tree for a repo, pinned to a commit SHA so later raw-file
 * fetches match the tree. With no ref, uses the repo's default branch.
 */
export async function loadGithubTree(
  input: Parsed,
  fetchFn: typeof fetch = defaultFetch,
): Promise<FileTree> {
  const { owner, repo } = input;
  const base = `${API}/repos/${owner}/${repo}`;
  const json = "application/vnd.github+json";

  let ref = input.ref;
  if (ref === undefined) {
    const res = await request(base, json, fetchFn);
    if (!res.ok) throw errorFor(res);
    const body = await readJson(res);
    if (
      !isObject(body) ||
      typeof body["default_branch"] !== "string" ||
      body["default_branch"] === ""
    ) {
      throw new GithubError("bad_response", "Repository info is missing default_branch");
    }
    ref = body["default_branch"];
  }

  // Resolve ref -> commit SHA. "tree/<branch>/<subpath>" links make the ref
  // ambiguous, so on 404/422 drop the last segment and try again.
  let sha: string;
  for (;;) {
    const res = await request(
      `${base}/commits/${encodePath(ref)}`,
      "application/vnd.github.sha",
      fetchFn,
    );
    if (res.ok) {
      sha = (await readText(res)).trim();
      break;
    }
    const slash = ref.lastIndexOf("/");
    if ((res.status === 404 || res.status === 422) && slash > 0) {
      ref = ref.slice(0, slash);
      continue;
    }
    throw errorFor(res, true);
  }
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new GithubError("bad_response", "GitHub returned an invalid commit SHA");
  }

  const res = await request(`${base}/git/trees/${sha}?recursive=1`, json, fetchFn);
  if (!res.ok) throw errorFor(res);
  const body = await readJson(res);
  if (!isObject(body) || !Array.isArray(body["tree"])) {
    throw new GithubError("bad_response", "Tree response has no tree list");
  }

  const entries: RawEntry[] = [];
  for (const item of body["tree"] as unknown[]) {
    if (!isObject(item) || typeof item["path"] !== "string") {
      throw new GithubError("bad_response", "Tree entry is malformed");
    }
    // blob = file, tree = folder, commit = submodule (shown as a link).
    const kind =
      item["type"] === "blob"
        ? "file"
        : item["type"] === "tree"
          ? "dir"
          : item["type"] === "commit"
            ? "link"
            : null;
    if (kind === null) continue;
    const size = typeof item["size"] === "number" ? item["size"] : 0;
    entries.push({ path: item["path"], kind, size });
  }

  const source: SourceRef = { kind: "github", owner, repo, sha, ref };
  return normalize(entries, source, body["truncated"] === true);
}

/** Fetches one file's text at the pinned commit. */
export async function fetchRaw(
  src: Extract<SourceRef, { kind: "github" }>,
  path: string,
  fetchFn: typeof fetch = defaultFetch,
): Promise<string> {
  const url = `${RAW}/${src.owner}/${src.repo}/${src.sha}/${encodePath(path)}`;
  const res = await request(url, "text/plain", fetchFn);
  if (!res.ok) throw errorFor(res);
  return readText(res);
}
