#!/usr/bin/env node
// Real Chrome HLS/MSE soak. Local FFmpeg fixture, NOT physical iPad Safari or CDN.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, mkdir, writeFile, rm } from 'node:fs/promises';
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

const minutes = Number(process.env.IPAD_SOAK_MINUTES ?? '0.5');
if (!Number.isFinite(minutes) || minutes < 0.25 || minutes > 240) {
  throw new Error('IPAD_SOAK_MINUTES must be 0.25 through 240');
}
const dir = await mkdtemp(join(tmpdir(), 'ipad-soak-'));
let browser;
let server;
let report = { status:'FAIL', minutes, environment:'local HLS / desktop Chrome',
  physicalIpadSafari:false, appCacheHitRate:null };
try {
  const ff = spawnSync('ffmpeg', [
    '-hide_banner','-loglevel','error','-y','-f','lavfi',
    '-i','testsrc2=size=320x180:rate=24','-f','lavfi',
    '-i','sine=frequency=440:sample_rate=48000',
    '-t','24','-c:v','libx264','-preset','ultrafast',
    '-pix_fmt','yuv420p','-g','48','-sc_threshold','0',
    '-c:a','aac','-b:a','96k','-f','hls','-hls_time','2',
    '-hls_list_size','0','-hls_playlist_type','vod',
    '-hls_segment_filename',join(dir,'seg%03d.ts'),join(dir,'index.m3u8')
  ], { encoding:'utf8' });
  if (ff.status !== 0) throw new Error('FFmpeg failed: '+ff.stderr?.slice(0,300));
  const manifest = await readFile(join(dir,'index.m3u8'));
  const segments = [...manifest.toString().matchAll(/^(seg\d+\.ts)$/gm)].map(x=>x[1]);
  if (segments.length < 10) throw new Error('Too few independent segments');
  const contents = new Map([['index.m3u8',manifest]]);
  for(const name of segments) contents.set(name,await readFile(join(dir,name)));
  let fail503 = false;
  const counts = new Map();
  server = createServer((req,res)=>{
    const name = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.slice(1);
    if (!contents.has(name)) {
      res.writeHead(200,{'Content-Type':'text/html'});
      res.end('<!doctype html><video id="v" muted playsinline></video>');
      return;
    }
    counts.set(name,(counts.get(name)??0)+1);
    if(name==='seg002.ts' && !fail503){
      fail503=true;res.writeHead(503,{'Cache-Control':'no-store'});res.end('temporary failure');return;
    }
    const data=contents.get(name);
    const send=()=>{
      if(res.destroyed)return;
      res.writeHead(200,{'Content-Type':name.endsWith('.m3u8')
        ? 'application/vnd.apple.mpegurl':'video/mp2t',
        'Content-Length':data.byteLength,'Cache-Control':'no-store'});
      res.end(data);
    };
    if(name.startsWith('seg') && Number(name.slice(3,6))%4===0)setTimeout(send,250);
    else send();
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const address=server.address();
  if(!address || typeof address!=='object')throw new Error('No local listener');
  const base='http://127.0.0.1:'+address.port;
  browser=await chromium.launch({channel:'chrome',headless:true,
    args:['--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage();
  await page.goto(base);
  await page.addScriptTag({path:resolve('node_modules/hls.js/dist/hls.min.js')});
  await page.evaluate(source=>{
    const video=document.querySelector('#v'),Hls=window.Hls;
    if(!Hls?.isSupported()||!video?.requestVideoFrameCallback)
      throw new Error('Real Chrome MSE/video frame callback not available');
    const state={frames:0,firstFrameMs:null,stalls:0,waitingAt:null,
      stalledMs:0,loops:0,error:null,heap:[]};
    const start=performance.now();
    function sample(){
      const bytes=performance.memory?.usedJSHeapSize;
      if(typeof bytes==='number'&&Number.isFinite(bytes))state.heap.push(bytes);
    }
    sample();
    const timer=setInterval(sample,5000);
    const frame=()=>{
      state.frames++;
      if(state.firstFrameMs===null)state.firstFrameMs=Math.round(performance.now()-start);
      video.requestVideoFrameCallback(frame);
    };
    video.requestVideoFrameCallback(frame);
    video.addEventListener('waiting',()=>{
      if(!video.paused&&state.firstFrameMs!==null&&state.waitingAt===null){
        state.stalls++;state.waitingAt=performance.now();
      }
    });
    video.addEventListener('playing',()=>{
      if(state.waitingAt!==null){
        state.stalledMs+=performance.now()-state.waitingAt;state.waitingAt=null;
      }
    });
    video.addEventListener('ended',()=>{
      state.loops++;video.currentTime=0;
      void video.play().catch(err=>{state.error=String(err);});
    });
    const hls=new Hls({enableWorker:false,lowLatencyMode:false,backBufferLength:10});
    hls.on(Hls.Events.ERROR,(_event,data)=>{
      if(data.fatal)state.error=data.type+'/'+data.details;
    });
    hls.on(Hls.Events.MEDIA_ATTACHED,()=>hls.loadSource(source));
    hls.on(Hls.Events.MANIFEST_PARSED,()=>void video.play().catch(err=>{state.error=String(err);}));
    hls.attachMedia(video);
    window.__soak={state,hls,timer,start,sample};
  },base+'/index.m3u8');
  await page.waitForFunction(()=>window.__soak.state.firstFrameMs!==null ||
    window.__soak.state.error,null,{timeout:20000});
  const checkpoints=[],deadline=Date.now()+minutes*60000;
  let previousFrames=0,staleMs=0;
  while(Date.now()<deadline){
    const pause=Math.min(5000,Math.max(10,deadline-Date.now()));
    await page.waitForTimeout(pause);
    const result=await page.evaluate(()=>({
      frames:window.__soak.state.frames,error:window.__soak.state.error,
      currentTime:document.querySelector('#v').currentTime
    }));
    if(result.error)throw new Error('Fatal HLS error: '+result.error);
    staleMs=result.frames>previousFrames?0:staleMs+pause;
    if(staleMs>20000)throw new Error('Decoded video frames stopped progressing >20 seconds');
    previousFrames=result.frames;
    checkpoints.push({atSeconds:Math.round(minutes*60-(deadline-Date.now())/1000),
      frames:result.frames,positionSeconds:result.currentTime});
  }
  const state=await page.evaluate(()=>{
    const {state,hls,timer,start,sample}=window.__soak;
    clearInterval(timer);sample();
    const elapsedSeconds=(performance.now()-start)/1000;
    hls.destroy();
    return {firstFrameMs:state.firstFrameMs,frames:state.frames,loops:state.loops,
      stalls:state.stalls,stallsPerHour:state.stalls*3600/elapsedSeconds,
      stalledSeconds:(state.stalledMs+(state.waitingAt===null?0:performance.now()-state.waitingAt))/1000,
      elapsedSeconds,
      memory:state.heap.length?{kind:'Chrome JS heap estimate',
        initialBytes:state.heap[0],finalBytes:state.heap.at(-1),
        peakBytes:Math.max(...state.heap),deltaBytes:state.heap.at(-1)-state.heap[0]}
        :{kind:'unavailable',initialBytes:null,finalBytes:null,peakBytes:null,deltaBytes:null}};
  });
  if(state.frames<30)throw new Error('Insufficient real decoded frames');
  // With the loop attribute removed, 'ended' must fire and our explicit
  // media restart must prove HLS VOD can survive a real end-to-start handoff.
  // A 30-second smoke is too close to the 24s fixture to require a restart.
  if(minutes>=1 && state.loops<1)throw new Error('VOD did not restart after reaching its end');
  if(!fail503||(counts.get('seg002.ts')??0)<2)throw new Error('HTTP 503 not recovered');
  if(minutes>=30 && state.memory.deltaBytes!==null &&
     state.memory.deltaBytes>128*1024*1024)throw new Error('JS heap grew >128 MiB');
  report={...report,status:'PASS',...state,
    injected503:fail503,retryRequests:counts.get('seg002.ts'),checkpoints,
    limitations:'Local clear HLS, Chrome JS heap only; no app cache, device RSS, physical iPad or public CDN'};
} catch(error){
  report.error=error instanceof Error?error.message:String(error);
  process.exitCode=1;
} finally {
  await mkdir('artifacts/ipad-performance',{recursive:true});
  await writeFile('artifacts/ipad-performance/soak-'+minutes+'m.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify({status:report.status,minutes,firstFrameMs:report.firstFrameMs,
    frames:report.frames,stallsPerHour:report.stallsPerHour,memory:report.memory,error:report.error}));
  if(browser)await browser.close();
  if(server)await new Promise(done=>server.close(done));
  await rm(dir,{recursive:true,force:true});
}
