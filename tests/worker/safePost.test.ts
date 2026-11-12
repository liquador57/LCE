import { describe, expect, test } from "vitest";
import { safePost } from "../../src/worker/safePost";
import type { Res } from "../../src/worker/protocol";

describe("safePost", () => {
  test("passes a reply straight through", () => {
    const sent: Res[] = [];
    safePost((r) => sent.push(r), { id: 3, type: "ok", data: 1 });
    expect(sent).toEqual([{ id: 3, type: "ok", data: 1 }]);
  });

  test("when posting throws, the same request gets an internal error instead", () => {
    const sent: Res[] = [];
    let first = true;
    safePost(
      (r) => {
        if (first) {
          first = false;
          throw new DOMException("could not be cloned", "DataCloneError");
        }
        sent.push(r);
      },
      { id: 7, type: "ok", data: () => 1 },
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ id: 7, type: "error", code: "internal" });
  });

  test("never throws, even if the error reply cannot be posted either", () => {
    expect(() =>
      safePost(
        () => {
          throw new Error("closed");
        },
        { id: 1, type: "ok", data: null },
      ),
    ).not.toThrow();
  });
});
