#!/usr/bin/env node
/**
 * Preview Cinema + real public HLS media smoke. Do not call this a film
 * identity proof, copyrighted-catalogue playback check, or physical iPad test.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
const require = createRequire(process.env.RUNNER_TEMP + '/ipad-audit/package.json');
const { chromium } = require('playwright');
const base = process.env.IPAD_PREVIEW_URL || 'https://libretv-ipad-edition-preview.bggdbh.workers.dev';
const provider = 'https://preview.invalid/api.php/provide/vod';
const sources = [
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
  'https://test-streams.mux.dev/dai-discontinuity-deltatre/manifest.m3u8',
];
const title = 'Cinema 公开 HLS 播放验收';
// Big Buck Bunny (c) 2008 Blender Foundation, CC BY 3.0, https://peach.blender.org/about/
const licensedOpenFilm = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const browser = await chromium.launch({headless:true,args:['--autoplay-policy=no-user-gesture-required']});
const page = await browser.newPage({viewport:{width:1194,height:834},deviceScaleFactor:2,isMobile:true,hasTouch:true});
const fetched = new Set();
page.on('request', request => {
  if (sources.some(url=>request.url().startsWith(new URL(url).origin))) fetched.add(new URL(request.url()).origin);
});
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.setDefaultTimeout(90000);
try {
  await page.route('**/api/status', route=>route.fulfill({
    status:200,contentType:'application/json',
    body:JSON.stringify({passwordRequired:false,verified:true,version:'real-hls-preview-test',
      defaultSources:[],defaultLiveSources:[],defaultSubscriptions:[],
      defaultRecommendSource:null,defaultImageMode:'direct'}),
  }));
  await page.route('**/api/detail?*',route=>{
    const isOpenFilm = new URL(route.request().url()).searchParams.get('id') === 'licensed-open-film-bbb';
    const playable = isOpenFilm ? [licensedOpenFilm] : sources;
    const workTitle = isOpenFilm ? 'Big Buck Bunny' : title;
    return route.fulfill({
      status:200,contentType:'application/json',
      body:JSON.stringify({
        episodes:playable,
        episodeItems:playable.map((url,i)=>({title:isOpenFilm ? workTitle : '公开媒体样本 '+(i+1),url,duration:'10:00'})),
        videoInfo:{title:workTitle,typeName:'电影',sourceKey:'friday-cms',sourceName:'Open media fixture',sourceUrl:provider},
      }),
    });
  });
  await page.route('**/api/dolby-vision/cms-binding?*',route=>route.fulfill({
    status:404,contentType:'application/json',body:'{"error":"unbound"}',
  }));
  const params = new URLSearchParams({source:'friday-cms',id:'public-hls-smoke',
    index:'0',title,sourceUrl:provider});
  const response = await page.goto(base+'/ipad-edition/watch?'+params.toString(),{
    waitUntil:'domcontentloaded',timeout:60000});
  if(!response?.ok()) throw new Error('Preview Cinema HTTP '+response?.status());
  const video = page.locator('.netflix-player-frame video');
  await video.waitFor({state:'attached',timeout:45000});
  async function verifyPlaying(label){
    await page.waitForFunction(async ()=>{
      const node=document.querySelector('.netflix-player-frame video');
      if (!node || node.readyState < 2 || node.videoWidth <= 0 || node.videoHeight <= 0) return false;
      node.muted=true;
      if(node.paused) await node.play().catch(()=>{});
      return !node.paused && Number.isFinite(node.currentTime);
    },undefined,{timeout:90000,polling:250});
    const baseline=await video.evaluate(node=>node.currentTime);
    await page.waitForFunction((start)=>{
      const node=document.querySelector('.netflix-player-frame video');
      return Boolean(node && !node.paused && node.readyState>=2 &&
        node.videoWidth>0 && Number.isFinite(node.currentTime) &&
        node.currentTime >= start + 1.25);
    },baseline,{timeout:90000,polling:250});
    const state = await video.evaluate(node=>({
      currentTime:node.currentTime,width:node.videoWidth,height:node.videoHeight,readyState:node.readyState,
      paused:node.paused,error:node.error?.message || null,
    }));
    console.log('PASS '+label+' '+JSON.stringify(state));
    return state;
  }
  const first = await verifyPlaying('Cinema real public fMP4 HLS decode');
  await page.getByRole('button',{name:'选集',exact:true}).click();
  await page.locator('.netflix-episode-list button').nth(1).click();
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('index')==='1');
  const second = await verifyPlaying('Cinema real public AES-128 HLS decode after episode switch');
  // A legally reusable real animated short is tested as its own film identity,
  // never disguised as a new episode of an unrelated catalogue title.
  const openFilmParams = new URLSearchParams({source:'friday-cms',id:'licensed-open-film-bbb',
    index:'0',title:'Big Buck Bunny',sourceUrl:provider});
  const filmResponse = await page.goto(base+'/ipad-edition/watch?'+openFilmParams.toString(),{
    waitUntil:'domcontentloaded',timeout:60000});
  if(!filmResponse?.ok()) throw new Error('Open-film Cinema route HTTP '+filmResponse?.status());
  await video.waitFor({state:'attached',timeout:45000});
  const openFilm = await verifyPlaying('Cinema licensed open short film Big Buck Bunny decode');
  if (failures.length) throw new Error('Preview browser page errors: '+failures.join('; '));
  // Some legal-source requests may be mediated by the application's same-origin proxy;
  // successful decoded frames and an advancing timeline, not direct CDN URLs,
  // are the mandatory success criteria.
  await fs.mkdir('artifacts/ipad-visual-audit/real-media',{recursive:true});
  await page.screenshot({path:'artifacts/ipad-visual-audit/real-media/chromium-real-hls.png'});
  const result = {result:'PASS',mode:'Preview Chromium real public HLS playback',
    streamKinds:['Apple fMP4','Mux AES-128','Blender Big Buck Bunny CC BY 3.0'],first,second,openFilm,requestedOrigins:[...fetched],
    cmsFilmIdentityVerified:false,licensedOpenFilmPlayback:true,commercialCmsFilmPlayback:false,physicalIpadSafari:false};
  await fs.writeFile('artifacts/ipad-visual-audit/real-media/report.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
} catch (error) {
  console.error('FAIL Preview real HLS smoke:',error instanceof Error ? error.stack : String(error));
  process.exitCode=1;
} finally {
  await browser.close();
}
