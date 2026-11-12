// Deterministic randomness. Never use Math.random in generator code: the same
// seed must always produce the same dungeon, on every machine.

/**
 * FNV-1a: a tiny string hash. For each UTF-8 byte: XOR it into the hash, then
 * multiply by the FNV prime. Returns an unsigned 32-bit integer.
 */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(s)) {
    h ^= byte;
    // Math.imul does a 32-bit multiply; 0x01000193 is the FNV prime.
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0; // >>> 0 turns the signed result into unsigned
}

/**
 * mulberry32: a small, fast seeded PRNG. Each call advances a 32-bit state and
 * scrambles it; the result is scaled to a float in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Rng = {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [minIncl, maxIncl], both ends possible. */
  int(minIncl: number, maxIncl: number): number;
  pick<T>(xs: readonly T[]): T;
  /** Returns a shuffled copy (Fisher-Yates); the input is not modified. */
  shuffle<T>(xs: readonly T[]): T[];
};

function makeRng(next: () => number): Rng {
  const int = (minIncl: number, maxIncl: number): number =>
    minIncl + Math.floor(next() * (maxIncl - minIncl + 1));
  return {
    next,
    int,
    pick<T>(xs: readonly T[]): T {
      if (xs.length === 0) throw new Error("pick from empty array");
      return xs[int(0, xs.length - 1)] as T;
    },
    shuffle<T>(xs: readonly T[]): T[] {
      const out = [...xs];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j] as T, out[i] as T];
      }
      return out;
    },
  };
}

/** An independent stream per (seed, label), so unrelated rooms don't reshuffle each other. */
export function deriveRng(seed: string, label: string): Rng {
  return makeRng(mulberry32(fnv1a(seed + "|" + label)));
}
