# Lumora

Lumora Studio is an installable local camera and editor. The iPhone PWA opens directly to the camera, uses browser camera capabilities and stores captures in the existing Lumora gallery. The repository also contains the separate native SwiftUI application.

## Install on iPhone

1. Open [Lumora Studio](https://evaxle.github.io/lumora/) in Safari.
2. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown and tap Add.
3. Launch Lumora, tap Enable camera and allow camera access. Enable Record microphone in Camera settings when you want audio.
4. Open the app online once to install the offline shell. To use ML offline, enable object recognition and open Portrait while online. Wait for the models to finish loading before disconnecting.

The center toolbar button enables AI Compose. Tap a subject to override the initial target. The left toolbar button opens monitoring, and the right opens framing. Tap the current camera mode beside the shutter to change modes. Mine shows the capabilities reported by the last active camera. Export important captures from Gallery through Share or Files.

## Deploy through GitHub Pages

The current site publishes from main → /docs. To reproduce that setup, open [repository Pages settings](https://github.com/Evaxle/lumora/settings/pages), select Deploy from a branch, choose main and /docs, then save. Commit the result of `npm run build` with source changes. The workflow rebuilds, runs the browser tests and checks the committed output.

For Actions-based hosting, select GitHub Actions in the same settings and run [Publish Lumora Studio](https://github.com/Evaxle/lumora/actions/workflows/pages.yml). The workflow detects the selected source and publishes its tested artifact when Actions owns deployment.

## Local development

Use Node 22 or later.

```sh
npm ci
npm run dev
```

For release verification, run the following from the repository root.

```sh
npx playwright install --with-deps chromium webkit
npm run build
npm test
```

The development server uses localhost. Use HTTPS to open a remotely hosted camera page on a phone. The service worker is enabled in the production build.

## Repository

- [Advanced studio features, privacy fixes, measurements and device limits](EXPANSION-REPORT.md)
- [Original implementation and verification report](STUDIO-REPORT.md)
- [PWA source](web/src)
- [Production Pages files](docs)
- [Browser regression tests](tests)
- [Native SwiftUI source](Lumora)
- [Native build and signing instructions](NATIVE-README.md)
