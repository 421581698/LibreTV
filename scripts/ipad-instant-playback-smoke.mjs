#!/usr/bin/env node
/**
 * Self-contained Chrome smoke: generate a local MP4, prebuffer it in a detached
 * native video, then verify ArtPlayer.proxy adopts the SAME buffered element
 * and decodes a real frame. A browser fixture is not physical iPad Safari.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
const previewPlaywright = process.env.RUNNER_TEMP
  ? join(process.env.RUNNER_TEMP, 'ipad-audit', 'node_modules', 'playwright', 'package.json') : '';
const require = createRequire(previewPlaywright && existsSync(previewPlaywright)
  ? join(process.env.RUNNER_TEMP, 'ipad-audit', 'package.json')
  : resolve('package.json'));
const { chromium } = require('playwright');

const dir = await mkdtemp(join(tmpdir(), 'ipad-first-frame-'));
let server;
let browser;
try {
  const moviePath = join(dir, 'fixture.mp4');
  const ffmpeg = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
    '-i', 'testsrc2=size=320x180:rate=24', '-t', '4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', moviePath,
  ], { encoding: 'utf8' });
  if (ffmpeg.status !== 0) throw new Error('FFmpeg fixture failed: ' + ffmpeg.stderr);
  const movie = await readFile(moviePath);
  server = createServer((req, res) => {
    if (!req.url?.startsWith('/fixture.mp4')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><div id="app" style="width:640px;height:360px"></div>');
      return;
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(movie.length - 1, Number(range[2])) : movie.length - 1;
    if (start >= movie.length || end < start) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + movie.length }); res.end(); return;
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + movie.length } : {}),
    });
    res.end(movie.subarray(start, end + 1));
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const address = server.address();
  if (!address || typeof address !== 'object') throw new Error('No local server address');
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + address.port);
  await page.addScriptTag({ path: resolve('node_modules/artplayer/dist/artplayer.js') });
  const result = await page.evaluate(async (url) => {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    video.dataset.libretvWarmUrl = url;
    video.src = url;
    video.style.cssText = 'position:fixed;left:-10px;width:1px;height:1px;opacity:0';
    document.body.append(video);
    video.load();
    await Promise.race([
      new Promise((res) => {
        if (video.readyState >= 3) res();
        else video.addEventListener('canplay', res, { once: true });
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Fixture failed to buffer')), 8000)),
    ]);
    const bufferedBeforeHandoff = video.buffered.length > 0;
    video.removeAttribute('style');
    const art = new window.Artplayer({
      container: '#app', url, type: 'mp4', autoplay: false,
      muted: true, proxy: () => video,
      customType: { mp4: (element, mediaUrl) => {
        const adopted = element.dataset.libretvWarmUrl === mediaUrl &&
          element.getAttribute('src') === mediaUrl;
        delete element.dataset.libretvWarmUrl;
        if (!adopted) { element.src = mediaUrl; element.load(); }
      } },
    });
    const sameVideo = art.video === video;
    const firstFrame = new Promise((res, reject) => {
      if (typeof video.requestVideoFrameCallback !== 'function') {
        reject(new Error('Chrome lacks decoded-frame instrumentation')); return;
      }
      const start = performance.now();
      video.requestVideoFrameCallback(() => res(Math.round(performance.now() - start)));
      setTimeout(() => reject(new Error('No decoded video frame')), 8000);
    });
    await video.play();
    const firstFrameMs = await firstFrame;
    const dimensions = [video.videoWidth, video.videoHeight];
    art.destroy();
    return { sameVideo, bufferedBeforeHandoff, firstFrameMs, dimensions };
  }, 'http://127.0.0.1:' + address.port + '/fixture.mp4');
  if (!result.sameVideo) throw new Error('ArtPlayer did not adopt the existing video element');
  if (!result.bufferedBeforeHandoff) throw new Error('Video had no buffered bytes before handoff');
  if (result.dimensions[0] <= 0 || result.dimensions[1] <= 0)
    throw new Error('No decoded frame dimensions');
  if (result.firstFrameMs > 3000) throw new Error('Native handoff decoder stalled: ' + result.firstFrameMs + 'ms');
  console.log('PASS prebuffered ArtPlayer video handoff:', JSON.stringify(result));
  console.log('Note: 500ms target and physical iPad Safari are separate acceptance gates.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((res) => server.close(res));
  await rm(dir, { recursive: true, force: true });
}
