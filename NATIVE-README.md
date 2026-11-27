# Lumora

Lumora is a camera app for iPhone that I wanted to feel like a real pro camera. It started from a short clip of an "AI Compose" camera, and grew from there into manual controls, film looks, and pretty much every photo and video format the iPhone lets other apps use.

It's plain Swift: SwiftUI, AVFoundation, Core Image, Vision and Metal. There are no third-party libraries, no ads, no accounts, and nothing goes over the network. Everything happens on the phone.

## What it does

### AI Compose
This is the part copied from the reference video.

- You get a field of little sparkles and "AI is analyzing, please hold still" while the app looks at the scene. It works out what kind of scene it is, where the subject is, whether there are faces, and where the horizon sits.
- Then it asks you to "aim at the colored ring". A dotted line runs from a crosshair to a ring that sticks to the scene. Line them up and your subject ends up on a rule-of-thirds point.
- If the subject is small, a glowing box shows a tighter framing, and a Zoom In More button zooms there smoothly.
- Last, a card explains what it saw, something like "Bright outdoor landscape, recommended filter F 160C, cool tones bring out the blue sky and water." It switches to that film look for you, and one tap puts your old look back.
- A Compose / Quality switch flips between framing tips and live feedback about blown highlights, crushed shadows, high ISO, shaky hands and a tilted horizon.

### Modes
Photo, Portrait, Night, Long Exposure, Video, Cinema, Slo-Mo and Time-lapse.

Night and Long Exposure work by stacking lots of frames. Long Exposure has three styles: silky motion, light trails, and an aligned night stack.

### Photos
- HEIF, JPEG (you pick the quality), PNG, TIFF, RAW (DNG), RAW+HEIF, Apple ProRAW and ProRAW+HEIF.
- 8, 12 or 24 MP, or the sensor's maximum, which is 48 MP on newer iPhones.
- Speed, balanced or quality processing, and Live Photos.
- Burst (hold the shutter), 3- or 5-shot exposure brackets that can be merged into an HDR photo, and an interval timer.
- A 3, 5 or 10 second self-timer, flash and torch, front-camera mirroring, location tagging, and a shutter-sound mute on iOS 18 and later where it's allowed.
- Crop to 4:3, 1:1, 5:4, 3:2, 16:9, 1.85:1, 2:1, 2.39:1 or 65:24, and de-squeeze anamorphic lenses at 1.33×, 1.55×, 1.8× or 2×.

### Video
- Whatever resolutions and frame rates your camera offers: 720p, 1080p, 4K and the 4:3 formats, at 24, 25, 30, 48, 50, 60, 100, 120, 200 or 240 fps. That includes 1080p at 240 fps and 4K at 60 fps, and 4K at 120 fps on the newer Pro models.
- HEVC, H.264, and every flavor of ProRes your phone supports.
- Standard color, Display P3, 10-bit HDR (HLG), Apple Log and Apple Log 2.
- Bitrate settings from Low to Extreme, with an estimate of Mbps and gigabytes per minute.
- Slo-mo can be saved at full frame rate for editing later, or slowed down to 24, 25, 30 or 60 fps so it plays slow everywhere.
- Time-lapse with a shot every quarter second up to every 30 seconds.
- Pause and resume a recording, and grab a still photo while you film.
- Stabilization from off up to Action mode.
- Apple's Cinematic depth-of-field video with an adjustable fake aperture, on iOS 26 and phones that support it.
- AAC or PCM audio, a stereo mic, and wind-noise reduction on iOS 18 and later.
- Film looks, grain, the date stamp and letterbox bars can be recorded into normal (non-HDR) video. Log footage can be recorded already converted to normal color.

### Manual controls
- Auto, shutter priority, ISO priority and full manual. In the two priority modes the app keeps adjusting the other setting for you.
- ISO and shutter dials. For video you can use shutter angle instead of speed. AutoMotion holds a 180° shutter and tells you how strong an ND filter you need when it's too bright.
- Exposure compensation, a meter in manual mode, exposure lock, and a cap on auto ISO.
- White balance presets, a Kelvin dial from 2000 to 10000 K, a tint dial, and gray-card white balance.
- A manual focus dial from macro to infinity, focus lock, and rack focus between two points you set, at the speed you choose.
- Tap to focus, long-press to lock, drag up or down after tapping to change brightness, and double-tap to reset.
- Pinch to zoom, tap the zoom presets, or long-press the zoom bar for a fine zoom wheel.
- Pick any lens yourself, or stop the phone from switching lenses on its own.

### Monitoring
- Grids: thirds, golden ratio, golden spiral, 4×4, diagonals, center cross and rabatment.
- A horizon level that taps you when it's level.
- Histogram, RGB histogram, waveform, RGB parade and vectorscope.
- Zebras, false color, focus peaking in five colors, and a focus loupe.
- Audio meters, a recording timer, and warnings when the phone gets hot.

