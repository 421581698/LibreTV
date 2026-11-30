import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  isPrivateLanIp, safeUpnpUrl, parseRendererDescription, safeTvMedia, buildDlnaMediaMetadata, startBridge,
} from './bridge.mjs';

const rendererXml = '<?xml version="1.0"?>' +
  '<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>' +
  '<friendlyName>Living Room TV</friendlyName><manufacturer>Home TV</manufacturer>' +
  '<serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>' +
  '<controlURL>/upnp/av/control</controlURL></service>' +
  '<service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>' +
  '<controlURL>/upnp/render/control</controlURL></service></serviceList></device></root>';

test('discovery accepts only genuine RFC1918 IPv4 device descriptions', () => {
  assert.equal(isPrivateLanIp('192.168.1.20'), true);
  assert.equal(isPrivateLanIp('10.30.1.7'), true);
  assert.equal(isPrivateLanIp('172.16.0.2'), true);
  for (const addr of ['127.0.0.1', '169.254.1.1', '172.32.0.1', '8.8.8.8', 'host.local', '::1']) {
    assert.equal(isPrivateLanIp(addr), false);
    assert.equal(safeUpnpUrl('http://' + addr + ':1400/desc.xml'), null);
  }
  assert.equal(safeUpnpUrl('http://192.168.1.20:1400/desc.xml')?.port, '1400');
  assert.equal(safeUpnpUrl('http://admin:secret@192.168.1.20/desc.xml'), null);
  assert.equal(safeUpnpUrl('https://192.168.1.20/desc.xml'), null);
});

test('parses a real UPnP MediaRenderer description and same-origin SOAP actions', () => {
  const device = parseRendererDescription(rendererXml, 'http://192.168.1.20:1400/desc.xml');
  assert.ok(device);
  assert.match(device.id, /^[0-9a-f]{32}$/);
  assert.equal(device.name, 'Living Room TV');
  assert.equal(device.av.url, 'http://192.168.1.20:1400/upnp/av/control');
  assert.equal(device.rendering.url, 'http://192.168.1.20:1400/upnp/render/control');
  assert.equal(device.manufacturer, 'Home TV');
  assert.equal(parseRendererDescription(rendererXml.replace('/upnp/av/control',
    'http://192.168.1.99:1400/steal'), 'http://192.168.1.20:1400/desc.xml'), null);
  assert.equal(parseRendererDescription(rendererXml.replace('MediaRenderer', 'MediaServer'),
    'http://192.168.1.20:1400/desc.xml'), null);
});

test('never forwards tokens, loopback media or relative proxy URLs to televisions', () => {
  assert.equal(safeTvMedia('https://cdn.example.org/movie.m3u8', 'application/x-mpegURL'), true);
  assert.equal(safeTvMedia('https://cdn.example.org/movie.mp4', 'video/mp4'), true);
  for (const address of [
    'http://cdn.example.org/movie.mp4',
    'https://cdn.example.org/movie.mp4?token=private',
    'https://cdn.example.org/movie.mp4?signature=protected',
    'https://127.0.0.1/movie.mp4',
    'https://192.168.1.40/movie.mp4',
    'https://tv.local/movie.mp4',
    '/api/proxy?media=1',
  ]) assert.equal(safeTvMedia(address, 'video/mp4'), false);
});

test('the sidecar cannot start without a strong private authorization secret', () => {
  assert.throws(() => startBridge({ token: 'weak', port: 48501 }), /Strong bridge token/);
  assert.throws(() => startBridge({ token: 'x'.repeat(48), port: 80 }), /Invalid port/);
});

test('loopback API requires bearer authorization before device commands', async () => {
  const token = 'x'.repeat(48);
  const server = startBridge({ token, port: 0 });
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    assert.equal(address.address, '127.0.0.1');
    const endpoint = 'http://127.0.0.1:' + address.port + '/api/cinema/dlna';
    const request = (auth) => fetch(endpoint, {
      method: 'POST', headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: 'Bearer ' + auth } : {}),
      },
      body: '{"action":"status","deviceId":"unknown"}',
    });
    assert.equal((await request('')).status, 401);
    assert.equal((await request('wrong' + token)).status, 401);
    assert.equal((await request(token)).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('DIDL-Lite metadata carries a public media URL and UPnP protocolInfo without unsafe XML', () => {
  const metadata = buildDlnaMediaMetadata('https://cdn.example.org/movie.mp4?lang=zh&sort=new', 'video/mp4');
  assert.match(metadata, /DIDL-Lite/);
  assert.match(metadata, /protocolInfo="http-get:\*:video\/mp4:\*"/);
  assert.match(metadata, /lang=zh&amp;sort=new/);
  assert.throws(() => buildDlnaMediaMetadata('https://localhost/movie.mp4', 'video/mp4'), /public direct media/);
});
