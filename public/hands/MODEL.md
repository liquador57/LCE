# Hand-tracking model

`hand_landmarker.task` is MediaPipe's Hand Landmarker (full), float16, version 1.

| | |
| --- | --- |
| Source | https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task |
| Size | 7,819,105 bytes |
| SHA-256 | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |
| License | Apache License 2.0 (stated in Google's model card, "Model Card Hand Tracking (Lite_Full) with Fairness Oct 2021") |
| Downloaded | 2026-12-15 |

The hash matches the one Google's mirror on Hugging Face publishes
(huggingface.co/litert-community/MediaPipe-HandLandmarker-Full). `scripts/hands-pack.mjs` refuses to
build if the file changes.

The runtime (`wasm/vision_wasm_internal.js` and `.wasm`, about 0.3 MB and 14.8 MB) is copied from
`@mediapipe/tasks-vision` 1.4.0 (Apache-2.0) by `npm run hands:pack`; it is generated, not committed.

The model card lists surveillance and identity recognition as out of scope. LCE uses the landmarks only
to move a cursor, in the browser, and never stores or sends them.
