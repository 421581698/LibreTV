# Cinema Engine V3.0.10 — combined AV / Universal Cast / player chrome

## Implemented in this batch
- Single iPad-only watch experience; preserve classic /watch, metadata, source/episode selection, ArtPlayer ownership, real video buffer, and current HLS quality-lock controls.
- Correct top-right more button with exactly two plain-text items: 线路 / 播放设置. Underlying diagnostics remain available through 播放设置 rather than a bottom diagnostic button.
- Remove duplicate bottom source and diagnostics controls; right-side in-video quality and Dolby panels use a gradient instead of a detached card; keep bottom subtitle, rate and fullscreen actions.
- Unified feature-gating API: AirPlay is native picker on supporting Safari, Remote Playback is browser-managed. Google Cast needs verified SDK/framework and DLNA a verified LAN bridge. Neither is fabricated from an HTTP browser scan; Miracast unsupported.
- HEVC / AV1 / AC-3 / EC-3 probes report browser declarations, decoded geometry separately, and Dolby actual output as unverified. Reuse existing Dolby parser/evidence pipeline, do not claim that metadata detection proves Dolby hardware output.
- Session and device actions require a real attached transport; disconnect invalidates late completions.

## Remaining acceptance gates
Actual Google Cast SDK integration, verified DLNA bridge, true device discovery and volume control, full Dolby Vision/Atmos playback output, genuine multiple codec/audio/subtitle hardware, and physical iPad Safari are not complete solely through these patches. Protected streams and proprietary codec processing remain device/API-dependent.

Never merge PR #99, modify main or production; no fake Dolby badge, TV devices, QR or app installation.


## Browser Google Cast implementation (opt-in)
- An explicit button loads Google's official CAF sender SDK from gstatic only on request. User subsequently presses Select Device to create a CastSession and load the actual public HLS/MP4/WebM media into the Default Media Receiver. No extra TV app is needed on a compatible Google Cast receiver.
- Direct media URL is rejected unless public HTTPS, supported format, no private network host, no URL credentials or known secret query key. No blind proxy, credential transfer, or arbitrary LAN probing. A protected CMS/registry URL is therefore not automatically castable.
- RemotePlayerController drives verified session play/pause, seek and volume, with endCurrentSession disconnect. A loaded session is required before a connected label is shown; the name is obtained from actual SDK session data.
- AirPlay still uses the browser's native media picker, not a fake in-app device list. Google Cast opt-in on non-AirPlay browsers uses a temporary compact UI, pending the user's final cast-panel visual decision.

## Playback policy closure
- "播放设置" opens the existing advanced user settings, not developer diagnostics. The Dolby card labels now distinguish confirmed source declarations from Cinema SDR/PCM/HRTF enhancements. The HRTF implementation is explicitly non-Atmos.
- Strict manual tier: native HLS 1080/4K cannot be pinned and now pauses instead of continuing silently in a lower rendition; single-file decode must match requested height or pause. Auto is the only path allowed to use ABR.
- Google Cast security policy additionally rejects private 172.16–31/12 and shared 100.64/10 literal addresses.
