# Lumora Studio implementation report

## Camera and framing

The reference clip measures 512 × 1090. Its first half-second frame places the lateral viewfinder edges at approximately x = 15 and 497, and the top and bottom at y = 153 and 794. The interface uses the measured frame, shutter and toolbar positions, native safe-area insets, a black surround, compact destination capsule and a separate landscape control layout. A reduced silhouette extracted from that frame is included in the layout regression test. The app never displays the reference footage.

All fourteen named ratios plus custom framing use the same crop calculation for preview, still capture and video rendering. Crop position, custom saved ratios, frame surround, optical-adapter de-squeeze and independent photo/video preferences are available. Panorama and document rectification deliberately produce new output geometry. Digital zoom changes the crop. Camera zoom and device selection use reported capabilities. A camera can combine internal optical and digital operations without exposing their individual contributions.

Photo capture requests the largest reported still dimensions from ImageCapture and falls back to the current video frame. An optional original preserves the returned source. Photo and video renders exclude interface overlays. Supported exposure, white balance, focus, ISO, torch and still flash controls use camera APIs. Mine shows settings, capabilities and codec detection. Hardware changes undergo readback where the track exposes the resulting value.

## AI Compose

The default local analysis worker measures color, clipping, luminance, motion, contrast edges, saliency, symmetry and dominant near-horizontal edge directions. It provides scanning, tap selection, a smoothed target, an aim indicator, alignment animation, hysteresis, zoom guidance, suggested settings, a composition explanation and optional scores. Compose, Quality and Balanced weight measurements differently. Automatic zoom, grading and shutter are separately opt-in. The shutter requires stability, detail, exposure and the selected threshold, and rearms after composition changes.

Optional MediaPipe inference adds EfficientDet-Lite0 object boxes, EfficientNet-Lite0 image classifications and selfie segmentation. The runtime downloads public models and versioned WASM assets on demand. Capture pixels remain on the device. Supported worker environments benchmark delegates and run inference away from the preview. A main-thread path supports environments without the worker capabilities. The app displays load progress, selected execution path and latency. Pixel analysis continues when model downloads fail. Scene names and scores are estimates. Saliency, image classifications and segmented people do not provide metric depth or an exhaustive scene taxonomy.

## Capture and video

| Workflow | Implementation and boundaries |
| --- | --- |
| Photo, Pro Photo and Studio | Local capture, flash or torch when exposed, neutral profiles, hardware controls, center gray-card calibration, reference overlay, named session setups, reusable framing guides and session albums. Space can trigger the shutter from a paired keyboard. |
| Portrait and cinematic depth effect | Local person mask, adjustable software background softening, black or imported replacement background for stills and optional segmented blur for cinematic video. Hair-edge accuracy depends on the model. |
| Night, long exposure and light trails | Short-frame computational capture. Night registers small global translations and rejects poorly matching frames. Long exposure averages frames. Light trails use per-pixel lightening. Moving subjects and parallax can produce artifacts. |
| Burst, best frame, timer, macro and monochrome | Five-shot burst, sharpest-of-five selection, cancellable timed capture, edge peaking and monochrome processing. Camera selection determines available macro optics. |
| Bracket and HDR fusion | Hardware exposure compensation bracket. Exposure-weighted SDR fusion requires that control and a stable camera. |
| Panorama and document | Overlapping rightward captures, translation matching and feathered horizontal stitching. Bright-page detection and four-corner projective rectification for documents. Complex parallax or low-contrast paper can defeat these algorithms. |
| Video, Pro Video and Cinematic | Framed and optionally graded canvas capture, MP4/WebM negotiation, bitrate, source resolution/fps requests, custom output short edge, mic selection, dBFS meter, pause/resume, elapsed time and clip markers. Optional software stabilization trades field of view for correction. |
| Time-lapse and slow motion | WebCodecs H.264 and MP4 muxing when available. Time-lapse selects source frames at the requested interval. Slow motion requires a negotiated source rate of at least 48 fps and encodes delivered frames on a 30 fps timeline. Both modes are silent. |

