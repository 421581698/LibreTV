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

## Stage 08 unified implementation audit — 2026-11-30

**Single existing PR:** #99, branch `feature/libretv-ipad-edition-product`. This section describes actual repository changes, not a physical device certification.

### Evidence matrix

| Requirement | Engineering evidence / existing path | Gate |
| --- | --- | --- |
| Video H.264 / HEVC / AV1 / VP9 | `src/core/cinema/av/capabilities.ts` now probes all four via `HTMLMediaElement.canPlayType`, including alternative AV1/VP9 containers; actual decode remains browser/OS/device dependent | Browser declaration is **not** successful decoding; device/media smoke required |
| Audio AAC / AC-3 / E-AC-3 / FLAC / Opus | Same pure capability matrix; recognized AC-3/E-AC-3 HLS codecs retain existing native HLS priority | No promise of AC-3/E-AC-3 decoding or output on an unsupported platform |
| HDR10 / HDR10+ / HLG | Existing `src/lib/cinema-v51-hdr10plus.ts`, HDR/P010/WebGPU and native HLS paths; Stage 08 matrix marks all physical output **unverified** | Authenticated media + hardware measurements still required |
| Dolby Vision | Existing signed RPU analysis, source-bound PTS and native HLS; never infer screen output from RPU metadata | Licensed/authorized full media and real supported display required |
| Dolby Atmos | Existing verified-codec hints and optional HRTF DSP (explicitly non-Atmos) | Object decoding, bitstream and speaker output **unverified** |
| Dolby Audio | Existing AC-3/E-AC-3 recognition and actual HLS audio rendition selection | Actual output still needs device evidence |
| Quality Auto/manual | Existing `src/lib/player-quality.ts` strict fixed 1080/4K, pause on unavailable tier; Auto permits ABR | Real decoded resolution, midstream fallback and native HLS lock require device tests |
| Audio tracks | Existing `src/lib/hls-audio-track-control.ts` and `PlayerShell` HLS event-driven selection/rollback | Real multitrack HLS/media cases required |
| SRT/VTT/ASS/SSA subtitles | `src/core/cinema/av/subtitle-compatibility.ts` routes formats to original player paths and bounds native `textTracks` enumeration; `PlayerShell` uses the bounded enumerator | This is **not** a new SRT converter or ASS renderer; actual external subtitle import and visual cases remain unverified |
| Compatibility | New pure `inspectCinemaBrowserCapabilities` gracefully handles absent/misbehaving browser signals and never upgrades declarations to output proof | Real Safari/iPad/browser matrix, protected media/DRM and external codecs not certified |

New tests live in `src/core/cinema/av/capabilities.test.ts` and `subtitle-compatibility.test.ts`. They explicitly assert unsupported and unknown cases plus fail-closed HDR/Dolby evidence.

### Non-negotiable constraints and remaining work

- All Stage 08 code is iPad-path-oriented or pure shared utilities. No new decoder is bundled and no proprietary Dolby codec is downloaded or emulated.
- Actual decode success requires real frame/audio playback evidence, not `canPlayType`; no physical Dolby Vision, HDR10+, Atmos or Dolby Audio output is claimed.
- Existing audio/visual DSP is **Cinema HRTF/PCM**, not Atmos object decoding.
- External SRT conversion and ASS/SSA styling are delegated to the existing playback engine; the Stage 08 subtitle addition only implements conservative format routing and native track enumeration.
- CI for the latest commit must complete successfully; past workflow success is not valid acceptance for this new HEAD.
- Remaining gates: CI and browser integration; authored media covering the complete codec matrix; real iPad Safari decoding, HDR, audio routing, quality pinning and subtitle rendering; physical Dolby/Atmos measurements where hardware/licenses permit.
- Keep PR #99 Draft, no merge, no main/production changes and no additional PR or branch.

