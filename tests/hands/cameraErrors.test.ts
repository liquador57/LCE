import { describe, expect, test } from "vitest";
import { cameraErrorMessage, cameraUnavailableReason } from "../../src/hands/cameraErrors";

const domError = (name: string) => Object.assign(new Error("x"), { name });

describe("cameraErrorMessage", () => {
  test("permission refused", () => {
    expect(cameraErrorMessage(domError("NotAllowedError"))).toBe(
      "Camera blocked. Allow it in your browser's site settings, or keep using mouse and keyboard.",
    );
    expect(cameraErrorMessage(domError("SecurityError"))).toMatch(/^Camera blocked/);
  });
  test("no camera", () => {
    expect(cameraErrorMessage(domError("NotFoundError"))).toBe("No camera found.");
    expect(cameraErrorMessage(domError("OverconstrainedError"))).toBe("No camera found.");
  });
  test("camera busy", () => {
    expect(cameraErrorMessage(domError("NotReadableError"))).toBe(
      "The camera is in use by another app.",
    );
  });
  test("tracking files", () => {
    expect(cameraErrorMessage(domError("TrackerError"))).toBe("Hand tracking could not start.");
  });
  test("anything else", () => {
    expect(cameraErrorMessage(new Error("weird"))).toBe("The camera could not start: weird");
    expect(cameraErrorMessage("text")).toBe("The camera could not start.");
  });
});

describe("cameraUnavailableReason", () => {
  test("needs a secure page", () => {
    expect(cameraUnavailableReason({ isSecureContext: false, hasMediaDevices: true })).toBe(
      "The camera needs a secure (https) page.",
    );
  });
  test("needs camera support", () => {
    expect(cameraUnavailableReason({ isSecureContext: true, hasMediaDevices: false })).toBe(
      "This browser cannot use a camera.",
    );
  });
  test("available", () => {
    expect(cameraUnavailableReason({ isSecureContext: true, hasMediaDevices: true })).toBeNull();
  });
});
