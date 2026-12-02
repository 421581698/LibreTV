#!/usr/bin/env node
/**
 * Deterministic real Chrome / MSE regression using FFmpeg-generated clear HLS.
 * Exercises an HTTP 503 fragment retry, decoded-frame progress, pause, seek,
 * and bounded duplicate requests. This is NOT a real iPad Safari or a CDN test.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const dir = await mkdtemp(join(tmpdir(), 'ipad-hls-resilience-'));
let browser;
let server;
try {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '16', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-g', '48', '-keyint_min', '48',
    '-sc_threshold', '0', '-c:a', 'aac', '-b:a', '96k',
    '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0',
    '-hls_playlist_type', 'vod', '-hls_segment_filename',
    join(dir, 'seg%03d.ts'), join(dir, 'index.m3u8'),
  ];
  const ffmpeg = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (ffmpeg.status !== 0) throw new Error('HLS fixture creation failed: ' + ffmpeg.stderr);
  const playlist = await readFile(join(dir, 'index.m3u8'));
  const segmentNames = [...playlist.toString().matchAll(/^(seg\d+\.ts)$/gm)].map(m => m[1]);
  if (segmentNames.length < 7) throw new Error('HLS fixture lacks enough independent segments');
  const contents = new Map([['index.m3u8', playlist]]);
  for (const name of segmentNames) contents.set(name, await readFile(join(dir, name)));

  const requests = new Map();
  let faultInjected = false;
  server = createServer((req, res) => {
    const name = (req.url || '/').slice(1).split('?')[0];
    if (!contents.has(name)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body style="margin:0;background:#000"><video id="movie" muted playsinline style="width:640px;height:360px"></video></body></html>');
      return;
    }
    requests.set(name, (requests.get(name) || 0) + 1);
    if (name === 'seg002.ts' && !faultInjected) {
      faultInjected = true;
      res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('temporary network failure');
      return;
    }
    const data = contents.get(name);
    res.writeHead(200, {
      'Content-Type': name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
      'Content-Length': data.byteLength,
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address !== 'object') throw new Error('No local HTTP listener');
  const base = 'http://127.0.0.1:' + address.port;
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(base);
  await page.addScriptTag({ path: resolve('node_modules/hls.js/dist/hls.min.js') });
  const firstFrameMs = await page.evaluate(async url => {
    const video = document.querySelector('#movie');
    const Hls = window.Hls;
    if (!Hls?.isSupported() || !video.requestVideoFrameCallback)
      throw new Error('Chrome MSE or decoded-frame callback is unavailable');
    const engine = new Hls({ enableWorker: false, lowLatencyMode: false, backBufferLength: 10 });
    window.__engine = engine;
    window.__fatal = null;
    engine.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) window.__fatal = data.type + '/' + data.details;
    });
    engine.on(Hls.Events.MANIFEST_PARSED, () => {
      void video.play().catch(error => { window.__fatal = String(error); });
    });
    engine.on(Hls.Events.MEDIA_ATTACHED, () => engine.loadSource(url));
    const started = performance.now();
    const frame = new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error('No first decoded frame within 12s')), 12000);
      video.requestVideoFrameCallback(() => {
        clearTimeout(timer);
        done(Math.round(performance.now() - started));
      });
    });
    engine.attachMedia(video);
    return await frame;
  }, base + '/index.m3u8');

  await page.waitForFunction(() => {
    const video = document.querySelector('#movie');
    return Boolean(window.__fatal || (video && !video.paused && video.currentTime >= 9));
  }, null, { timeout: 60000, polling: 250 });
  const playing = await page.evaluate(() => {
    const video = document.querySelector('#movie');
    return { currentTime: video.currentTime, readyState: video.readyState,
      width: video.videoWidth, height: video.videoHeight,
      frames: video.getVideoPlaybackQuality?.().totalVideoFrames || 0,
      fatal: window.__fatal };
  });
  if (playing.fatal || playing.width <= 0 || playing.height <= 0 || playing.frames < 50)
    throw new Error('HLS playback failed to recover and decode: ' + JSON.stringify(playing));
  await page.locator('#movie').evaluate(video => video.pause());
  const atPause = await page.locator('#movie').evaluate(video => video.currentTime);
  await page.waitForTimeout(300);
  const afterPause = await page.locator('#movie').evaluate(video => video.currentTime);
  if (Math.abs(afterPause - atPause) > 0.15) throw new Error('Pause failed to halt HLS timeline');
  await page.locator('#movie').evaluate(async video => {
    video.currentTime = 11;
    await video.play();
  });
  await page.waitForFunction(() => {
    const video = document.querySelector('#movie');
    return Boolean(window.__fatal || (video && !video.paused && video.currentTime >= 13.25));
  }, null, { timeout: 40000, polling: 200 });
  const finalState = await page.evaluate(() => {
    const video = document.querySelector('#movie');
    return { currentTime: video.currentTime, fatal: window.__fatal,
      frames: video.getVideoPlaybackQuality?.().totalVideoFrames || 0 };
  });
  if (finalState.fatal || finalState.frames <= playing.frames)
    throw new Error('HLS seek/recovery did not resume decoded frames: ' + JSON.stringify(finalState));
  if (!faultInjected || (requests.get('seg002.ts') || 0) < 2)
    throw new Error('The temporary HTTP 503 was not retried');
  const repeated = [...requests].filter(([name, count]) => name.endsWith('.ts') &&
    name !== 'seg002.ts' && count > 2);
  if (repeated.length) throw new Error('Unexpected duplicate HLS fragments: ' + JSON.stringify(repeated));
  console.log('PASS local Chrome HLS failure/recovery, first-frame, pause, seek and continued decode',
    JSON.stringify({ firstFrameMs, retryRequests: requests.get('seg002.ts'),
      loadedSegments: [...requests].filter(([name]) => name.endsWith('.ts')).length,
      decodedFrames: finalState.frames, endTime: finalState.currentTime }));
  console.log('LIMITATION: local generated HLS and desktop Chrome, not Preview CDN or iPad Safari.');
  await page.evaluate(() => window.__engine?.destroy());
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(done => server.close(done));
  await rm(dir, { recursive: true, force: true });
}
