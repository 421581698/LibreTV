#!/usr/bin/env node
/**
 * Self-hosted, REAL-TIME HLS smoke: FFmpeg continuously encodes original
 * synthetic colour bars and sine-wave audio. Nothing is mocked or prerecorded.
 * This is a local-in-CI check, NEVER evidence of public Internet availability.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const workdir = await mkdtemp(join(tmpdir(), 'libretv-hls-live-'));
let ffmpeg;
let server;
let stderr = '';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function decodePlaylist(text) {
  assert(text.startsWith('#EXTM3U'), 'Generated HLS playlist missing header');
  assert(!text.includes('#EXT-X-ENDLIST'), 'Live playlist unexpectedly finalized');
  const match = /^#EXT-X-MEDIA-SEQUENCE:(\d+)$/m.exec(text);
  assert(match, 'Missing live media sequence');
  const segments = text.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
  assert(segments.length > 0, 'Live playlist has no segments');
  assert(segments.every(name => /^segment_\d+\.ts$/.test(name)), 'Invalid segment filename');
  return { sequence: Number(match[1]), segments };
}
try {
  server = createServer((request, response) => {
    const path = new URL(request.url || '/', 'http://localhost').pathname;
    if (path !== '/live.m3u8' && !/^\/segment_\d+\.ts$/.test(path)) {
      response.writeHead(404).end();
      return;
    }
    const filename = join(workdir, path.slice(1));
    readFile(filename).then(bytes => {
      response.writeHead(200, {
        'Content-Type': path.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
    }).catch(() => response.writeHead(404).end());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/live.m3u8`;
  ffmpeg = spawn('ffmpeg', [
    '-hide_banner','-loglevel','error','-nostdin','-re',
    '-f','lavfi','-i','testsrc2=size=160x90:rate=12',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=44100',
    '-map','0:v:0','-map','1:a:0',
    '-c:v','libx264','-preset','ultrafast','-tune','zerolatency',
    '-pix_fmt','yuv420p','-g','12','-sc_threshold','0',
    '-c:a','aac','-b:a','48k',
    '-f','hls','-hls_time','1','-hls_list_size','4',
    '-hls_flags','delete_segments+omit_endlist',
    '-hls_segment_filename',join(workdir,'segment_%06d.ts'),
    join(workdir,'live.m3u8'),
  ], { stdio: ['ignore','ignore','pipe'] });
  ffmpeg.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
  ffmpeg.on('error', error => { stderr += error.message; });
  let first = null;
  let advanced = null;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (ffmpeg.exitCode !== null) throw new Error('FFmpeg terminated: ' + stderr);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000), cache: 'no-store' });
      if (response.ok) {
        const sample = decodePlaylist(await response.text());
        const latest = sample.segments.at(-1);
        const segmentResponse = await fetch(new URL(latest, url), { signal: AbortSignal.timeout(2000) });
        assert(segmentResponse.ok, 'Latest live segment unreachable: ' + segmentResponse.status);
        const segment = new Uint8Array(await segmentResponse.arrayBuffer());
        assert(segment.byteLength >= 188 && segment[0] === 0x47, 'Latest HLS segment is not MPEG-TS');
        if (first === null) first = sample.sequence;
        if (sample.sequence > first) {
          assert(sample.segments.length <= 4, 'Sliding live playlist exceeded configured window');
          advanced = sample.sequence;
          break;
        }
      }
    } catch (error) {
      if (first !== null) throw error;
      // FFmpeg may not have published the first full segment yet.
    }
    await sleep(350);
  }
  assert(first !== null, 'Timed out before initial live segment; FFmpeg: ' + stderr);
  assert(advanced !== null, 'HLS live window failed to advance within 30 seconds; FFmpeg: ' + stderr);
  console.log(`PASS local FFmpeg REAL LIVE HLS: initial media sequence ${first}, advanced to ${advanced}; latest MPEG-TS segment reachable; no ENDLIST; window <= 4`);
  console.log('SCOPE: isolated localhost media generator; public CDN/Internet access is NOT tested.');
} catch (error) {
  console.error('FAIL local FFmpeg REAL LIVE HLS: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
} finally {
  if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill('SIGTERM');
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(workdir, { recursive: true, force: true });
}
