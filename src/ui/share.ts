// The link tools in the top bar: the seed box, the Reroll button and the Share button (spec section 8),
// plus the small dismissible notice shown for links made with another generator version.
// Pure DOM; the decisions (what the URL is, what a new seed does) are made by main.ts and passed in.

import { defaultSeed, isWellFormedSeed } from "../link/link";

/** Shown when a link's `gv` differs from this build's generator version (spec section 5.1). */
export const OLD_GENERATOR_NOTICE =
  "This link was made with an older generator; the map may differ.";
/** Shown instead of a link when the source is a local folder. */
export const LOCAL_SHARE_TEXT =
  "Local folders can't be shared by link — the folder never leaves your browser. Use Export snapshot instead.";
/** Shown when a snapshot was made with another generator version. */
export const OLD_SNAPSHOT_NOTICE =
  "This snapshot was made with an older generator; the map may differ.";
export const LINK_COPIED = "Link copied";
/** The export dialog's checkbox label (spec section 8: opting in is explicit, because the file then holds the code). */
export const EXPORT_TEXT_LABEL =
  "Include file contents (larger file; anyone you send it to can read the code)";
export const EXPORT_GITHUB_NOTE =
  "Only files you have already opened in this session can be included.";
export const EXPORT_CAPPED_NOTE =
  "The 50 MB limit was reached, so the contents of some files were left out.";
/** Shown next to the seed box when a typed seed cannot be used. */
export const BAD_SEED_TEXT = "That seed has characters that can't be saved in a link.";
/** Tooltip of the disabled export button in the dev server (the single-file bundle exists only in the built app). */
export const EXPORT_DEV_TITLE = "Available in the built app";
const MAX_SEED_LENGTH = 200; // same limit decodeLink enforces, so a typed seed always fits in a link

