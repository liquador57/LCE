// The webcam (spec-explorer.md section 5). Started only from an explicit click; stopped by stop(), when
// the page is hidden, and on pagehide. Frames are handed out as ImageBitmaps, one per new video frame,
// and only when the consumer says it can take one (so no bitmap is made just to be dropped).

export type CameraSession = {
  /** The live video (mirrored by CSS when shown as a preview). */
  video: HTMLVideoElement;
  /** Stops every track and the frame loop. Safe to call twice. */
  stop(): void;
};

export type CameraOptions = {
  /** True when a frame would be used now (the tracker is idle). */
  wants(): boolean;
  onFrame(t: number, bitmap: ImageBitmap): void;
  /** Called once when the camera stops by itself (page hidden, track ended). */
  onStopped(reason: "hidden" | "ended"): void;
};

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?(cb: (now: number, meta: { mediaTime: number }) => void): number;
  cancelVideoFrameCallback?(handle: number): void;
};

export async function startCamera(opts: CameraOptions): Promise<CameraSession> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: 640, height: 480, frameRate: 30, facingMode: "user" },
    audio: false,
  });
  const video = document.createElement("video") as VideoWithRvfc;
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  let stopped = false;
  let handle = 0;
  let lastTime = -1;

  const stopTracks = (): void => {
    for (const track of stream.getTracks()) track.stop();
  };
  try {
    await video.play();
  } catch (e) {
    stopTracks();
    throw e;
  }

  const grab = (): void => {
    if (stopped) return;
    const t = video.currentTime * 1000;
    if (t !== lastTime && video.readyState >= 2 && opts.wants()) {
      lastTime = t;
      createImageBitmap(video).then(
        (bitmap) => {
          if (stopped) bitmap.close();
          else opts.onFrame(performance.now(), bitmap);
        },
        () => {}, // a frame that could not be read is simply skipped
      );
    }
    schedule();
  };
  const schedule = (): void => {
    if (stopped) return;
    handle = video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(grab)
      : requestAnimationFrame(grab);
  };

  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") end("hidden");
  };
  const onPageHide = (): void => end("hidden");
  const onEnded = (): void => end("ended");

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(handle);
    else cancelAnimationFrame(handle);
    stopTracks();
    video.srcObject = null;
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
  }
  function end(reason: "hidden" | "ended"): void {
    if (stopped) return;
    stop();
    opts.onStopped(reason);
  }

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  for (const track of stream.getTracks()) track.addEventListener("ended", onEnded);
  schedule();
  return { video, stop };
}
