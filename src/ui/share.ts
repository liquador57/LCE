// The Share button in the top bar (copy the link, export a snapshot), plus the small dismissible notices
// (a partial tree, a link or snapshot from another layout version). Pure DOM; the decisions (what the URL
// is, how the snapshot is built) are made by main.ts and passed in.

/** Shown when a link's layout version differs from this build's. */
export const OLD_LAYOUT_NOTICE =
  "This link was made with another version of LCE; the picture may differ a little.";
/** Shown instead of a link when the source is a local folder. */
export const LOCAL_SHARE_TEXT =
  "Local folders can't be shared by link — the folder never leaves your browser. Use Export snapshot instead.";
/** Shown when a snapshot was made with another layout version. */
export const OLD_SNAPSHOT_NOTICE =
  "This snapshot was made with another version of LCE; the picture may differ a little.";
export const LINK_COPIED = "Link copied";
/** The export dialog's checkbox label (spec section 8: opting in is explicit, because the file then holds the code). */
export const EXPORT_TEXT_LABEL =
  "Include file contents (larger file; anyone you send it to can read the code)";
export const EXPORT_GITHUB_NOTE =
  "Only files you have already opened in this session can be included.";
export const EXPORT_CAPPED_NOTE =
  "The 50 MB limit was reached, so the contents of some files were left out.";
/** Tooltip of the disabled export button in the dev server (the single-file bundle exists only in the built app). */
export const EXPORT_DEV_TITLE = "Available in the built app";

export type LinkTools = {
  /** The full link to copy right now (it follows the selection), or null when the source is a local folder (it cannot be linked). */
  shareUrl(): string | null;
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

/** Adds Share (or, in a snapshot, a "Snapshot" badge) to the front of `toolbar`. */
export function mountLinkTools(toolbar: HTMLElement, tools: LinkTools): void {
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
  // A snapshot is already the shareable file: it shows a badge instead.
  if (tools.isSnapshot) {
    const badge = el("span", "snapshot-badge", "Snapshot");
    badge.title = "Opened from a snapshot file: no network is used.";
    toolbar.prepend(badge);
    return;
  }
  toolbar.prepend(shareWrap);
}

/** Shown on the map when GitHub cut the file tree short (very large repos). */
export const TRUNCATED_NOTICE =
  "GitHub returned a partial file tree (the repo is very large). Some files are missing.";

/** Class of the container that holds the notices; the explorer keeps it when it re-renders (see app.ts). */
export const NOTICE_HOST_CLASS = "notice-host";

/**
 * A dismissible banner under the top bar (truncated tree, another layout version).
 * Notices live in their own container so rebuilding the explorer keeps them.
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