### Film looks
- 27 built-in looks across color negative, slide, cinema, creative and black and white. A few examples: F 160C, G 200, P 400, V 50, C 500T, C 800T, Chrome, Mono 400 and Noir.
- You can import your own `.cube` LUTs, including LUTs made for Apple Log.
- Sliders for look strength, grain and grain size, halation, bloom and vignette.
- An orange retro date stamp like the one in the video, in five date styles and four colors.

### Gallery and editor
- Upscale photos 1.5×, 2×, 3× or 4×, with optional noise cleanup and sharpening.
- Upscale videos to 1080p, 4K or 8K, change speed from 0.25× to 4×, put a film look on an existing clip, or save a frame as a photo.
- Basic edits: exposure, contrast, saturation, warmth, tint, highlights, shadows, clarity, sharpness and noise reduction.
- Crop, straighten, portrait background blur, date stamp, photo info, share and delete.
- Your original is never touched. Edits are saved as a new copy.

### Other bits
- The volume buttons and the Camera Control button take pictures. On iPhone 16 and later, Camera Control can also change zoom, exposure and the film look.
- Center Stage and Apple's video effects panel.
- Eight ready-made presets, and you can save your own.
- The Mine tab lists exactly what your camera supports.

## Getting it on your iPhone for free

All you need is a free GitHub account and a free Apple ID. GitHub builds the app on its own Macs, so you don't need one.

### 1. Build it on GitHub
Every push to this repository starts the **Build Lumora IPA** workflow under the **Actions** tab. It takes roughly 10 to 20 minutes, and it's free because the repository is public.

When it finishes, open **Releases** and download `Lumora.ipa`. If a build fails, the run has a `build-log` file that shows what went wrong.

### 2. Install it with your Apple ID
Pick whichever of these suits you.

**SideStore** is the best long-term option because it refreshes on the phone.
1. On the iPhone, turn on Settings → Privacy & Security → Developer Mode, then restart.
2. You'll need a computer this one time. On any Windows, Mac or Linux machine, install iloader (github.com/nab138/iloader), plug in the iPhone, sign in with your Apple ID and install SideStore.
3. On the iPhone, go to Settings → General → VPN & Device Management and trust your Apple ID.
4. Install LocalDevVPN from the App Store and turn it on, then open SideStore and sign in.
5. Download `Lumora.ipa` in Safari. In SideStore, go to My Apps, tap +, and choose the file.
6. Once a week, turn on LocalDevVPN and tap Refresh in SideStore. You won't need the computer again.

**Sideloadly** works from a Windows PC or a Mac. Install it from sideloadly.io, plug in the iPhone, drag `Lumora.ipa` in, sign in with your Apple ID and press Start. Then trust the profile and turn on Developer Mode as above. It can refresh the app over Wi-Fi.

**Xcode on a Mac** also works and costs nothing. Run `brew install xcodegen`, then `xcodegen generate` in this folder, and open `Lumora.xcodeproj`. Pick your personal team under Signing & Capabilities, change the bundle ID to something of your own, and run it on the phone.

With a free Apple ID, an app runs for 7 days before it needs refreshing. Your photos and settings stay put when you refresh. You can have 3 sideloaded apps at a time, and SideStore counts as one of them.

## Good to know
- You need iOS 17 or later.
- Some features depend on the phone:
  - ProRAW, ProRes, Apple Log and 4K at 120 fps need a Pro model.
  - Camera Control needs an iPhone 16 or later.
  - Cinematic video needs iOS 26 on a phone that supports it.
  - Stereo audio and wind reduction need iOS 18.
  Anything your phone can't do is hidden or falls back to something that works.
- Apple doesn't let other apps use its own Night mode or Photographic Styles, or take single exposures much longer than a second. That's why Night and Long Exposure stack frames.
- The "AI" is Apple's on-device Vision framework. Nothing is uploaded anywhere.
- Recordings that couldn't be saved to Photos, and any LUTs you import, show up in Files under On My iPhone → Lumora.

## Where things are
```
project.yml                  XcodeGen project file
.github/workflows/build.yml  The GitHub build that makes Lumora.ipa
Lumora/App                   App startup and the tab bar
Lumora/Camera                Capture, recording, photo processing, frame stacking
Lumora/Analysis              AI Compose, scene analysis, scopes
Lumora/Processing            Film looks, LUTs, effects, upscaling, video tools, saving
Lumora/UI                    Camera screen, overlays, controls, gallery, settings
Lumora/Models                Capture types and saved settings
Lumora/Support               Motion, location, haptics and other helpers
```
