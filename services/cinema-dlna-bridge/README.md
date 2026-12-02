# Cinema Stage 09 — DLNA / UPnP LAN Bridge

**Status: implemented in the PR #99 branch, deployment and real-TV acceptance NOT performed.**

The Safari browser cannot send SSDP multicast packets or control arbitrary UPnP devices. The optional Node.js sidecar performs SSDP discovery and UPnP SOAP on a separately authorized machine on the television's LAN. No TV application is required.

## Components

- `services/cinema-dlna-bridge/bridge.mjs` — real SSDP M-SEARCH, private-LAN MediaRenderer description checks, AVTransport and RenderingControl SOAP, and a bearer-protected loopback HTTP server.
- `src/app/api/cinema/dlna/route.ts` — a default-disabled, fixed-upstream HTTPS gateway; only forwards validated commands. Never accepts a dynamic endpoint from the browser.
- `src/core/cinema/cast/dlna-bridge.ts` — same-origin iPad client with bounded responses, no private-media URL forwarding and ephemeral user authorization.
- `src/components/ipad-edition/CinemaCastPicker.tsx` — opens real AirPlay, Google Cast or DLNA choices; the DLNA TV list is only populated by actual bridge discovery.
- `bridge.test.mjs`, `src/core/cinema/cast/dlna-bridge.test.ts` — transport security, discovery parsing, state and control contract tests.

## Separate operator authorization and setup

The bridge is **off by default**. It has not been enabled in Preview or production. An authorized operator must first review the LAN exposure, HTTPS gateway and authentic device access.

1. On an authorized LAN machine, set a random 32+ character `CINEMA_DLNA_BRIDGE_TOKEN` privately, then start `node services/cinema-dlna-bridge/bridge.mjs`. It binds **127.0.0.1:48501** by default.
2. Put an operator-managed TLS reverse proxy in front of the loopback port. The proxy must not make the bearer-protected API publicly callable by unauthenticated users. Do **not** directly expose the Node HTTP listener to the internet.
3. For the **isolated iPad Preview backend only**, configure `CINEMA_DLNA_ENABLED=true`, `CINEMA_DLNA_BRIDGE_URL=https://OPERATOR_APPROVED_HOST/api/cinema/dlna`, `CINEMA_DLNA_BRIDGE_TOKEN`, and an **independent**, randomly generated 32+ character `CINEMA_DLNA_USER_ACCESS_KEY`. None belongs in the repository or public client environment variables.
4. In the iPad Cinema投屏面板, the authorized person enters only the separate user access key for the current session. The value is held in component memory, not localStorage. The browser communicates only with its own HTTPS origin.
5. Choose `验证并发现 DLNA 电视`, then select a real discovered TV. Supported actions include Play, Pause, Seek, Volume, Stop and receiver-state polling. Reconnect is user-initiated; an episode/source change never silently forwards a new media URL.

An available bridge does not guarantee all TVs support HLS, WEBM, MP4, specific codecs or a given URI. Only public, direct, non-credentialed HTTPS media may be sent. The device's UPnP acceptance is separate from observed decoded video.

## Test and security gate

Run `node --test services/cinema-dlna-bridge/bridge.test.mjs`; the iPad Edition Verify workflow runs the same command. The general build and Playwright Preview CI are separate checks.

**Before stage seal:** real authorized LAN host; real SSDP MediaRenderer and SOAP responses; true iPad Safari; playback, pause, seek, volume, source change, lost connection and manual reconnection; independent AirPlay and Chromecast hardware acceptance. Any failed capability must stay disabled without a fabricated device list.

**Boundaries:** PR #99 stays Draft. Do not modify `main`, production, credentials or live network exposure without separate explicit authorization. Miracast remains a future capability, not delivered.
