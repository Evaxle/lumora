# Lumora Studio expansion and verification

## Camera responsiveness and privacy

The neutral viewfinder displays the native video element with the same crop geometry as capture. Graded, calibrated and processed previews still use the image renderer. Camera output dimensions, still-image acquisition and export quality are independent of the AI analysis grid. The layout confines scrolling to Gallery, Mine, the timeline and sheets. Only a deliberate downward swipe from the top of the sheet header dismisses it.

When the document becomes hidden, receives pagehide or freezes, Lumora stops the camera, microphone, cloned capture tracks and preview callbacks. It stops recording before releasing inputs, so a clip can finish saving without holding hardware open. A pending permission request checks the session when it resolves and immediately releases a late stream. Returning from background requires tapping Enable camera again. OS suspension or termination can interrupt the final storage write. Mine includes recovery for spooled recordings. iOS controls its own privacy indicators and process lifetime.

AI Compose measures raw framed pixels. It creates scopes and exposure overlays only when enabled, tracks callback pressure, bounds inference frequency and uses separate inputs for metering and object recognition. On suitable devices the model receives up to 320 pixels on the long edge, while the cheaper measurement pass uses up to 144. Scene classification runs less frequently than tracking. Nearby detections with consistent labels get priority, tapping overrides the target, motion estimates bridge detections, stale results expire, and featureless frames prompt the photographer to find detail. Photo semantic recognition is optional under Camera settings. Video subject guides and stabilization request the same models while online and use cached models offline. Pixel-based guidance remains available while a model is loading.

## Video subject guide and live stabilization

Camera settings provides a Video subject placement guide and a Live subject-aware stabilization strength. The guide draws a subject box and a placement crosshair over the viewfinder. Tap a subject to select it. This guidance is visual only and does not steer the camera, change zoom, or draw pixels into the saved video. The stabilizer uses the detected subject region to exclude foreground motion when estimating camera shake. It compensates translation from consistent background motion with a bounded crop. When few reliable background features remain, the correction relaxes toward the original framing. High-speed original saves the direct track and can show the guide while recording without software stabilization.

For neural video upscaling, install Photo Enhance, open a clip in the timeline, choose the output dimensions under Project & export, and raise Neural 2× reconstruction mix. Video restoration and playback interpolation can be combined with this separate export. The result appears in Gallery alongside the source. Color grade and stabilization captured in framed video have already been applied to that source and can be avoided by using High-speed original.

## Implemented workflows

| Area | Available in this release |
|---|---|
| Exposure | Five intelligence levels, software metering, adaptive profiles, ISO and shutter priority, shutter-angle calculation using measured or negotiated FPS, shutter limits, ISO limits, 50/60 Hz quantization, gradual changes and lock. Physical exposure changes require exposed track controls. |
| Capture | Per-camera hardware settings, native-track high-speed original mode, frame-timestamp diagnostics, user-selectable stacking counts and durations, translation alignment, inconsistent-pixel rejection and best-reference selection in Night. |
| Motion | Bidirectional block motion, intermediate synthesis, confidence and scene-cut holds. Live and buffered modes use bounded inputs and save a separate silent derivative. The original recording retains enabled microphone audio. Post-processing supports up to 1,000 playback FPS as an encoding request and slow motion at conventional playback rates. |
| Neural enhancement | Optional pinned UpscalerJS RDN 2× model and TensorFlow.js runtime, 2,364,700 bytes. Installation checks each size and SHA-256. The worker times compatible backends, uses overlapping source tiles, mixes reconstruction strength and retains the original. Photo targets include custom dimensions and megapixels. Timeline export can reuse one loaded model across frames. |
| Photo editor | Existing grading, local masks and LUTs plus draggable RGB/master curves, editable text/color/gradient/imported-image layers, transforms, opacity, blend modes, lock, hide, reorder, duplicate, local texture cloning, red-eye correction, draft recovery and offline editing commands. Recipes, copied adjustments, LUT data and layer assets use IndexedDB. |
| Timeline | Video, audio, image, text, color and adjustment clips. Tracks, frame stepping, preview, trim, split, copy/paste, duplicate, reverse, freeze, slip, ripple delete, timing markers, speed ramps, transform, grading, easing and keyframe graphs. |
| Video and audio processing | Motion-aware temporal denoising, exposure smoothing, translation stabilization with editable keys and a crop limit, edge-density reframing, highlight selection, film grain, vignette, light leak, letterbox, dissolve, wipe and zoom. Stereo mixing, waveforms, level/pan, filters, compression, gating, fades and extreme slow-motion muting. |
| Projects and renders | Autosave indicator, named projects, duplication, stored versions, ZIP backup with source files, recovery, render queue, foreground pause/cancel/retry and priority. Media output is written as a new Gallery item. A restarted render uses the stored project and starts encoding again. |
| Persistence and PWA | Validated versioned settings, legacy migration, backup recovery, category reset and JSON import/export, built-in and user profiles, IndexedDB for projects and jobs, existing OPFS recording spool, independently cached optional models, repository-relative offline shell and Pages deployment. |

