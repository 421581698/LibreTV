#!/usr/bin/env node
/**
 * Preview-only Chromium UI integration, with mocked media and CMS sources.
 * NOT a physical iPad Safari or real-source playback acceptance test.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';

const require = createRequire(process.env.RUNNER_TEMP + '/ipad-audit/package.json');
const { chromium } = require('playwright');
const base = 'https://libretv-ipad-edition-preview.bggdbh.workers.dev';
const provider = 'https://preview.invalid/api.php/provide/vod';
const episodes = [
  'https://media.preview.invalid/fixture-0.webm',
  'https://media.preview.invalid/fixture-1.webm',
];
const sample = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAI3EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggIh7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAn0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIFGPifZdEc9ecgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QdzWUA4JCwgRC6gRCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WIFGPifZdEc9dnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAyLjAwMDAwMDAwMAAfQ7Z1+eeBAKOjgQAAgBACAJ0BKhAAEAAARwiFhYiZhIgCAgAMDWAA/v+rUICjmYEB9ACxAQABEBAAGAAwP/QMAAAA/v+rUICjmYED6ACxAQABEBAAGAAwP/QMAAAA/v+rUICjmYEF3ACxAQABEBAAGAAwP/QMAAAA/v+rUIAcU7trkbuPs4EAt4r3gQHxggGj8IED', 'base64');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1194, height: 834 }, deviceScaleFactor: 2,
  isMobile: true, hasTouch: true,
});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
let lookupCount = 0;
let notifySecondLookup;
const secondLookupStarted = new Promise(resolve => { notifySecondLookup = resolve; });
try {
  await page.route('**/api/status', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      passwordRequired: false, verified: true, version: 'ipad-cms-gate-fixture',
      defaultSources: [], defaultLiveSources: [], defaultSubscriptions: [],
      defaultRecommendSource: null, defaultImageMode: 'direct',
    }),
  }));
  await page.route('**/api/detail?*', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      episodes,
      episodeItems: episodes.map((url, index) => ({
        title: '第 ' + (index + 1) + ' 集', url, duration: '00:02',
      })),
      videoInfo: {
        title: 'Cinema CMS 绑定测试', typeName: '电视剧',
        sourceKey: 'friday-cms', sourceName: 'Preview Fixture', sourceUrl: provider,
      },
    }),
  }));
  await page.route('**/api/dolby-vision/cms-binding?*', async route => {
    lookupCount++;
    const index = new URL(route.request().url()).searchParams.get('episodeIndex');
    if (index === '1') {
      notifySecondLookup();
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
    await route.fulfill({
      status: 404, contentType: 'application/json', body: '{"error":"unbound"}',
    }).catch(() => {});
  });
  await page.route('https://media.preview.invalid/**', route =>
    route.fulfill({ status: 200, contentType: 'video/webm', body: sample })
  );
  const params = new URLSearchParams({
    source: 'friday-cms', id: 'ipad-cms-gate-fixture', index: '0',
    title: 'Cinema CMS 绑定测试', sourceUrl: provider,
  });
  const response = await page.goto(base + '/ipad-edition/watch?' + params, {
    waitUntil: 'domcontentloaded', timeout: 60000,
  });
  if (!response?.ok()) throw new Error('Cinema route HTTP ' + response?.status());
  await page.locator('.netflix-player-frame video').waitFor({ state: 'attached', timeout: 30000 });
  await page.evaluate(() => {
    const video = document.querySelector('.netflix-player-frame video');
    if (!video) throw new Error('No mounted player video');
    video.dataset.cmsGateIdentity = 'original-video-element';
  });
  const legacySelectors = '.netflix-title-row, .netflix-watch-tools, .watch-cinema-rate';
  if (await page.locator(legacySelectors).count()) throw new Error('Legacy UI rendered inside Cinema');

  // Stage 09: keep the single iPad Cast control accessible on synthetic
  // Chromium without inventing AirPlay/DLNA receivers or contacting any TV.
  await page.getByRole('button', { name: '投屏', exact: true }).click();
  const castPanel = page.getByRole('group', { name: '选择投屏方式' });
  await castPanel.waitFor({ state: 'visible', timeout: 10000 });
  if (!await castPanel.getByRole('button', { name: '验证并发现 DLNA 电视' }).isDisabled())
    throw new Error('Unauthenticated DLNA device discovery was enabled');
  if (await castPanel.locator('input[aria-label="DLNA 访问口令"][type="password"]').count() !== 1)
    throw new Error('DLNA session access key is not a hidden, opt-in input');
  if (await castPanel.getByRole('button', { name: '启用 Google Cast' }).count() !== 1)
    throw new Error('Explicit Google Cast opt-in is missing');
  await castPanel.getByRole('button', { name: '关闭投屏面板' }).click();
  await castPanel.waitFor({ state: 'hidden' });

  // Cast, playback rate and other Cinema overlays must never stack.
  await page.getByRole('button', { name: /^播放速度/ }).click();
  const rateMenu = page.getByRole('group', { name: '倍速选择' });
  await rateMenu.waitFor({ state: 'visible' });
  if (await rateMenu.getByRole('button').count() !== 6)
    throw new Error('Cinema playback rate menu must contain six choices');
  await page.getByRole('button', { name: '投屏', exact: true }).click();
  await castPanel.waitFor({ state: 'visible' });
  await rateMenu.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await castPanel.waitFor({ state: 'hidden' });


  // Stage 10: Escape releases a visual panel and the touch shield, while
  // maintaining a single in-video control bar and its real media element.
  await page.getByRole('button', { name: '画质', exact: true }).click();
  await page.getByRole('button', { name: '关闭画质设置' }).waitFor({ state: 'visible', timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '关闭画质设置' }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '锁定触控' }).click();
  await page.getByRole('button', { name: '解锁屏幕' }).waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '解锁屏幕' }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '锁定触控' }).waitFor({ state: 'visible' });

  await page.getByRole('button', { name: '选集', exact: true }).click();
  await page.locator('.cinema-episode-grid .cinema-episode-tile').nth(1).click();
  await page.waitForFunction(() => new URLSearchParams(location.search).get('index') === '1');
  await Promise.race([
    secondLookupStarted,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Second CMS lookup not observed')), 10000)),
  ]);
  await page.waitForTimeout(150);
  const retainedDuringLookup = await page.evaluate(() =>
    document.querySelector('.netflix-player-frame video')?.dataset.cmsGateIdentity === 'original-video-element'
  );
  if (!retainedDuringLookup) throw new Error('Cinema unmounted video during CMS exact-binding lookup');
  await page.waitForTimeout(1450);
  const retainedAfterLookup = await page.evaluate(() =>
    document.querySelector('.netflix-player-frame video')?.dataset.cmsGateIdentity === 'original-video-element'
  );
  if (!retainedAfterLookup) throw new Error('Cinema replaced video after CMS lookup settled');
  if (await page.locator(legacySelectors).count()) throw new Error('Legacy UI returned after changing CMS episode');
  if (await page.locator('.cinema-v4-actions').count() !== 1) throw new Error('Cinema toolbar missing or duplicated');
  if (await page.getByTestId('cinema-native-fallback').count()) throw new Error('Unexpected native fallback');
  if (errors.length) throw new Error('Browser errors: ' + errors.join('; '));

  // Frozen 70/30 player source panel replaces the old popup and Details tab.
  // Verify actual media-element identity and screenshot-locked controls.
  const frameBeforeMore = await page.locator('.netflix-player-frame').boundingBox();
  await page.getByRole('button', { name: '更多播放操作' }).click();
  const frozen = page.locator('.cinema-frozen-panel');
  await frozen.waitFor({ state: 'visible', timeout: 10000 });
  if (await frozen.getByRole('button', { name: '播放源', exact: true }).count() !== 1 ||
      await frozen.getByRole('button', { name: '下载本集' }).count() !== 1 ||
      await frozen.getByRole('switch', { name: '跳过片头' }).count() !== 1 ||
      await frozen.getByRole('switch', { name: '跳过片尾' }).count() !== 1 ||
      await frozen.getByRole('switch', { name: '自动播放下一集' }).count() !== 1) {
    throw new Error('Frozen more panel does not match the approved feature groups');
  }
  if (!await frozen.getByRole('switch', { name: '跳过片头' }).isDisabled() ||
      !await frozen.getByRole('switch', { name: '跳过片尾' }).isDisabled()) {
    throw new Error('Unmarked intro/outro may not claim to perform real skips');
  }
  const frameWithMore = await page.locator('.netflix-player-frame').boundingBox();
  const moreBox = await frozen.boundingBox();
  if (!frameBeforeMore || !frameWithMore || !moreBox ||
      Math.abs(frameWithMore.width / page.viewportSize().width - .70) > .04 ||
      moreBox.x < frameWithMore.x + frameWithMore.width - 2 ||
      frameWithMore.width >= frameBeforeMore.width - 20) {
    throw new Error('Frozen 70/30 split geometry invalid: ' + JSON.stringify({ frameBeforeMore, frameWithMore, moreBox }));
  }
  await fs.mkdir('artifacts/ipad-visual-audit/cms-playback', { recursive: true });
  await page.screenshot({ path: 'artifacts/ipad-visual-audit/cms-playback/frozen-more-landscape.png', animations: 'disabled' });
  await frozen.getByRole('button', { name: '播放源', exact: true }).click();
  await frozen.getByRole('region', { name: '真实播放资源列表' }).waitFor({ state: 'visible', timeout: 10000 });
  if (await page.locator('.fixed[role="dialog"]').count()) {
    throw new Error('Switching source navigation stacked another dialog');
  }
  if (!await page.evaluate(() =>
    document.querySelector('.netflix-player-frame video')?.dataset.cmsGateIdentity === 'original-video-element'
  )) throw new Error('Opening source panel replaced the actual media element');
  await page.screenshot({ path: 'artifacts/ipad-visual-audit/cms-playback/frozen-sources-landscape.png', animations: 'disabled' });
  await frozen.getByRole('button', { name: '返回更多菜单' }).click();
  await frozen.getByRole('button', { name: '下载本集' }).waitFor({ state: 'visible' });
  await frozen.getByRole('button', { name: '关闭更多菜单' }).click();
  await frozen.waitFor({ state: 'detached' });
  // Wait for the rendered frame to settle, not just for the panel DOM to detach.
  // Keep the original identity assertion; a replacement must still fail.
  try {
    await page.waitForFunction(({ width, height, x, y }) => {
      const frame = document.querySelector('.netflix-player-frame');
      const rect = frame?.getBoundingClientRect();
      return rect && Math.abs(rect.width - width) <= 2 &&
        Math.abs(rect.height - height) <= 2 && Math.abs(rect.x - x) <= 2 &&
        Math.abs(rect.y - y) <= 2;
    }, frameBeforeMore, { timeout: 3000 });
  } catch {
    throw new Error('Closing frozen panel did not restore geometry: ' +
      JSON.stringify({ before: frameBeforeMore, after: await page.locator('.netflix-player-frame').boundingBox() }));
  }
  if (!await page.evaluate(() =>
    document.querySelector('.netflix-player-frame video')?.dataset.cmsGateIdentity === 'original-video-element'
  )) throw new Error('Closing frozen panel replaced the original video element');

  // Actual rendered Cinema AV UI geometry across landscape, portrait and Split View.
  // AV remains unchanged by the new More / Sources split. Chromium is not Safari.
  const cinemaViewportResults = [];
  for (const viewport of [
    { name: 'landscape', width: 1194, height: 834 },
    { name: 'portrait', width: 834, height: 1194 },
    { name: 'split-view', width: 540, height: 800 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    // Wait for viewport-driven layout to settle before comparing panel geometry.
    await page.evaluate(async () => {
      let previous = '', stable = 0;
      for (let i = 0; i < 120; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const video = document.querySelector('.netflix-player-frame video');
        const rect = video?.getBoundingClientRect();
        const current = rect ? JSON.stringify([rect.x, rect.y, rect.width, rect.height]) : '';
        stable = current && current === previous ? stable + 1 : 0;
        previous = current;
        if (stable >= 8) return;
      }
      throw new Error('Video geometry did not settle after viewport resize');
    });
    const originalVideo = await page.locator('.netflix-player-frame video').boundingBox();
    if (!originalVideo) throw new Error('Cinema video absent before ' + viewport.name + ' AV opening');
    await page.getByRole('button', { name: '画质', exact: true }).evaluate(button => button.click());
    const av = page.locator('.cinema-v4-quality-panel');
    await av.waitFor({ state: 'visible', timeout: 10000 });
    const geometry = await page.evaluate(() => {
      const panel = document.querySelector('.cinema-v4-quality-panel');
      const frame = document.querySelector('.netflix-player-frame');
      const video = frame?.querySelector('video');
      if (!panel || !frame || !video) return null;
      const rect = panel.getBoundingClientRect();
      const videoRect = video.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      return {
        panelWidth: rect.width, playerWidth: frameRect.width,
        panelRatio: rect.width / Math.max(1, frameRect.width),
        noHorizontalOverflow: panel.scrollWidth <= panel.clientWidth + 3,
        videoRect: { x: videoRect.x, y: videoRect.y, width: videoRect.width, height: videoRect.height },
        separateCardCount: panel.querySelectorAll('.cinema-av-options').length,
        episodeGridCount: document.querySelectorAll('.cinema-episode-grid').length,
        fixedTiers: [...panel.querySelectorAll('.cinema-av-options > .grid > button')].map(button => ({
          label: button.textContent?.trim() || '', disabled: button.disabled,
          selected: button.getAttribute('aria-pressed') === 'true'
        })),
        sounds: [...panel.querySelectorAll('.cinema-v4-dolby-audio-grid > button')].map(button => button.textContent?.trim() || ''),
        blurDisabled: getComputedStyle(panel).backdropFilter === 'none',
        overlayCount: document.querySelectorAll('[data-testid="cinema-startup-animation"]').length,
        addedGpuCanvasCount: panel.querySelectorAll('canvas').length,
      };
    });
    if (!geometry || !geometry.noHorizontalOverflow || geometry.separateCardCount !== 1)
      throw new Error('Cinema frameless AV layout failed at ' + viewport.name + ': ' + JSON.stringify(geometry));
    if (geometry.fixedTiers.length !== 4 ||
        !geometry.fixedTiers[0].label.startsWith('4K') ||
        !geometry.fixedTiers[1].label.includes('1080P') ||
        !geometry.fixedTiers[2].label.includes('720P') ||
        !geometry.fixedTiers[3].label.includes('智能') ||
        geometry.sounds.length !== 3 || !geometry.blurDisabled ||
        geometry.overlayCount !== 0 || geometry.addedGpuCanvasCount !== 0)
      throw new Error('Locked AV controls, capability and idle FX contract failed at ' + viewport.name + ': ' + JSON.stringify(geometry));
    if (viewport.name === 'landscape' && Math.abs(geometry.panelRatio - .35) > .04)
      throw new Error('Landscape AV panel deviates from frozen ~35 percent: ' + JSON.stringify(geometry));
    for (const prop of ['x', 'y', 'width', 'height']) {
      if (Math.abs(geometry.videoRect[prop] - originalVideo[prop]) > 2)
        throw new Error('AV layer resized underlying video at ' + viewport.name + ': ' + prop);
    }
    await page.screenshot({
      path: 'artifacts/ipad-visual-audit/cms-playback/cinema-av-' + viewport.name + '.png',
      animations: 'disabled',
    });
    cinemaViewportResults.push({ viewport, geometry });
    await page.getByRole('button', { name: '关闭画质设置' }).evaluate(button => button.click());
    await av.waitFor({ state: 'hidden' });
  }

  // Exercise the *real* IndexedDB persistence from the mocked CMS player
  // through the detail screen. Fixture UI integration, not real CMS evidence.
  const readRow = async (table, key) => page.evaluate(({ table, key }) => new Promise((resolve) => {
    const opening = indexedDB.open('libretv');
    opening.onerror = () => resolve(null);
    opening.onsuccess = () => {
      const database = opening.result;
      if (!database.objectStoreNames.contains(table)) { database.close(); resolve(null); return; }
      const transaction = database.transaction(table, 'readonly');
      const request = transaction.objectStore(table).get(key);
      request.onsuccess = () => { database.close(); resolve(request.result || null); };
      request.onerror = () => { database.close(); resolve(null); };
    };
  }), { table, key });
  const resourceKey = JSON.stringify(['friday-cms', 'ipad-cms-gate-fixture']);
  let history = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    history = await readRow('history', resourceKey);
    if (history?.episodeIndex === 1) break;
    await page.waitForTimeout(500);
  }
  if (history?.episodeIndex !== 1 || history?.title !== 'Cinema CMS 绑定测试') {
    throw new Error('Latest CMS episode was not persisted in real IndexedDB history: ' + JSON.stringify(history));
  }
  await page.route('**/api/tmdb/match?*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: '{"match":null}',
  }));
  const detailParams = new URLSearchParams({
    source: 'friday-cms', id: 'ipad-cms-gate-fixture',
    title: 'Cinema CMS 绑定测试', sourceUrl: provider,
  });
  await page.goto(base + '/ipad-edition/detail?' + detailParams, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const addButton = page.getByRole('button', { name: '加入收藏' });
  await addButton.waitFor({ state: 'visible', timeout: 30000 });
  await addButton.click();
  await page.getByRole('button', { name: '取消收藏' }).waitFor({ state: 'visible', timeout: 10000 });
  let favorite = await readRow('favorites', resourceKey);
  if (favorite?.title !== 'Cinema CMS 绑定测试') {
    throw new Error('CMS favorite did not persist in IndexedDB');
  }
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  const removeButton = page.getByRole('button', { name: '取消收藏' });
  await removeButton.waitFor({ state: 'visible', timeout: 30000 });
  await removeButton.click();
  await page.getByRole('button', { name: '加入收藏' }).waitFor({ state: 'visible', timeout: 10000 });
  favorite = await readRow('favorites', resourceKey);
  if (favorite) throw new Error('CMS favorite removal did not persist');
  const historyAfter = await readRow('history', resourceKey);
  if (historyAfter?.episodeIndex !== 1) throw new Error('Favorite flow erased playback history');
  console.log(JSON.stringify({
    result: 'PASS', mode: 'synthetic Playwright Chromium',
    lookupCount, retainedDuringLookup, retainedAfterLookup,
    noLegacyUi: true, frozenPanelGeometryRestored: true, frozenPanelVideoRetained: true, cinemaViewportResults, historyPersisted: true,
    favoriteAddedReloadedAndRemoved: true, historyPreservedAfterFavoriteFlow: true,
    realCmsStreamPlayback: 'NOT TESTED', physicalIpadSafari: 'NOT TESTED',
  }));
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
} finally {
  await browser.close();
}
