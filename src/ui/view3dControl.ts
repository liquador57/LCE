// The 3D view switch (spec-3d.md section 2): the "3D" toggle button beside the layout switch, the
// saved on/off preference and the WebGL check. The `3` key (handled in app.ts) toggles too.
//
// The preference lives in localStorage under `lce.view3d` as "on" / "off". Storage can throw
// (private windows, blocked cookies), so every access is wrapped and a failure means "off".

const STORAGE_KEY = "lce.view3d";

const TITLE = "3D view (3)";
const TITLE_NO_WEBGL = "3D needs WebGL, which this browser has turned off";

/** The browser's localStorage, or null when even touching it throws. */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** True when a fresh canvas gives a `webgl2` context. The test context is released straight away. */
export function webglAvailable(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext(); // do not hold one of the browser's few contexts
    return true;
  } catch {
    return false;
  }
}

/** The saved choice: true only for a stored "on". `storage` undefined = localStorage; null = none. */
export function load3dPref(storage: Pick<Storage, "getItem"> | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** Saves the choice; a failure is ignored (it still holds for this visit). */
export function save3dPref(
  on: boolean,
  storage: Pick<Storage, "setItem"> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // not saved
  }
}

export type View3dToggle = {
  /** Shows `on` as pressed or not (without calling onChange). */
  set(on: boolean): void;
};

/**
 * Adds the "3D" toggle button (aria-pressed) to `host`. `onChange` runs when the user presses it.
 * Without WebGL (`available` false) it is disabled and its title says why.
 */
export function mount3dToggle(
  host: HTMLElement,
  initial: boolean,
  opts: { available: boolean; onChange(on: boolean): void },
): View3dToggle {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool-btn view3d-toggle";
  button.textContent = "3D";
  button.title = opts.available ? TITLE : TITLE_NO_WEBGL;
  button.disabled = !opts.available;

  let on = initial;
  const show = (value: boolean): void => {
    on = value;
    button.setAttribute("aria-pressed", String(value));
  };
  button.addEventListener("click", () => {
    show(!on);
    opts.onChange(on);
  });

  show(initial);
  host.append(button);
  return { set: show };
}