Regular recording stores the requested fps, source settings and measured preview callback rate. The encoder can drop frames. The measured preview rate is distinct from a decoded file's exact frame cadence. OPFS can stage clip chunks, with an in-memory fallback and automatic finalization near capacity. Mine can recover finalized staging files left after an interrupted save. OS termination can lose an unfinished clip.

## Color, monitoring and editing

The WebGL 2 renderer applies a three-dimensional grading table, spatial processing and the selected crop. The Canvas 2D path provides the crop and color-table fallback. Spatial controls require WebGL. The app includes 22 film-inspired looks plus Original, intensity, favorites, import/export, live .cube LUTs with domain validation, exposure, contrast, highlights, shadows, whites, blacks, tint, temperature, RGB gains and curves, selective hue-band adjustments, vibrance, channel toning, vignette, simulated grain, bloom, halation, clarity, sharpening and noise controls. Presets are creative interpretations.

Monitoring includes thirds, golden subdivisions, spiral, crosshair, diagonal, symmetry, safe areas, device orientation level, luminance and RGB histograms, waveform, parade, vectorscope, peaking color, clipping, zebras and false color. Each scope and pixel overlay can be enabled individually. Active scopes share a compact row. Overlapping warnings prioritize false color and peaking. Preview processing uses display-sized buffers. Final still exports use the crop's source resolution.

The editor stores parameters alongside the captured file. It includes crop position, rotation, straightening, keystone correction, grading, LUTs, linear/radial/brush and person/background masks, comparison, in-session undo/redo, reset, copied adjustments, bulk application, output size and watermark. Double-clicking a grading slider in the editor restores its default. Reopen Edit to revise a saved recipe. Export produces the rendered version.

## Gallery, export and privacy

Existing version-one IndexedDB captures remain accessible. New entries retain thumbnails, source information, session, dimensions and available Compose information. The gallery supports date groups, favorites, albums, text search, sorting, pinch magnification and pan, previous/next and swipe navigation, inline video playback, multi-select, soft deletion, restore, permanent deletion and batch export. Results render in groups of 60. Blob handles and metadata are scanned for filtering. Very large libraries can take longer to open. Browser-managed storage can be evicted.

Share exports use the iOS share sheet when file sharing is available and download otherwise. Saving into Photos requires the user's share-sheet action. Original export preserves original bytes and any embedded metadata. Rendered output uses the browser encoder, actual MIME type and matching file extension. Optional JPEG camera EXIF copying is restricted to selected camera tags. A user can explicitly attach a location fix. No account, telemetry, advertising, cloud inference or backend is part of the app.

## Verification and open limits

Eight browser regression tests cover the release. The automated suite builds and tests the actual static output under a repository subpath. It covers reference-frame silhouette and control geometry, landscape layout, accepted and denied camera permission, off-center preview/export pixel agreement, original preservation, Compose target display, local editing, deletion/restore, video/audio recording, marker and pause/resume, decoded clip playback, legacy gallery records, low-storage handling and camera shutdown on navigation. Chromium tests use virtual devices. WebKit mobile-viewport tests cover gallery import/edit and reopening the shell and media when the origin is unavailable. The suite includes an explicit Chromium offline reload.

Additional manual browser checks exercised the actual portrait, detector and classifier model binaries. These checks establish that the graphs execute. They do not establish photographic accuracy across the requested scene categories.

A physical iPhone, Mobile Safari and a separately installed home-screen session were unavailable for this implementation. Remaining device checks include real lens identity and switching, supported flash/ISO/shutter, sustained thermal behavior, camera interruption by calls, high-fps delivery, microphone routing, actual share-to-Photos behavior and visual quality of depth masks and stacked images. Inspect Mine after opening the camera on each device.

WebGL supports imported camera-specific radial distortion and red/blue chromatic calibration using normalized k1, k2, redRadial and blueRadial coefficients. No factory lens calibration is supplied. The implementation has no genuine sensor RAW, Apple Log, ProRes or metric depth pipeline. Some requested refinements remain open, including a dedicated sky segmentation model, a full color-managed wide-gamut export workflow, and exhaustive real-device certification. The camera warrants physical-device qualification before reliance for an important shoot.
