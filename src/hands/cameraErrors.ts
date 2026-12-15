// Plain-language camera messages (spec-explorer.md section 5). Pure.

/** The message for a failed camera or tracker start. */
export function cameraErrorMessage(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera blocked. Allow it in your browser's site settings, or keep using mouse and keyboard.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera found.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is in use by another app.";
    case "TrackerError":
      return "Hand tracking could not start.";
  }
  return e instanceof Error && e.message
    ? `The camera could not start: ${e.message}`
    : "The camera could not start.";
}

/** Why the camera button is disabled, or null when the camera can be offered. */
export function cameraUnavailableReason(env: {
  isSecureContext: boolean;
  hasMediaDevices: boolean;
}): string | null {
  if (!env.isSecureContext) return "The camera needs a secure (https) page.";
  if (!env.hasMediaDevices) return "This browser cannot use a camera.";
  return null;
}
