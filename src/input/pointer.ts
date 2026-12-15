// Mouse, pen and touch on the card canvas -> commands (spec-explorer.md section 10.2):
// drag pans, a click or tap activates, double-click zooms to the selected folder, the wheel zooms
// around the pointer, and two fingers pinch-zoom (the same maths as the two-hand pinch).

import type { Command } from "./commands";
import { twoPointZoom, type Pt } from "./twoPointZoom";

/** A press that moves less than this is a click, not a drag. */
export const CLICK_SLOP_PX = 5;

export function attachPointer(canvas: HTMLElement, dispatch: (c: Command) => void): () => void {
  const down = new Map<number, Pt>();
  let start: Pt | null = null;
  let moved = false;
  let pinched = false;

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    down.set(e.pointerId, p);
    if (down.size === 1) {
      start = p;
      moved = false;
      pinched = false;
    } else {
      pinched = true; // a second finger: this gesture is a pinch, never a tap
    }
  };

  const onMove = (e: PointerEvent): void => {
    const p = local(e);
    const prev = down.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === "mouse") dispatch({ type: "hover", ...p });
      return;
    }
    if (down.size === 1) {
      if (!moved && start && Math.hypot(p.x - start.x, p.y - start.y) >= CLICK_SLOP_PX)
        moved = true;
      if (moved) dispatch({ type: "panBy", dx: p.x - prev.x, dy: p.y - prev.y });
      down.set(e.pointerId, p);
      return;
    }
    // Two (or more) pointers: zoom and pan with the first two.
    const ids = [...down.keys()];
    const other = ids.find((id) => id !== e.pointerId);
    const o = other === undefined ? undefined : down.get(other);
    down.set(e.pointerId, p);
    if (!o) return;
    const z = twoPointZoom(prev, o, p, o);
    if (z.factor !== 1) dispatch({ type: "zoomAt", x: z.cx, y: z.cy, factor: z.factor });
    if (z.dx !== 0 || z.dy !== 0) dispatch({ type: "panBy", dx: z.dx, dy: z.dy });
  };

  const onUp = (e: PointerEvent): void => {
    const p = local(e);
    const was = down.get(e.pointerId);
    down.delete(e.pointerId);
    if (was && down.size === 0 && !moved && !pinched) dispatch({ type: "activate", ...p });
    if (down.size === 0) start = null;
  };
  const onCancel = (e: PointerEvent): void => {
    down.delete(e.pointerId);
    if (down.size === 0) start = null;
  };
  const onLeave = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && down.size === 0) dispatch({ type: "unhover" });
  };
  const onDouble = (): void => dispatch({ type: "focusSelected" });
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault(); // the page itself must not scroll
    const p = local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    dispatch({ type: "zoomAt", ...p, factor: Math.exp(-dy * 0.0015) });
  };

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onCancel);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("dblclick", onDouble);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onCancel);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("dblclick", onDouble);
    canvas.removeEventListener("wheel", onWheel);
  };
}
