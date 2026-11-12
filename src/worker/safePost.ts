// Posting a reply can itself fail: the structured clone behind postMessage throws a DataCloneError
// if the data holds something it cannot copy (a function, say). Left alone, the request would never
// be answered and the page would wait forever. So answer with an `internal` error instead.

import type { Res } from "./protocol";

/** Posts `res`; if that throws, posts an error reply for the same request. Never throws. */
export function safePost(post: (res: Res) => void, res: Res): void {
  try {
    post(res);
  } catch (e) {
    try {
      post({
        id: res.id,
        type: "error",
        code: "internal",
        message: e instanceof Error ? e.message : String(e),
      });
    } catch {
      // the channel itself is gone: nothing more can be done from here
    }
  }
}
