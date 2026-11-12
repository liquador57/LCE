import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "tests",
  "fixtures",
  "sample-repo",
);

/** Reads the fixture repo as { path, content } text files (binary files such as the .png are skipped). */
export function readFixture(): { path: string; content: string }[] {
  const out: { path: string; content: string }[] = [];
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    for (const d of readdirSync(join(FIXTURE, rel), { withFileTypes: true })) {
      const path = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) stack.push(path);
      else if (!d.name.endsWith(".png"))
        out.push({ path, content: readFileSync(join(FIXTURE, path), "utf8") });
    }
  }
  return out;
}
