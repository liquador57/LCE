// Starts the tracker worker so that the PAGE's Content-Security-Policy applies to it.
//
// A worker loaded from its own URL gets its policy from that file's response headers, not from the page's
// <meta> CSP, and static hosts such as GitHub Pages send none: it would run with no policy at all (checked
// by e2e/camera.spec.ts). A worker started from a blob: URL inherits the page's policy instead, so its
// network access is limited by connect-src like the rest of the app. Production therefore fetches the
// built worker file (part of the hand pack) and starts it from a blob.
//
// The dev server serves workers as ES modules with imports that only resolve from their own URL, so dev
// starts it directly (there is no CSP in dev anyway; vite.config.ts adds it to builds only).

import trackerUrl from "./tracker.worker?worker&url";

export async function createTrackerWorker(): Promise<Worker> {
  if (import.meta.env.DEV) return new Worker(trackerUrl, { type: "module" });
  const res = await fetch(trackerUrl);
  if (!res.ok) throw new Error(`Could not load the hand tracker (${res.status})`);
  const url = URL.createObjectURL(new Blob([await res.text()], { type: "text/javascript" }));
  const worker = new Worker(url);
  // The worker has read its script once it answers; the URL is not needed after that.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return worker;
}
