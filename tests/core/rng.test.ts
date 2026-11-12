import { expect, test } from "vitest";
import { deriveRng, fnv1a, mulberry32 } from "../../src/core/rng";

test("fnv1a known vectors", () => {
  expect(fnv1a("")).toBe(0x811c9dc5);
  expect(fnv1a("a")).toBe(0xe40c292c);
});

test("mulberry32 is deterministic and in [0,1)", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const xs = Array.from({ length: 1000 }, () => a());
  expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
  expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
});

test("deriveRng streams differ by label and are stable", () => {
  expect(deriveRng("s", "a").next()).toBe(deriveRng("s", "a").next());
  expect(deriveRng("s", "a").next()).not.toBe(deriveRng("s", "b").next());
});

test("rng.int is inclusive and shuffle does not mutate", () => {
  const rng = deriveRng("seed", "ints");
  const seen = new Set<number>();
  for (let i = 0; i < 10_000; i++) seen.add(rng.int(1, 3));
  expect([...seen].sort()).toEqual([1, 2, 3]);

  const input = [1, 2, 3, 4, 5, 6, 7, 8];
  const copy = [...input];
  const out = rng.shuffle(input);
  expect(input).toEqual(copy);
  expect(out).not.toBe(input);
  expect([...out].sort((a, b) => a - b)).toEqual(copy);
  expect(rng.pick(input)).toSatisfy((x: number) => copy.includes(x));
});
