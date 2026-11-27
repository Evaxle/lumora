# Lumora

Lumora is a native iOS camera project and an installable browser camera companion.

## Web edition

Enable GitHub Pages under Settings → Pages → Deploy from a branch → main → /docs → Save. The published URL is https://evaxle.github.io/lumora/ . On iPhone, open it in Safari, tap Share, Add to Home Screen, and Add. Allow camera access.

The PWA features local photo/video capture, supported camera settings, film-inspired photo effects, digital zoom/cropping, timer, histogram, brightness analysis, gallery, local editing, and media export. All processing happens locally; the app shell is cached after the first online visit. Browser storage may be cleared by iOS; export important media.

The web edition is a separate implementation, not a direct Swift port. Native RAW, ProRAW, ProRes, Apple Log, manual ISO/shutter, native Vision, frame stacking, true lens switching, and other native features are not reproduced. Video captures the raw camera stream without photo effects. Actual video resolution and fps depend on browser support.

## Native edition

Upload Lumora-source-full.zip (preferred) or Lumora-source.zip to the repository root using Add file → Upload files. The included Build Lumora IPA workflow imports the source, preserves the native README as NATIVE-README.md, and builds an unsigned IPA. The native workflow is restricted to changes to native source paths or manual dispatch so web-only changes do not start a macOS build. Native signing and sideloading are required.

The native archive has not yet been imported. The web edition does not require it.