export type LinkTools = {
  /** The seed the dungeon on screen was generated with. */
  seed: string;
  /** The full link to copy right now (it changes with the fog toggle), or null when the source is a local folder (it cannot be linked). */
  shareUrl(): string | null;
  /**
   * Called with the new seed (typed or rerolled); the app regenerates the dungeon. May return a promise
   * resolving to false when the seed was refused or failed: the seed box then goes back to the active seed.
   */
  onSeed(seed: string): void | Promise<boolean>;
  /** Status-line / screen-reader message. */
  say(text: string): void;
  /** What kind of source is on screen (the export dialog words its notes differently for GitHub). */
  sourceKind?: "local" | "github";
  /** Whether "Export snapshot" can work here (false on the dev server). */
  exportEnabled?: boolean;
  /** Builds and downloads the snapshot file; resolves with its name and whether the size cap cut file contents. */
  exportSnapshot?(includeText: boolean): Promise<{ filename: string; capped: boolean }>;
  /** True when this page IS a snapshot: the Share button gives way to a "Snapshot" badge. */
  isSnapshot?: boolean;
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** Adds the seed box, Reroll and Share to the front of `toolbar` (before the Details button). */
export function mountLinkTools(toolbar: HTMLElement, tools: LinkTools): void {
  // ---- seed: a labelled text box; Enter applies the typed seed ---------------------------------
  const input = el("input", "seed-input");
  input.type = "text";
  input.value = tools.seed;
  input.maxLength = MAX_SEED_LENGTH;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "Seed (press Enter to apply)");
  // Visible, and announced to screen readers, when a typed seed is refused.
  const seedError = el("span", "seed-error");
  seedError.hidden = true;
  seedError.setAttribute("role", "alert");
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const seed = input.value.trim();
    seedError.hidden = true;
    if (seed === "")
      input.value = tools.seed; // an empty seed is not allowed: put the old one back
    else if (!isWellFormedSeed(seed)) {
      // A lone surrogate cannot go in a link (encodeURIComponent throws): refuse it here, visibly.
      input.value = tools.seed;
      seedError.textContent = BAD_SEED_TEXT;
      seedError.hidden = false;
      tools.say(BAD_SEED_TEXT);
    } else if (seed !== tools.seed) {
      // If the app could not apply the seed, show the seed that is actually active.
      void Promise.resolve(tools.onSeed(seed)).then((ok) => {
        if (ok === false) input.value = tools.seed;
      });
    }
  });
  const seedLabel = el("label", "seed-field");
  seedLabel.append(el("span", "seed-label", "Seed"), input, seedError);

  // Reroll: Date.now() only picks the new default seed; the seed itself is what goes into the link.
  const reroll = button("tool-btn", "Reroll", () => tools.onSeed(defaultSeed(Date.now())));

  // ---- share: a button with a small popover under it ---------------------------------------------
  const popover = el("div", "share-popover");
  popover.hidden = true;
  popover.setAttribute("role", "status");
  const hide = (): void => {
    popover.hidden = true;
  };
  /** Fills and opens the popover. `url` adds a read-only, pre-selected text box to copy from by hand. */
  const open = (message: string, extra: { url?: string; exportButton?: boolean } = {}): void => {
    const nodes: Node[] = [el("p", "share-message", message)];
    let urlBox: HTMLInputElement | null = null;
    if (extra.url !== undefined) {
      urlBox = el("input", "share-url");
      urlBox.type = "text";
      urlBox.readOnly = true;
      urlBox.value = extra.url;
      urlBox.setAttribute("aria-label", "Link");
      nodes.push(urlBox);
    }
    if (extra.exportButton) {
      const b = button("tool-btn", "Export snapshot…", openExportDialog);
      if (!tools.exportEnabled) {
        b.disabled = true;
        b.title = EXPORT_DEV_TITLE;
      }
      nodes.push(b);
    }
    nodes.push(button("tool-btn", "Close", hide));
    popover.replaceChildren(...nodes);
    popover.hidden = false;
    urlBox?.select();
  };

  /** The export dialog (inside the popover): one checkbox, then Export. */
  function openExportDialog(): void {
    const box = el("input");
    box.type = "checkbox"; // unchecked: file contents stay out unless the user opts in
    const label = el("label", "export-option");
    label.append(box, el("span", undefined, EXPORT_TEXT_LABEL));
    const status = el("p", "share-message");
    status.setAttribute("role", "status");
    const exportBtn = button("tool-btn", "Export", () => {
      exportBtn.disabled = true;
      box.disabled = true;
      status.textContent = "Building the snapshot…";
      const running = tools.exportSnapshot?.(box.checked);
      if (!running) return;
      running.then(
        ({ filename, capped }) => {
          status.textContent = `Saved ${filename}.${capped ? " " + EXPORT_CAPPED_NOTE : ""}`;
          tools.say(`Snapshot exported as ${filename}`);
        },
        (e: unknown) => {
          status.textContent = `Could not export the snapshot: ${e instanceof Error ? e.message : String(e)}`;
          exportBtn.disabled = false;
          box.disabled = false;
        },
      );
    });
    const nodes: Node[] = [
      el("p", "share-message", "Export a snapshot: one .html file that opens offline."),
      label,
    ];
    if (tools.sourceKind === "github") nodes.push(el("p", "share-message", EXPORT_GITHUB_NOTE));
    nodes.push(status, exportBtn, button("tool-btn", "Close", hide));
    popover.replaceChildren(...nodes);
    box.focus();
  }

  const share = button("tool-btn", "Share", () => {
    if (!popover.hidden) return hide();
    const url = tools.shareUrl();
    if (url === null) {
      open(LOCAL_SHARE_TEXT, { exportButton: true });
      tools.say(LOCAL_SHARE_TEXT);
      return;
    }
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard) {
      open("Copy this link:", { url, exportButton: true }); // no clipboard API (insecure page, old browser): the user copies by hand
      return;
    }
    clipboard.writeText(url).then(
      () => {
        open(LINK_COPIED, { url, exportButton: true });
        tools.say(LINK_COPIED);
      },
      () => open("Copy this link:", { url, exportButton: true }), // permission denied: same manual fallback
    );
  });
  share.setAttribute("aria-haspopup", "true");
  popover.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hide();
      share.focus();
    }
  });

  const shareWrap = el("div", "share-wrap");
  shareWrap.append(share, popover);
  // A snapshot is already the shareable file: it shows a badge instead (rerolling the seed still works offline).
  if (tools.isSnapshot) {
    const badge = el("span", "snapshot-badge", "Snapshot");
    badge.title = "Opened from a snapshot file: no network is used.";
    toolbar.prepend(seedLabel, reroll, badge);
    return;
  }
  toolbar.prepend(seedLabel, reroll, shareWrap);
}

/** Shown on the map when GitHub cut the file tree short (very large repos). */
export const TRUNCATED_NOTICE =
  "GitHub returned a partial file tree (the repo is very large). Some files are missing from this map.";

/** Class of the container that holds the notices; the explorer keeps it when it re-renders (see app.ts). */
export const NOTICE_HOST_CLASS = "notice-host";

/**
 * A dismissible banner under the top bar (truncated tree, older generator).
 * Notices live in their own container so a reroll, which rebuilds the rest of the page, keeps them.
 */
export function showNotice(host: HTMLElement, text: string): void {
  let box = host.querySelector<HTMLElement>(`:scope > .${NOTICE_HOST_CLASS}`);
  if (!box) {
    box = el("div", NOTICE_HOST_CLASS);
    host.append(box);
  }
  const note = el("div", "link-notice");
  note.setAttribute("role", "status");
  note.append(
    el("span", undefined, text),
    button("tool-btn", "Dismiss", () => note.remove()),
  );
  box.append(note);
}
