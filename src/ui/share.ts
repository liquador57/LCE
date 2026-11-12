// The link tools in the top bar: the seed box, the Reroll button and the Share button (spec section 8),
// plus the small dismissible notice shown for links made with another generator version.
// Pure DOM; the decisions (what the URL is, what a new seed does) are made by main.ts and passed in.

import { defaultSeed } from "../link/link";

/** Shown when a link's `gv` differs from this build's generator version (spec section 5.1). */
export const OLD_GENERATOR_NOTICE = "This link was made with an older generator; the map may differ.";
/** Shown instead of a link when the source is a local folder. */
export const LOCAL_SHARE_TEXT =
  "Local folders can't be shared by link — the folder never leaves your browser. Use Export snapshot instead.";
export const LINK_COPIED = "Link copied";
const MAX_SEED_LENGTH = 200; // same limit decodeLink enforces, so a typed seed always fits in a link

export type LinkTools = {
  /** The seed the dungeon on screen was generated with. */
  seed: string;
  /** The full link to copy right now (it changes with the fog toggle), or null when the source is a local folder (it cannot be linked). */
  shareUrl(): string | null;
  /** Called with the new seed (typed or rerolled); the app regenerates the dungeon. */
  onSeed(seed: string): void;
  /** Status-line / screen-reader message. */
  say(text: string): void;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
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
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const seed = input.value.trim();
    if (seed === "") input.value = tools.seed; // an empty seed is not allowed: put the old one back
    else if (seed !== tools.seed) tools.onSeed(seed);
  });
  const seedLabel = el("label", "seed-field");
  seedLabel.append(el("span", "seed-label", "Seed"), input);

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
      // The export task replaces this placeholder with the real button.
      const b = el("button", "tool-btn", "Export snapshot (coming soon)");
      b.type = "button";
      b.disabled = true;
      nodes.push(b);
    }
    nodes.push(button("tool-btn", "Close", hide));
    popover.replaceChildren(...nodes);
    popover.hidden = false;
    urlBox?.select();
  };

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
      open("Copy this link:", { url }); // no clipboard API (insecure page, old browser): the user copies by hand
      return;
    }
    clipboard.writeText(url).then(
      () => {
        open(LINK_COPIED, { url });
        tools.say(LINK_COPIED);
      },
      () => open("Copy this link:", { url }), // permission denied: same manual fallback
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
  toolbar.prepend(seedLabel, reroll, shareWrap);
}

/** Shown on the map when GitHub cut the file tree short (very large repos). */
export const TRUNCATED_NOTICE =
  "GitHub returned a partial file tree (the repo is very large). Some files are missing from this map.";

/** A dismissible banner under the top bar (used for the older-generator warning). */
export function showNotice(host: HTMLElement, text: string): void {
  const note = el("div", "link-notice");
  note.setAttribute("role", "status");
  note.append(el("span", undefined, text), button("tool-btn", "Dismiss", () => note.remove()));
  host.append(note);
}
