import { resolvePublicCastMedia, type PublicCastMedia } from './google-cast';

/**
 * DLNA cannot be discovered using browser SSDP. A separately authorized and
 * LAN-local service must do discovery + UPnP SOAP; browsers only speak to its
 * authenticated HTTPS API. This client never calls a TV/IP directly.
 *
 * It intentionally will not accept a bridge URL from arbitrary CMS media,
 * URL parameters, or an untrusted third-party host.
 */
export interface DlnaBridgeConfiguration {
  /** Must come from an independently authenticated, authorized service config. */
  readonly endpoint: string;
  readonly origin: string;
  readonly verified: boolean;
  /** User-supplied, per-session permission, never stored or sent to the TV. */
  readonly accessToken: string;
}
export interface DlnaDevice {
  id: string;
  name: string;
  manufacturer?: string;
}
export interface DlnaTransportState {
  connected: boolean;
  deviceId: string | null;
  playing: boolean;
  position: number | null;
  duration: number | null;
  volume: number | null;
}
export type DlnaAction = 'play' | 'pause' | 'seek' | 'volume' | 'disconnect';
export interface DlnaBridgeClient {
  discover(signal?: AbortSignal): Promise<DlnaDevice[]>;
  load(deviceId: string, media: PublicCastMedia, position: number, autoplay: boolean, signal?: AbortSignal): Promise<DlnaTransportState>;
  control(deviceId: string, action: DlnaAction, value?: number): Promise<DlnaTransportState>;
  status(deviceId: string): Promise<DlnaTransportState>;
}
export class DlnaBridgeError extends Error {
  constructor(message: string) { super(message); this.name = 'DlnaBridgeError'; }
}
const SAFE_ID = /^[a-zA-Z0-9_-]{1,96}$/;
const MAX_RESPONSE_BYTES = 64 * 1024;
const TIMEOUT_MS = 8000;

export function validateDlnaBridgeConfiguration(config: DlnaBridgeConfiguration): URL | null {
  if (!config.verified || typeof config.accessToken !== 'string' ||
    config.accessToken.length < 32 || config.accessToken.length > 256) return null;
  try {
    const endpoint = new URL(config.endpoint);
    const origin = new URL(config.origin);
    if (origin.protocol !== 'https:' || endpoint.protocol !== 'https:' ||
      origin.origin !== endpoint.origin || endpoint.username || endpoint.password ||
      endpoint.hash || endpoint.search || endpoint.port || endpoint.pathname !== '/api/cinema/dlna' ||
      !endpoint.hostname.includes('.') || origin.username || origin.password || origin.search || origin.hash) return null;
    return endpoint;
  } catch { return null; }
}

function readState(raw: unknown): DlnaTransportState {
  if (!raw || typeof raw !== 'object') throw new DlnaBridgeError('Invalid DLNA state');
  const value = raw as Record<string, unknown>;
  if (typeof value.connected !== 'boolean' ||
    (value.deviceId !== null && (typeof value.deviceId !== 'string' || !SAFE_ID.test(value.deviceId))) ||
    typeof value.playing !== 'boolean' ||
    (value.connected && value.deviceId === null) ||
    (!value.connected && (value.deviceId !== null || value.playing)))
    throw new DlnaBridgeError('Invalid DLNA state');
  const numberOrNull = (input: unknown, min: number, max: number): number | null => {
    if (input === null) return null;
    return typeof input === 'number' && Number.isFinite(input) && input >= min && input <= max ? input : null;
  };
  return {
    connected: value.connected, deviceId: value.deviceId as string | null,
    playing: value.playing,
    position: numberOrNull(value.position, 0, 86400 * 10),
    duration: numberOrNull(value.duration, 0, 86400 * 10),
    volume: numberOrNull(value.volume, 0, 1),
  };
}

