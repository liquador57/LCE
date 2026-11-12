// @ts-nocheck function commented() {}
import { a } from "./a";
/* function inBlock() {
   return 1;
} */
export function alpha(x: number): number {
  if (x) {
    return foo(x);
  }
  while (x > 0) {
    x--;
  }
  return x;
}

export default async function beta<T>(v: T): Promise<T> {
  const s = "function inString() {}";
  const t = `function inTemplate() {
  }`;
  return v;
}

const gamma = (a: number, b: number) => a + b;
export const delta = async (x: string): Promise<void> => {
  await x;
};
let eps = function () {};
const zeta = x => x * 2;

export abstract class Widget<T> extends Base {
  static create(): Widget<number> {
    return new Widget();
  }
  async load(id: string): Promise<void> {
    if (id) {
      foo(id);
    }
    for (const a of b) {
    }
  }
  get size(): number {
    return 1;
  }
  private helper<K extends string>(
    key: K,
  ): void {
  }
  constructor(private x: number) {
    super();
  }
}

interface Shape {
  area(): number;
}
type Fn = (a: number) => void;
