// A small least-recently-used cache for chunk pictures. Pure (no canvas), so it is unit tested.
//
// Rules: a hit refreshes the entry's recency; all-void chunks (null) cost nothing so they are
// kept in a separate set and never count toward the cap; trimming never evicts keys the
// current frame needs, and the cap grows to fit however many chunks are visible.

export class ChunkCache<V> {
  private items = new Map<number, V>(); // Map iterates in insertion order: first = least recently used
  private empty = new Set<number>(); // keys whose chunk is entirely void

  constructor(private baseCap: number) {}

  /** `undefined` = not cached, `null` = cached as all-void, otherwise the chunk. */
  get(key: number): V | null | undefined {
    if (this.empty.has(key)) return null;
    const v = this.items.get(key);
    if (v !== undefined) {
      this.items.delete(key); // delete + set moves it to the "most recent" end
      this.items.set(key, v);
    }
    return v;
  }

  set(key: number, value: V | null): void {
    if (value === null) this.empty.add(key);
    else {
      this.items.delete(key);
      this.items.set(key, value);
    }
  }

  /** Evicts least-recently-used chunks beyond max(baseCap, visible + margin), never those in `visible`. */
  trim(visible: ReadonlySet<number>, margin = 16): void {
    const cap = Math.max(this.baseCap, visible.size + margin);
    for (const key of this.items.keys()) {
      if (this.items.size <= cap) break;
      if (!visible.has(key)) this.items.delete(key); // deleting during iteration is safe for Map
    }
  }

  get size(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
    this.empty.clear();
  }
}
