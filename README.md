# Lumora

Lumora Studio is an installable local camera and editor. The iPhone PWA opens directly to the camera, uses browser camera capabilities and stores captures in the existing Lumora gallery. The repository also contains the separate native SwiftUI application.

## Install on iPhone

1. Open [Lumora Studio](https://evaxle.github.io/lumora/) in Safari.
2. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown and tap Add.
3. Launch Lumora, tap Enable camera and allow camera access. Enable Record microphone in Camera settings when you want audio.
4. Open the app online once to install the offline shell. To use ML offline, enable object recognition and open Portrait while online. Wait for the models to finish loading before disconnecting.

The center toolbar button enables AI Compose. Tap a subject to override the initial target. The left toolbar button opens monitoring, and the right opens framing. Tap the current camera mode beside the shutter to change modes. Mine shows the capabilities reported by the last active camera. Export important captures from Gallery through Share or Files.

## Deploy through GitHub Pages

Open [repository Pages settings](https://github.com/Evaxle/lumora/settings/pages) and select GitHub Actions as the build source. Push to main or run Publish Lumora Studio from [Actions](https://github.com/Evaxle/lumora/actions/workflows/pages.yml). The workflow installs locked dependencies, type-checks, builds, tests and publishes docs at the project URL. The committed docs directory also supports an existing main → /docs branch deployment.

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

- [Implementation and verification report](STUDIO-REPORT.md)
- [PWA source](web/src)
- [Production Pages files](docs)
- [Browser regression tests](tests)
- [Native SwiftUI source](Lumora)
- [Native build and signing instructions](NATIVE-README.md)
