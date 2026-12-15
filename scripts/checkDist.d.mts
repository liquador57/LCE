// Types for checkDist.mjs (the scripts are plain JavaScript run by Node).
export declare function checkDist(
  listing: readonly { path: string; size: number }[],
  indexHtml: string,
  readText: (path: string) => string,
  modelSha: string,
  expectedSha: string,
): string[];
