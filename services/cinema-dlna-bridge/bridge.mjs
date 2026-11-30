/**
 * Cinema Stage 09 — optional local DLNA/UPnP MediaRenderer service.
 *
 * Strong secret required, loopback listener only. SSDP/UPnP stay on the user's
 * explicitly operated LAN host; TV does not need an extra installed app.
 * A separately managed authenticated HTTPS reverse proxy is required for
 * the hosted iPad Preview gateway to reach this sidecar.
 */
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

const registered = new Map();
const MAX_BYTES = 65536;
const DEVICE_LIFETIME_MS = 300000;
const idPattern = /^[a-zA-Z0-9_-]{1,96}$/;

export function isPrivateLanIp(ip) {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}
export function safeUpnpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && !url.username && !url.password &&
      !url.hash && isPrivateLanIp(url.hostname) ? url : null;
  } catch { return null; }
}
function tag(xml, name) {
  return new RegExp('<(?:[\\w-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?' +
    name + '\\s*>', 'i').exec(xml)?.[1] ?? null;
}
function printable(value) {
  return String(value || '').replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120);
}
export function parseRendererDescription(xml, location) {
  const base = safeUpnpUrl(location);
  if (!base || typeof xml !== 'string' || Buffer.byteLength(xml, 'utf8') > MAX_BYTES ||
    !/urn:schemas-upnp-org:device:MediaRenderer:\d+/i.test(xml)) return null;
  const paths = {};
  for (const [, block] of xml.matchAll(/<service(?:\s[^>]*)?>([\s\S]*?)<\/service\s*>/gi)) {
    const serviceType = tag(block, 'serviceType');
    const path = tag(block, 'controlURL');
    const match = /^(urn:schemas-upnp-org:service:(AVTransport|RenderingControl):[1-9]\d*)$/i.exec(serviceType || '');
    if (!match || !path) continue;
    let url;
    try { url = safeUpnpUrl(new URL(path, base).href); } catch { return null; }
    if (!url || url.origin !== base.origin) return null;
    paths[match[2].toLowerCase()] = { url: url.href, serviceType: match[1] };
  }
  if (!paths.avtransport) return null;
  return {
    id: createHash('sha256').update(base.origin + paths.avtransport.url).digest('hex').slice(0, 32),
    name: printable(tag(xml, 'friendlyName')) || 'DLNA Renderer',
    manufacturer: printable(tag(xml, 'manufacturer')),
    av: paths.avtransport,
    rendering: paths.renderingcontrol || null,
  };
}
function header(raw, key) {
  const line = raw.split(/\r?\n/).find(x => x.split(':', 1)[0].trim().toLowerCase() === key);
  return line ? line.slice(line.indexOf(':') + 1).trim() : null;
}
async function boundedBody(response) {
  if (!response.ok || !response.body) throw Error('UPnP request rejected');
  const headerLength = response.headers.get('content-length');
  if (headerLength && Number(headerLength) > MAX_BYTES) throw Error('UPnP reply too large');
  const reader = response.body.getReader();
  const blocks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) throw Error('UPnP reply too large');
      blocks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let cursor = 0;
  for (const block of blocks) { bytes.set(block, cursor); cursor += block.byteLength; }
  return new TextDecoder().decode(bytes);
}
async function discoverLan() {
  const locations = new Set();
  const udp = createSocket('udp4');
  await new Promise(resolve => {
    let finished = false;
    const finish = () => { if (finished) return; finished = true; udp.close(); resolve(); };
    udp.on('error', finish);
    udp.on('message', (packet, remote) => {
      if (!/^HTTP\/1\.[01] 200/i.test(packet.toString('utf8'))) return;
      const location = header(packet.toString('utf8'), 'location');
      const parsed = location ? safeUpnpUrl(location) : null;
      // SSDP LOCATION must belong to the actual replying private-LAN device.
      if (parsed && parsed.hostname === remote.address && locations.size < 24) locations.add(parsed.href);
    });
    udp.bind(0, () => {
      udp.send(Buffer.from([
        'M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900',
        'MAN: "ssdp:discover"', 'MX: 2',
        'ST: urn:schemas-upnp-org:device:MediaRenderer:1', '', '',
      ].join('\r\n')), 1900, '239.255.255.250', error => { if (error) finish(); });
    });
    setTimeout(finish, 2400);
  });
  // Concurrent bounded probes prevent one unresponsive TV from blocking all
  // discovery beyond the HTTPS gateway's ten-second request deadline.
  const descriptions = await Promise.all([...locations].map(async location => {
    try {
      const response = await fetch(location, {
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      return parseRendererDescription(await boundedBody(response), location);
    } catch { return null; }
  }));
  const devices = new Map();
  for (const [id, entry] of registered) {
    if (entry.expires < Date.now()) registered.delete(id);
  }
  for (const descriptor of descriptions) {
    if (!descriptor) continue;
    registered.set(descriptor.id, { ...descriptor, expires: Date.now() + DEVICE_LIFETIME_MS });
    devices.set(descriptor.id, { id: descriptor.id, name: descriptor.name, manufacturer: descriptor.manufacturer });
  }
  return [...devices.values()];
}
function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
async function soap(service, action, args = {}) {
  if (!service) throw Error('Unsupported UPnP service');
  const parameters = Object.entries(args)
    .map(([key, value]) => '<' + key + '>' + escapeXml(value) + '</' + key + '>').join('');
  const xml = '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
    's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    '<s:Body><u:' + action + ' xmlns:u="' + escapeXml(service.serviceType) + '">' +
    parameters + '</u:' + action + '></s:Body></s:Envelope>';
  return boundedBody(await fetch(service.url, {
    method: 'POST', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'text/xml; charset="utf-8"',
      SOAPACTION: '"' + service.serviceType + '#' + action + '"' },
    body: xml,
  }));
}
/** A standards-compliant DIDL-Lite item helps strict MediaRenderers accept media. */
export function buildDlnaMediaMetadata(url, mimeType) {
  if (!safeTvMedia(url, mimeType)) throw Error('DLNA metadata requires public direct media');
  return '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
    '<item id="0" parentID="0" restricted="1">' +
    '<dc:title>LibreTV</dc:title><upnp:class>object.item.videoItem</upnp:class>' +
    '<res protocolInfo="http-get:*:' + mimeType + ':*">' + escapeXml(url) + '</res>' +
    '</item></DIDL-Lite>';
}
function timecode(seconds) {
  const value = Math.floor(seconds);
  return String(Math.floor(value / 3600)).padStart(2, '0') + ':' +
    String(Math.floor(value % 3600 / 60)).padStart(2, '0') + ':' +
    String(value % 60).padStart(2, '0');
}
function parseTime(value) {
  if (typeof value !== 'string') return null;
  const matched = /^(\d{1,3}):([0-5]\d):([0-5]\d)(?:\.\d+)?$/.exec(value.trim());
  return matched ? Number(matched[1]) * 3600 + Number(matched[2]) * 60 + Number(matched[3]) : null;
}
function within(n, max) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max;
}
/** Only public direct media, never a private host, signed URL or internal proxy. */
export function safeTvMedia(input, mime) {
  if (typeof input !== 'string' || input.length > 4096 || !input.startsWith('https://')) return false;
  try {
    const url = new URL(input);
    if (url.port || url.username || url.password || url.hash ||
      !url.hostname.includes('.') || isIP(url.hostname) ||
      /(?:^|\.)localhost$|(?:^|\.)local$|(?:^|\.)internal$/i.test(url.hostname)) return false;
    for (const name of url.searchParams.keys()) {
      if (/(?:token|key|auth|secret|pass|signature|sig|credential|jwt|session|cookie)/i.test(name)) return false;
    }
    const target = /\.m3u8$/i.test(url.pathname) ? 'application/x-mpegURL' :
      /\.mp4$/i.test(url.pathname) ? 'video/mp4' :
      /\.webm$/i.test(url.pathname) ? 'video/webm' : null;
    return target !== null && target === mime;
  } catch { return false; }
}
async function receiverStatus(device) {
  // If the receiver fails the mandatory transport probe, do not claim a session.
  const transport = await soap(device.av, 'GetTransportInfo', { InstanceID: 0 });
  const [position, volume] = await Promise.all([
    soap(device.av, 'GetPositionInfo', { InstanceID: 0 }).catch(() => ''),
    device.rendering ? soap(device.rendering, 'GetVolume', { InstanceID: 0, Channel: 'Master' }).catch(() => '') : '',
  ]);
  const volumeText = tag(volume, 'CurrentVolume');
  return {
    connected: true, deviceId: device.id, playing: tag(transport, 'CurrentTransportState') === 'PLAYING',
    position: parseTime(tag(position, 'RelTime')),
    duration: parseTime(tag(position, 'TrackDuration')),
    volume: volumeText !== null && within(Number(volumeText), 100) ? Number(volumeText) / 100 : null,
  };
}
async function execute(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid command');
  if (input.action === 'discover') return discoverLan();
  if (typeof input.deviceId !== 'string' || !idPattern.test(input.deviceId)) throw Error('Invalid device ID');
  const device = registered.get(input.deviceId);
  if (!device || device.expires < Date.now()) throw Error('Device not discovered recently');
  // Active, successfully registered receiver sessions remain controllable beyond five minutes.
  device.expires = Date.now() + DEVICE_LIFETIME_MS;
  switch (input.action) {
    case 'status': return receiverStatus(device);
    case 'load':
      if (!safeTvMedia(input.url, input.mimeType) || !within(input.position, 864000) ||
        typeof input.autoplay !== 'boolean') throw Error('Invalid media');
      await soap(device.av, 'SetAVTransportURI', {
        InstanceID: 0, CurrentURI: input.url,
        CurrentURIMetaData: buildDlnaMediaMetadata(input.url, input.mimeType),
      });
      if (input.position > 0) await soap(device.av, 'Seek', {
        InstanceID: 0, Unit: 'REL_TIME', Target: timecode(input.position),
      });
      if (input.autoplay) await soap(device.av, 'Play', { InstanceID: 0, Speed: 1 });
      break;
    case 'play': await soap(device.av, 'Play', { InstanceID: 0, Speed: 1 }); break;
    case 'pause': await soap(device.av, 'Pause', { InstanceID: 0 }); break;
    case 'seek':
      if (!within(input.value, 864000)) throw Error('Invalid seek position');
      await soap(device.av, 'Seek', { InstanceID: 0, Unit: 'REL_TIME', Target: timecode(input.value) });
      break;
    case 'volume':
      if (!within(input.value, 1)) throw Error('Invalid volume');
      await soap(device.rendering, 'SetVolume', {
        InstanceID: 0, Channel: 'Master', DesiredVolume: Math.round(input.value * 100),
      });
      break;
    case 'disconnect':
      await soap(device.av, 'Stop', { InstanceID: 0 });
      registered.delete(device.id);
      return { connected: false, deviceId: null, playing: false,
        position: null, duration: null, volume: null };
    default: throw Error('Unsupported action');
  }
  return receiverStatus(device);
}
function authenticated(header, token) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const input = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return input.length === expected.length && timingSafeEqual(input, expected);
}
export function startBridge({
  token = process.env.CINEMA_DLNA_BRIDGE_TOKEN,
  port = Number(process.env.CINEMA_DLNA_BRIDGE_PORT || 48501),
} = {}) {
  if (typeof token !== 'string' || token.length < 32) throw Error('Strong bridge token required');
  if (!Number.isInteger(port) || (port !== 0 && port < 1024) || port > 65535) throw Error('Invalid port');
  const server = createServer(async (req, res) => {
    const send = (code, payload) => {
      if (res.writableEnded) return;
      res.writeHead(code, { 'Content-Type': 'application/json',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(payload));
    };
    if (req.url !== '/api/cinema/dlna' || req.method !== 'POST') return send(404, { error: 'Not found' });
    if (!authenticated(req.headers.authorization, token)) return send(401, { error: 'Unauthorized' });
    if (!req.headers['content-type']?.toLowerCase().startsWith('application/json'))
      return send(415, { error: 'JSON required' });
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk.toString('utf8');
        if (Buffer.byteLength(raw, 'utf8') > 4096) return send(413, { error: 'Request too large' });
      }
      return send(200, await execute(JSON.parse(raw)));
    } catch {
      return send(400, { error: 'DLNA command failed' });
    }
  });
  server.listen(port, '127.0.0.1');
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) startBridge();
