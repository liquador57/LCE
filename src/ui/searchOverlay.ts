// The search overlay: a text box plus a list of the best-matching paths (see search.ts for the
// ranking). Opened with "/", closed with Esc. All text goes in through textContent / text nodes,
// never innerHTML, because file names come from the repo being explored and are untrusted.

import { fuzzyRank, matchPositions } from "./search";

export type SearchIndex = { files: readonly string[]; dirs: readonly string[] };

export type SearchOverlay = {
  /** Removes the overlay (safe to call twice). Calls `onClose` once. */
  close(): void;
};

const DEBOUNCE_MS = 80;
const MAX_RESULTS = 20;

/** Appends `path` to `li`, wrapping runs of matched characters in <b>. */
function renderPath(
  li: HTMLElement,
  path: string,
  isDir: boolean,
  positions: readonly number[] | null,
): void {
  const hit = new Set(positions ?? []);
  let run = "";
  let runHit = false;
  const flush = (): void => {
    if (run === "") return;
    if (runHit) {
      const b = document.createElement("b");
      b.textContent = run;
      li.append(b);
    } else {
      li.append(document.createTextNode(run));
    }
    run = "";
  };
  for (let i = 0; i < path.length; i++) {
    const isHit = hit.has(i);
    if (isHit !== runHit) flush();
    runHit = isHit;
    run += path.charAt(i);
  }
  flush();
  if (isDir) li.append(document.createTextNode("/")); // folders are shown with a trailing slash
}

/**
 * Optional query preprocessing: returns the text to rank and, when the query names file types
 * ("type:ts"), which paths may be shown at all.
 */
export type SearchPrepare = (raw: string) => {
  query: string;
  keep: ((path: string, isDir: boolean) => boolean) | null;
};

export function openSearch(
  host: HTMLElement,
  index: SearchIndex,
  onPick: (path: string, isDir: boolean) => void,
  onClose: () => void,
  prepare?: SearchPrepare,
): SearchOverlay {
  const all = [...index.dirs, ...index.files];
  const dirs = new Set(index.dirs);
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const backdrop = document.createElement("div");
  backdrop.className = "search-backdrop";
  const box = document.createElement("div");
  box.className = "search-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Search files and folders");
  const input = document.createElement("input");
  input.type = "text";
  input.className = "search-input";
  input.placeholder = "Search files and folders…";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "search-results");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-label", "Search files and folders");
  const list = document.createElement("ul");
  list.className = "search-results";
  list.id = "search-results";
  list.setAttribute("role", "listbox");
  box.append(input, list);
  backdrop.append(box);
  host.append(backdrop);
  input.focus();

  let results: { path: string; score: number }[] = [];
  let selected = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const select = (i: number): void => {
    if (results.length === 0) return;
    selected = (i + results.length) % results.length;
    list.querySelectorAll("li").forEach((li, n) => {
      const on = n === selected;
      li.setAttribute("aria-selected", String(on));
      li.classList.toggle("selected", on);
      if (on) {
        input.setAttribute("aria-activedescendant", li.id);
        li.scrollIntoView({ block: "nearest" });
      }
    });
  };

  const note = (text: string): void => {
    const li = document.createElement("li");
    li.className = "search-note";
    li.textContent = text;
    list.replaceChildren(li);
    input.removeAttribute("aria-activedescendant");
  };

  const refresh = (): void => {
    const { query, keep } = prepare ? prepare(input.value) : { query: input.value, keep: null };
    const pool = keep ? all.filter((p) => keep(p, dirs.has(p))) : all;
    results = fuzzyRank(query, pool, MAX_RESULTS);
    selected = 0;
    if (query.trim() === "") return note(`Type to search ${pool.length} paths`);
    if (results.length === 0) return note("No matches");
    list.replaceChildren(
      ...results.map((r, n) => {
        const li = document.createElement("li");
        li.id = `search-opt-${n}`;
        li.setAttribute("role", "option");
        renderPath(li, r.path, dirs.has(r.path), matchPositions(query, r.path));
        // mousedown (not click) so the input keeps focus while the list is used.
        li.addEventListener("mousedown", (e) => {
          e.preventDefault();
          pick(n);
        });
        // A hand-cursor tap arrives as a click (no mousedown first).
        li.addEventListener("click", () => pick(n));
        return li;
      }),
    );
    select(0);
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    backdrop.remove();
    previousFocus?.focus();
    onClose();
  };

  const pick = (n: number): void => {
    const r = results[n];
    if (!r) return;
    const isDir = dirs.has(r.path);
    close();
    onPick(r.path, isDir);
  };

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, DEBOUNCE_MS);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      select(selected + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Results may lag the text by the debounce; settle them first so Enter picks what is shown.
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        refresh();
      }
      pick(selected);
    }
  });
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) close();
  });

  note(`Type to search ${all.length} paths`);
  return { close };
}
