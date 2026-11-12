import { describe, expect, it } from "vitest";
import { ChunkCache } from "../../src/render/chunkCache";

describe("ChunkCache", () => {
  it("evicts the least recently used entry, and a hit refreshes recency", () => {
    const c = new ChunkCache<string>(2);
    c.set(1, "a");
    c.set(2, "b");
    c.get(1); // 2 is now the oldest
    c.set(3, "c");
    c.trim(new Set(), 0);
    expect(c.get(2)).toBeUndefined();
    expect(c.get(1)).toBe("a");
    expect(c.get(3)).toBe("c");
  });

  it("never evicts visible keys and grows the cap to fit them", () => {
    const c = new ChunkCache<number>(2);
    for (let i = 0; i < 10; i++) c.set(i, i);
    c.trim(new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), 0);
    expect(c.size).toBe(10);
    c.trim(new Set([8, 9]), 0);
    expect(c.size).toBe(2);
    expect(c.get(9)).toBe(9);
  });

  it("does not count all-void entries toward the cap", () => {
    const c = new ChunkCache<number>(1);
    c.set(1, null);
    c.set(2, null);
    c.set(3, 3);
    c.trim(new Set(), 0);
    expect(c.get(1)).toBeNull();
    expect(c.get(3)).toBe(3);
    expect(c.size).toBe(1);
  });

  it("clear forgets everything", () => {
    const c = new ChunkCache<number>(1);
    c.set(1, null);
    c.set(2, 2);
    c.clear();
    expect(c.get(1)).toBeUndefined();
    expect(c.get(2)).toBeUndefined();
  });
});