export function createVerifiedDlnaBridge(
  config: DlnaBridgeConfiguration,
  fetcher: typeof fetch = fetch,
): DlnaBridgeClient | null {
  const endpoint = validateDlnaBridgeConfiguration(config);
  if (!endpoint) return null;
  async function request<T>(body: Record<string, unknown>, convert: (data: unknown) => T,
    signal?: AbortSignal): Promise<T> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    if (signal?.aborted) abort.abort();
    const onAbort = () => abort.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await fetcher(endpoint!.href, {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin',
        cache: 'no-store', redirect: 'error', signal: abort.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json',
          'X-Cinema-Dlna-Access': config.accessToken },
        body: JSON.stringify(body),
      });
      if (!response.ok || response.type === 'opaque') throw new DlnaBridgeError('DLNA bridge request rejected');
      const declaredHeader = response.headers.get('content-length');
      const declared = declaredHeader === null ? 0 : Number(declaredHeader);
      if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new DlnaBridgeError('DLNA bridge response too large');
      if (!response.body) throw new DlnaBridgeError('DLNA bridge returned no response body');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_RESPONSE_BYTES)
            throw new DlnaBridgeError('DLNA bridge response too large');
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      return convert(JSON.parse(new TextDecoder().decode(bytes)) as unknown);
    } catch (error) {
      if (error instanceof DlnaBridgeError) throw error;
      throw new DlnaBridgeError('DLNA bridge is unreachable or returned invalid data');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  const deviceState = (id: string) => (raw: unknown) => {
    const state = readState(raw);
    if (state.connected && state.deviceId !== id)
      throw new DlnaBridgeError('DLNA receiver identity changed unexpectedly');
    return state;
  };
  const validDevice = (id: string) => {
    if (!SAFE_ID.test(id)) throw new DlnaBridgeError('Invalid device identifier');
  };
  return {
    discover(signal) {
      return request({ action: 'discover' }, raw => {
        if (!Array.isArray(raw) || raw.length > 64) throw new DlnaBridgeError('Invalid DLNA device list');
        const ids = new Set<string>();
        return raw.map((item: unknown) => {
          if (!item || typeof item !== 'object') throw new DlnaBridgeError('Invalid DLNA device');
          const data = item as Record<string, unknown>;
          if (typeof data.id !== 'string' || !SAFE_ID.test(data.id) ||
            ids.has(data.id) || typeof data.name !== 'string' || !data.name.trim() ||
            data.name.length > 120) throw new DlnaBridgeError('Invalid DLNA device');
          ids.add(data.id);
          return { id: data.id, name: data.name, manufacturer:
            typeof data.manufacturer === 'string' ? data.manufacturer.slice(0, 120) : undefined };
        });
      }, signal);
    },
    load(deviceId, media, position, autoplay, signal) {
      if (!SAFE_ID.test(deviceId)) return Promise.reject(new DlnaBridgeError('Invalid device identifier'));
      const resolved = resolvePublicCastMedia(media.url);
      if (!resolved || media.mimeType !== resolved.mimeType ||
        !Number.isFinite(position) || position < 0 || position > 86400 * 10)
        return Promise.reject(new DlnaBridgeError('Unsafe or unsupported DLNA media'));
      return request({ action: 'load', deviceId, url: resolved.url,
        mimeType: resolved.mimeType, position, autoplay: Boolean(autoplay) }, deviceState(deviceId), signal);
    },
    control(deviceId, action, value) {
      validDevice(deviceId);
      if (!(['play', 'pause', 'seek', 'volume', 'disconnect'] as string[]).includes(action) ||
        ((action === 'seek' || action === 'volume') &&
          (typeof value !== 'number' || !Number.isFinite(value) ||
           value < 0 || value > (action === 'volume' ? 1 : 86400 * 10))))
        return Promise.reject(new DlnaBridgeError('Invalid DLNA remote command'));
      return request({ action, deviceId, ...(value === undefined ? {} : { value }) }, deviceState(deviceId));
    },
    status(deviceId) { validDevice(deviceId); return request({ action: 'status', deviceId }, deviceState(deviceId)); },
  };
}
