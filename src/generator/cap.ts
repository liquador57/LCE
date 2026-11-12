import { ENTRANCE_ROOM_ID, comparePaths } from "../core/paths";
import type { Room } from "../core/types";
import type { FolderNode } from "./folders";

/** One future room: a primary folder plus any small folders merged into it. */
export type RoomGroup = {
  id: string; // primary folder path, "/" for the root
  folders: string[]; // primary folder + merged annex folders
  parentId?: string;
  kind: Room["kind"];
  fileCount: number;
  bytes: number;
};

/** A group while capping: the public fields plus bookkeeping for the merge loop. */
type Work = {
  group: RoomGroup;
  parent: Work | undefined;
  liveChildren: number; // child groups not yet merged away
};

/** Heap entry. Ordinary leaves sort before labyrinths, then fewest files, then id. */
type Entry = { lab: number; fileCount: number; id: string; work: Work };

function before(a: Entry, b: Entry): boolean {
  if (a.lab !== b.lab) return a.lab < b.lab;
  if (a.fileCount !== b.fileCount) return a.fileCount < b.fileCount;
  return comparePaths(a.id, b.id) < 0;
}

/** Minimal binary min-heap. */
class MinHeap {
  private items: Entry[] = [];

  get size(): number {
    return this.items.length;
  }

  push(e: Entry): void {
    const a = this.items;
    a.push(e);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!before(a[i] as Entry, a[p] as Entry)) break;
      [a[i], a[p]] = [a[p] as Entry, a[i] as Entry];
      i = p;
    }
  }

  pop(): Entry | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (top === undefined || last === undefined) return top;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && before(a[l] as Entry, a[m] as Entry)) m = l;
        if (r < a.length && before(a[r] as Entry, a[m] as Entry)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m] as Entry, a[i] as Entry];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Turns the folder tree into room groups (one per folder), then merges the
 * smallest leaf folders into their parents until at most `maxRooms` remain.
 *
 * fileCount/bytes are each folder's OWN files (a labyrinth uses its full totals,
 * since its contents are not separate groups), so merging just adds them up.
 * The entrance (root) is never merged. Fully iterative and deterministic.
 */
export function capRooms(root: FolderNode, maxRooms: number): RoomGroup[] {
  const all: Work[] = [];
  const byFolder = new Map<FolderNode, Work>();

  // Walk the tree with an explicit stack; parents are always created before children.
  const stack: FolderNode[] = [root];
  while (stack.length > 0) {
    const f = stack.pop() as FolderNode;
    const isRoot = f === root;
    const own = f.labyrinth
      ? { fileCount: f.fileCount, bytes: f.bytes }
      : { fileCount: f.files.length, bytes: f.files.reduce((s, x) => s + x.size, 0) };
    const work: Work = {
      group: {
        id: isRoot ? ENTRANCE_ROOM_ID : f.path,
        folders: [f.path],
        kind: isRoot ? "entrance" : f.labyrinth ? "labyrinth" : "room",
        ...own,
      },
      parent: undefined,
      liveChildren: f.children.length,
    };
    byFolder.set(f, work);
    all.push(work);
    for (const c of f.children) stack.push(c);
  }
  // Link parents (second pass keeps the walk above simple).
  for (const [f, work] of byFolder) {
    for (const c of f.children) {
      const cw = byFolder.get(c) as Work;
      cw.parent = work;
      cw.group.parentId = work.group.id;
    }
  }

  const heap = new MinHeap();
  const pushLeaf = (w: Work): void =>
    heap.push({
      lab: w.group.kind === "labyrinth" ? 1 : 0,
      fileCount: w.group.fileCount,
      id: w.group.id,
      work: w,
    });
  for (const w of all) if (w.liveChildren === 0 && w.parent !== undefined) pushLeaf(w);

  const removed = new Set<Work>();
  let remaining = all.length;
  while (remaining > maxRooms) {
    const e = heap.pop();
    if (e === undefined) break; // only the entrance is left
    const leaf = e.work;
    const parent = leaf.parent as Work;
    parent.group.folders.push(...leaf.group.folders);
    parent.group.fileCount += leaf.group.fileCount;
    parent.group.bytes += leaf.group.bytes;
    removed.add(leaf);
    remaining--;
    parent.liveChildren--;
    // A parent that just lost its last child is now a leaf (with its grown counts).
    if (parent.liveChildren === 0 && parent.parent !== undefined) pushLeaf(parent);
  }

  const out = all.filter((w) => !removed.has(w)).map((w) => w.group);
  for (const g of out) g.folders.sort(comparePaths);
  out.sort((a, b) => comparePaths(a.id, b.id));
  return out;
}