## Device capabilities and current limits

| Capability | How to interpret it |
|---|---|
| Native 120/240 FPS, ISO, shutter, lens and flash | Depend on the active browser track. Inspect Mine and Exposure intelligence on the phone. Timing distinguishes requested, negotiated and observed delivery. Missed preview callbacks alone cannot measure sensor drops. Repeated timestamps do not detect identical images with different timestamps. |
| 960 FPS, 40× slow motion and 8K | Processing targets. A standard-rate slow export can sample intermediate motion positions. The encoder must accept the requested size, codec and FPS. Memory limits can reject a job before rendering. The live motion worker limits its long edge to 960 pixels and adapts the number of generated frames. |
| Super-resolution and restoration | The trained spatial model reconstructs at 2×. Other sizes resample that output. Neural video reconstruction runs after capture. Temporal denoising and exposure smoothing are conventional algorithms. The worker does not implement a trained temporal video super-resolution model. |
| Motion and stabilization | Block motion and translation stabilization can lose thin structures, independently moving subjects, reflections and occluded detail. Stabilization does not recover material outside the original frame. Keyframes remain editable. |
| Device and storage limits | No verified physical sensor RAW, Apple Log, ProRes, HDR or temperature readings. Browser-managed storage can be evicted. In-memory encodes, archive imports and decoded audio have size limits. Back up important work using Gallery export and project archives. |
| Editing coverage | Local patch retouch is available. Diffusion inpainting/outpainting, tracked semantic hair/sky masks, grouped adjustment-layer stacks, nested timelines, pitch-preserving time stretch, speech isolation, local captions, beat-synced montages and a full neural restoration/effects suite remain outside this release. |
| Physical-device verification | Physical iPhone camera/torch performance, Home Screen installation, microphone indicator timing, lock screen and incoming-call behavior, hardware 240 FPS, iOS Photos sharing, sustained thermal load and large-library stress remain unverified. |

## Measurements and QA

The production build passes TypeScript checking and browser tests. Chromium used virtual camera and microphone devices. Mobile WebKit exercised the application shell, import, denied access and offline reopening. Tests also run the built live motion worker and the trained reconstruction worker. GitHub Actions downloads the pinned neural pack for those tests.

| Experiment | Measured result |
|---|---|
| Composition worker round trip against prior Pages release, same 128 × 171 static photograph, scopes off, desktop Chromium, 7 warm-ups and median of 28 runs | 4.2 ms before, 1.5 ms after. Optional scope and overlay payload fell from 168,960 bytes to zero per analysis. |
| Person detector on the scikit-image astronaut photograph | Both 128- and 320-pixel inputs detected the person near the same location. This single image verifies inference and coordinates. No population-wide accuracy increase was measured. |
| Half-speed 12 FPS source exported at 24 FPS | Decoded as 1.00 s at 24 FPS. The 24 output frames comprised six captured positions, fifteen synthesized positions and three end holds. |
| Live worker, five small source frames spaced at 24 FPS | Produced a playable file with 21 frames, including 16 synthesized intermediates, lasting approximately 0.209 s. |
| Stereo export with a scheduled test pulse | Expected 150 ms, measured approximately 150.07 ms after muxing and decoding. |
| Offline neural export | Verified 24 × 16 to 48 × 32 pixel photo reconstruction and a three-frame 64 × 32 neural video export. These small test workloads establish correctness only. |

