# Lumora

Lumora is a native iOS camera project and an installable browser camera companion.

## Web edition

Enable GitHub Pages under Settings → Pages → Deploy from a branch → main → /docs → Save. The published URL is https://evaxle.github.io/lumora/ . On iPhone, open it in Safari, tap Share, Add to Home Screen, and Add. Allow camera access.

The PWA features local photo/video capture, supported camera settings, film-inspired photo effects, digital zoom/cropping, timer, histogram, brightness analysis, gallery, local editing, and media export. All processing happens locally; the app shell is cached after the first online visit. Browser storage may be cleared by iOS; export important media.

The web edition is a separate implementation, not a direct Swift port. Native RAW, ProRAW, ProRes, Apple Log, manual ISO/shutter, native Vision, frame stacking, true lens switching, and other native features are not reproduced. Video captures the raw camera stream without photo effects. Actual video resolution and fps depend on browser support.

## Native edition

The SwiftUI source is checked in under `Lumora/`. Requires iOS 17 or later and a compatible Xcode installation. Run `brew install xcodegen`, restore the app icon using the command in the build workflow, then run `xcodegen generate` and open Lumora.xcodeproj.

GitHub Actions builds an unsigned IPA from native source changes or manual dispatch. Signing and sideloading are required.

## Repository layout

- `Lumora/`: native application source and assets
- `Branding/`: native icon source
- `docs/`: standalone GitHub Pages PWA
- `project.yml`: XcodeGen configuration
- `NATIVE-README.md`: original native feature documentation
- `.github/workflows/build.yml`: native build pipeline

[Build status](https://github.com/Evaxle/lumora/actions) · [Releases](https://github.com/Evaxle/lumora/releases)
