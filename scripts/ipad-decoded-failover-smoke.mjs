#!/usr/bin/env node
/**
 * Chrome/FFmpeg live decode handoff fixture: two real MP4 HTTP providers,
 * decoded warm video adopted through ArtPlayer.proxy, then timed new frame.
 * The failed-primary signal is simulated; this is NOT Safari on a physical
 * iPad, not the full CMS discovery integration and not Dolby audio evidence.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const dir = await mkdtemp(join(tmpdir(), 'ipad-native-failover-'));
let server;
let browser;
const report = { status:'FAIL', realDecodedFrames:false,
  environment:'local FFmpeg MP4, Chrome native video', physicalIpadSafari:false,
  integratedCmsDiscovery:false, realProviderFailure:false, realDolbyOutput:false };
try {
  const path = join(dir,'fixture.mp4');
  const encode = spawnSync('ffmpeg',[
    '-hide_banner','-loglevel','error','-y',
    '-f','lavfi','-i','testsrc2=size=320x180:rate=24',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000',
    '-t','18','-c:v','libx264','-preset','ultrafast',
    '-pix_fmt','yuv420p','-c:a','aac','-b:a','96k',
    '-movflags','+faststart',path,
  ],{encoding:'utf8'});
  if (encode.status!==0) throw new Error('Fixture FFmpeg failed: '+encode.stderr?.slice(0,300));
  const media = await readFile(path);
  const counts={main:0,backup:0};
  server=createServer((request,response)=>{
    const pathname = new URL(request.url||'/','http://localhost').pathname;
    if(pathname!=='/main.mp4' && pathname!=='/backup.mp4'){
      response.writeHead(200,{'Content-Type':'text/html'});
      response.end('<!doctype html><div id="app" style="width:640px;height:360px"></div>');
      return;
    }
    counts[pathname==='/main.mp4'?'main':'backup']++;
    const range=/^bytes=(\\d+)-(\\d*)$/.exec(String(request.headers.range||''));
    const start=range?Number(range[1]):0;
    const end=range?.[2]?Math.min(media.length-1,Number(range[2])):media.length-1;
    if(start>=media.length || end<start){
      response.writeHead(416,{'Content-Range':'bytes */'+media.length});response.end();return;
    }
    response.writeHead(range?206:200,{
      'Content-Type':'video/mp4','Accept-Ranges':'bytes',
      'Content-Length':end-start+1,
      ...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+media.length}:{}),
    });
    response.end(media.subarray(start,end+1));
  });
  await new Promise(ready=>server.listen(0,'127.0.0.1',ready));
  const port=server.address()?.port;
  if(!Number.isInteger(port))throw new Error('No local test port');
  browser=await chromium.launch({channel:'chrome',headless:true,
    args:['--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+port);
  await page.addScriptTag({path:resolve('node_modules/artplayer/dist/artplayer.js')});
  const evidence=await page.evaluate(async base=>{
    const mediaAt = path=>base+path;
    const timeout=(p,ms,label)=>Promise.race([p,new Promise((_,reject)=>setTimeout(
      ()=>reject(new Error(label+' exceeded '+ms+'ms')),ms))]);
    const frameNear=(video,position)=>new Promise((resolve,reject)=>{
      if(typeof video.requestVideoFrameCallback!=='function'){
        reject(new Error('Video frame callback unavailable'));return;
      }
      const callback=(_now,meta)=>{
        if(video.videoWidth>0 && video.videoHeight>0 &&
          Math.abs(meta.mediaTime-position)<3)resolve(meta.mediaTime);
        else video.requestVideoFrameCallback(callback);
      };
      video.requestVideoFrameCallback(callback);
    });
    const main=document.createElement('video');
    main.muted=true;main.playsInline=true;main.preload='auto';
    document.body.append(main);main.src=mediaAt('/main.mp4');
    const mainFrame=frameNear(main,0);
    await main.play();
    await timeout(mainFrame,10000,'primary frame');
    const position=Math.max(0,main.currentTime);
    const standby=document.createElement('video');
    standby.muted=true;standby.playsInline=true;standby.preload='auto';
    standby.style.cssText='position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1';
    document.body.append(standby);
    standby.src=mediaAt('/backup.mp4');
    await timeout(new Promise(resolve=>standby.addEventListener('loadedmetadata',resolve,{once:true})),
      10000,'backup metadata');
    standby.currentTime=position;
    const predecoded=frameNear(standby,position);
    await standby.play();
    const preparedAt=await timeout(predecoded,10000,'muted backup decoded frame');
    standby.pause();
    const wasMutedDuringPredecode=standby.muted;
    const preloadReady=standby.readyState>=2 && standby.videoWidth>0;
    if(!preloadReady)throw new Error('Standby is not actually decoded');
    main.pause();
    main.removeAttribute('src');
    main.load();
    main.remove();
    standby.removeAttribute('style');
    standby.dataset.libretvWarmUrl=mediaAt('/backup.mp4');
    const target=mediaAt('/backup.mp4');
    const art=new window.Artplayer({
      container:'#app',url:target,type:'mp4',autoplay:false,
      proxy:()=>standby,
      customType:{mp4:(element,src)=>{
        const same=element.dataset.libretvWarmUrl===src &&
          element.getAttribute('src')===src;
        delete element.dataset.libretvWarmUrl;
        if(!same){element.src=src;element.load();}
      }},
    });
    const adopted=art.video===standby;
    art.video.defaultPlaybackRate=1.25;
    art.video.playbackRate=1.25;
    art.video.volume=.4;
    art.video.muted=false;
    const start=performance.now();
    const next=frameNear(art.video,position);
    await art.video.play();
    const first=await timeout(next,10000,'handoff decoded frame');
    const observedMs=performance.now()-start;
    const state={
      adopted,preloadReady,wasMutedDuringPredecode,
      observedMs:Number(observedMs.toFixed(1)),
      nextFramePosition:first,priorPosition:position,
      decodedWidth:art.video.videoWidth,decodedHeight:art.video.videoHeight,
      preservedRate:Math.abs(art.video.playbackRate-1.25)<.01,
      preservedVolume:Math.abs(art.video.volume-.4)<.02,
      audioUnmuted:!art.video.muted,
    };
    art.destroy();
    return state;
  },'http://127.0.0.1:'+port);
  if(!evidence.adopted || !evidence.preloadReady || !evidence.wasMutedDuringPredecode ||
    evidence.decodedWidth<=0 || evidence.decodedHeight<=0 ||
    Math.abs(evidence.nextFramePosition-evidence.priorPosition)>5 ||
    !evidence.preservedRate || !evidence.preservedVolume || !evidence.audioUnmuted)
    throw new Error('Decoded takeover lost media/clock/audio control: '+JSON.stringify(evidence));
  if(evidence.observedMs>1000)throw new Error('Measured native handoff >1000ms: '+JSON.stringify(evidence));
  if(!counts.main || !counts.backup)throw new Error('Both providers were not fetched');
  Object.assign(report,{status:'PASS',realDecodedFrames:true,...evidence,
    localProvidersFetched:{main:counts.main,backup:counts.backup},
    limitations:'Real Chrome frames, local synthetic streams and simulated failure; NOT physical iPad / CMS E2E'});
} catch(error){
  report.error=error instanceof Error?error.message:String(error);
  process.exitCode=1;
} finally {
  await mkdir('artifacts/ipad-performance',{recursive:true});
  await writeFile('artifacts/ipad-performance/decoded-failover.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
  if(browser)await browser.close();
  if(server)await new Promise(done=>server.close(done));
  await rm(dir,{recursive:true,force:true});
}