Regression cases also cover background motion consensus with an independently moving subject and verify that live stabilization records without viewfinder guide marks. Other cases cover source timing, absent ISO readings, settings recovery, tap selection, blank-scene abstention, project reload, scope allocation, reference proportions, cropping consistency, layer compositing, local audio, clip playback, storage errors, original retention, offline render queues, and synchronous capture release including a late microphone grant.

## Install and use

1. Open Lumora in Safari, select Share, then Add to Home Screen. Enable Open as Web App if offered.
2. For an existing installation, open it online and use Mine → Install app update when offered. Keep the installation and its local media in place.
3. Use Camera settings → Exposure intelligence for shutter, metering and AI levels. Choose High-speed original to request a direct recording.
4. Use Mine → Local model packs to install Photo Enhance. Use Gallery → Enhance resolution for a separate enhanced copy, or open a timeline and choose Project & export.
5. In Mine → Media projects, create or restore a timeline. Queue the render and choose Process queue. Keep Lumora in the foreground while rendering.

Pages currently serves main → /docs. Run npm ci, npm run build, install the Playwright Chromium and WebKit browsers, then run npm test. Commit the generated docs together with source. The Pages workflow also supports Actions-based hosting. Consult [the installation and deployment instructions](README.md), [the original studio report](STUDIO-REPORT.md), and [the optional model package](https://www.npmjs.com/package/@upscalerjs/default-model).

## Preview performance and offline download

Preview performance defaults to Auto. Under sustained frame pressure, Auto steps down the graded preview's resolution and redraw rate. Smooth starts with a 620-pixel long-edge budget and reduces live AI work. Full preview uses the high-detail budget. These settings do not change still capture or the requested dimensions of a video recording. The neutral viewfinder continues to use native video. Recording avoids submitting canvas draws during a pause or before the next encoder sample. Live stabilization runs its motion search in a worker with one pending frame, and ML guidance falls back to pixel analysis if the vision worker is unavailable. Active render jobs yield while the camera screen is open.

The camera loads the recorder and photo editor when needed. The gallery thumbnail queries the latest non-deleted date through an IndexedDB index. The database upgrade retains existing gallery items and IDs.

The service worker stores the complete app shell including the optional editing and recording code that loads on demand. **Mine → Check offline download** verifies the local cache and repairs missing files if the phone is online. Optional model packs have separate caches and download on demand. The camera and the built-in tools can work offline after the shell is cached.

In a 5.2-second desktop Chromium run with an identical graded scene, phone-sized viewport and synthetic callback jitter, canvas height changes fell from 74 to 3. The production camera entry bundle fell from approximately 147 kB to 96 kB before compression. These measurements cover browser work and startup code size. Performance on a physical iPhone 13 Pro Max remains unmeasured.

## Extended Night capture

Choose Night from the camera mode menu, then open Camera settings and select **Night duration**. The longest choices are 30 seconds, 1 minute and 5 minutes. Keep Lumora visible and use a tripod or solid surface for these durations. A supported screen wake lock keeps the display awake during capture. If iOS backgrounds the app, capture stops and Lumora releases the camera. Tap the shutter during an active capture to finish early.

Night uses the available camera stream to collect short frames over the selected interval. The worker uses reference-relative patch consensus to correct small camera shifts and rotations. Longer captures search a larger range, sample more frames and require stricter agreement. Frames with weak alignment or reduced detail are discarded, and the stack limits changes from moving objects. Pixel values are combined in linear light before gently lifting dark tones. Gallery metadata records the selected duration, actual elapsed time and number of attempted and retained frames. Only the final photo is saved. The five-minute setting does not request a five-minute physical shutter exposure.

Stabilization can compensate for small movement between usable frames. Blur already present within a source frame, substantial camera movement and subject motion still reduce the usable material. The worker bounds its memory use and uses one in-flight frame. The synthetic alignment test verifies translation, rotation and unrelated-frame rejection, while the browser test verifies a full three-second capture, persistent five-minute selection and early finish. Quality on physical iPhone hardware remains unverified.

## Lens presets, suggested frames and lossless capture

**Lenses** opens a catalog of 16 magnification presets from 0.5× to 20×. Sub-1× entries only appear if the active camera advertises that zoom range. If the browser exposes several camera inputs, the picker offers their device labels. The panel reports current crop megapixels and separates track zoom from digital crop. Digital zoom discards sensor coverage. **Tele detail** uses a brief aligned stack and restrained sharpening. **AI auto filler** offers optional reconstruction for strong crops and other photographs.

Capture modes are grouped into Photo, Low light and action, and Video. Landscape and Street use their respective photographic looks. Action selects the sharpest of five frames. Low light and Blue hour use the local aligned stack. Cinematic slow motion requests at least 60 FPS, requires a negotiated rate of at least 48 FPS, and encodes the retained frames at 24 FPS using timed AVC or WebM encoding, depending on browser capability. The device's negotiated and observed rates determine the actual slow-down available.

In Photo, enable **AI Compose**. The rectangles preview suggested crops around the measured focal point. **Use suggested frame** applies the highlighted crop without adjusting hardware zoom and enables stabilized capture. The alignment marks remain visible for manual camera positioning and stay out of the saved photo.

**AI auto filler** uses the optional local Photo Enhance pack. Fast, Balanced, High and Maximum change inference input size, refresh cadence and reconstruction strength. The live inset uses one bounded worker task at a time and reduces activity under preview load. Capture runs the trained RDN model at a larger budget and saves the requested reconstruction alongside the camera source. It estimates textures. Features inferred on distant objects should not be treated as verified detail.

**Through window** uses adaptive single-frame analysis to estimate a local haze veil and reduce bright, low-saturation glare. It uses a separate worker when available and preserves the original. Strong reflections, fully clipped highlights and opaque condensation can hide details beyond recovery.

**Camera settings → Full resolution lossless PNG** saves losslessly encoded PNG at the dimensions available from the selected camera source and framing. Standard Photo uses the browser's still capture if exposed and otherwise uses the active stream dimensions. Zoom, stabilized capture and computational modes can use a cropped or lower-resolution source. The embedded original retains the camera-provided file or a lossless full-frame copy of the available source. Gallery can export the original separately and uses PNG for edited photo exports when the lossless preference is selected. PNG does not turn JPEG camera sources into RAW sensor data.

## Square portraits and studio lighting

**Square portrait** locks the viewfinder and saved image to 1:1. **Portrait** uses the current photo aspect. Both modes offer five software lighting styles, intensity, warmth, adjustable background blur, background dimming and a replacement background. Softbox and spotlight effects render inside the segmented foreground. The original is preserved, and the lossless setting applies to the processed portrait.

**Subject focus** uses the local portrait segmentation mask to locate the upper part of the subject. Tap mode places a guide at the chosen position. Subject assist requests that the browser move the focus point where supported. Manual mode exposes the available hardware focus controls. If the browser does not expose separate focus points or distance, camera autofocus remains available. The app does not simulate a physical focus-distance change. The portrait model loads on demand, and the lighting and blur are applied at capture to keep preview responsive.

Browser validation covered a square PNG capture using trained segmentation, the selected softbox and blur settings, and original retention. Synthetic mask tests confirmed subject targeting and that software lighting preserves the transparent background around the subject.

## Responsive AI Compose

Photo composition now uses a small, fast tracking sample around the current subject. Optional semantic inference keeps its slower schedule. Exposure decisions and monitoring scopes update independently. The guide holds its chosen thirds point through small movements and allows brief tracking gaps before clearing. Target and crop outlines render in viewfinder-relative SVG, with a short transform transition for the target. Zoom, aspect and crop changes invalidate pending suggestions. Applying the crop uses the geometry that produced the visible rectangle, and the shutter retains the stabilized capture option.

In a desktop Chromium run against the prior Pages release with the same virtual camera, the first crop recommendation appeared in approximately 207 ms, down from 937 ms. Automated tests covered moving-subject tracking, exact crop geometry, thirds hysteresis, and rejection of a stale suggestion after zoom. A physical iPhone performance comparison remains unverified.
