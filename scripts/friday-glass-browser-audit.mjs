import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(process.env.FRIDAY_PLAYWRIGHT_PACKAGE ?? import.meta.url);
const { chromium } = require('playwright');
const candidate = process.env.FRIDAY_AUDIT_URL;
const baseline = process.env.FRIDAY_BASELINE_URL;
const mediaPath = process.env.FRIDAY_MEDIA_FIXTURE;
assert(candidate, 'Set FRIDAY_AUDIT_URL to the running LibreTV instance');

const browser = await chromium.launch({
  executablePath: process.env.FRIDAY_CHROMIUM || undefined,
});
const results = [];
const settings = [
  { width: 390, height: 844, prefix: '' },
  { width: 834, height: 1194, prefix: '/ipad-edition' },
  { width: 1194, height: 834, prefix: '/ipad-edition' },
  { width: 1440, height: 900, prefix: '' },
];

async function checkAppearance(viewport, colorScheme) {
  const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, colorScheme, reducedMotion: 'reduce' });
  try {
    await page.addInitScript(() => {
      window.fridayCLS = 0;
      if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.fridayCLS += entry.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      }
    });
    const url = new URL(viewport.prefix + '/settings', candidate);
    const response = await page.goto(url.href);
    assert(response?.ok(), `Could not load ${url.pathname} (HTTP ${response?.status()})`);
    try {
      await page.waitForFunction(() => document.documentElement.dataset.fridayGlass, undefined, { timeout: 15000 });
    } catch {
      // Worker and asset caches can warm independently immediately after deployment.
      url.searchParams.set('friday_audit_version', String(Date.now()));
      const retry = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      assert(retry?.ok(), `Could not reload ${url.pathname} (HTTP ${retry?.status()})`);
      await page.waitForFunction(() => document.documentElement.dataset.fridayGlass);
    }
    assert.equal(await page.locator('html').evaluate((el) => el.classList.contains('dark')), colorScheme === 'dark');
    if (viewport.prefix) {
      const capsule = page.locator('.ipad-nav__topbar-inner');
      const button = capsule.locator('.ipad-nav__menu-button');
      assert.equal(await button.getAttribute('aria-expanded'), 'false');
      await button.click();
      const sidebar = page.locator('.ipad-nav__sidebar.is-open');
      await sidebar.waitFor();
      await sidebar.evaluate(async (element) => {
        const main = element.parentElement.querySelector('main');
        const prior = main.style.minHeight;
        try {
          main.style.minHeight = `${main.offsetHeight + 400}px`;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        } finally {
          main.style.minHeight = prior;
        }
      });
      assert.equal(await button.getAttribute('aria-expanded'), 'true', 'Content height changes must preserve the open sidebar');
      assert.equal(await capsule.locator('.friday-drag-selection__lens').evaluate((el) => el.getAnimations().length), 0);
      await page.keyboard.press('Escape');
      await sidebar.waitFor({ state: 'hidden' });
    }
    await page.getByRole('button', { name: '外观模式' }).click();
    await page.getByRole('combobox', { name: '渲染质量' }).selectOption('safe');
    await page.waitForFunction(() => document.documentElement.dataset.fridayGlass === 'safe');
    await page.getByText('环境玻璃预览', { exact: true }).click();
    await page.getByRole('button', { name: colorScheme === 'dark' ? '海洋' : '冰雪' }).click();
    const material = page.locator('[data-friday-material="ambient"]');
    const contrast = await material.evaluate((element) => {
      const css = getComputedStyle(element);
      const rgb = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number);
      const luminance = (color) => rgb(color).map((v) => {
        const n = v / 255;
        return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
      }).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
      const scores = [luminance(css.color), luminance(css.backgroundColor)].sort((a, b) => b - a);
      return (scores[0] + .05) / (scores[1] + .05);
    });
    const cls = await page.evaluate(() => window.fridayCLS);
    assert(contrast >= 4.5, `Solid ambient contrast fell below 4.5:1 (${contrast})`);
    assert(cls <= .1, `Settings CLS exceeded .1 (${cls})`);
    await page.reload();
    await page.getByRole('button', { name: '外观模式' }).click();
    assert.equal(await page.getByRole('combobox', { name: '渲染质量' }).inputValue(), 'safe');
    await page.getByRole('button', { name: '恢复玻璃默认设置' }).click();
    assert.equal(await page.getByRole('combobox', { name: '渲染质量' }).inputValue(), 'auto');
    results.push({ route: viewport.prefix + '/settings', width: viewport.width, colorScheme, contrast, cls });
  } finally {
    await page.close();
  }
}

async function checkMotion() {
  const page = await browser.newPage({ viewport: { width: 1194, height: 834 }, reducedMotion: 'no-preference' });
  try {
    await page.goto(new URL('/ipad-edition/search', candidate).href);
    const capsule = page.locator('.ipad-nav__topbar-inner');
    const marker = capsule.locator('.friday-drag-selection__lens');
    await marker.waitFor();
    await page.waitForFunction(() => document.documentElement.dataset.fridayMotion === 'full');
    // Capture the animation before its short lifetime elapses, even on a busy runner.
    const motion = await capsule.evaluate((element) => new Promise((resolve) => {
      const highlight = element.querySelector('.friday-drag-selection__lens');
      const intervals = [];
      let previous;
      const observe = (timestamp) => {
        animated ||= highlight.getAnimations().length > 0;
        if (previous !== undefined) intervals.push(timestamp - previous);
        previous = timestamp;
        if (intervals.length < 24) {
          requestAnimationFrame(observe);
          return;
        }
        intervals.sort((a, b) => a - b);
        resolve({ animated, medianFps: 1000 / intervals[12] });
      };
      element.querySelector('.ipad-nav__menu-button').click();
      let animated = false;
      requestAnimationFrame(observe);
    }));
    assert(motion.animated, 'Capsule selection did not animate');
    results.push({ route: '/ipad-edition/search', motion });
  } finally {
    await page.close();
  }
}

/** A direct pointer drag follows the lens and activates only after release. */
async function checkDraggableNavigation() {
  const desktop = await browser.newPage({ viewport: { width: 1194, height: 834 }, reducedMotion: 'no-preference' });
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
  });
  try {
    await desktop.goto(new URL('/ipad-edition', candidate).href);
    const bar = desktop.locator('.ipad-nav__topbar-inner');
    const lens = bar.locator('.friday-drag-selection__lens');
    await lens.waitFor();
    await bar.locator('.friday-navigation-lens[data-reduced-motion="false"]').waitFor();
    const material = await bar.evaluate(element => {
      const css = getComputedStyle(element);
      const lens = element.querySelector('.friday-drag-selection__lens');
      const shape = element.getBoundingClientRect();
      const backdrop = getComputedStyle(element.querySelector('.friday-navigation-lens__backdrop'));
      return { background: css.backgroundColor, blur: backdrop.backdropFilter || backdrop.webkitBackdropFilter,
        border: css.borderTopColor, lens: lens ? getComputedStyle(lens).backgroundColor : '',
        width: shape.width, height: shape.height, left: shape.left, viewport: innerWidth };
    });
    const alpha = color => {
      const values = color.match(/[\d.]+/g) ?? [];
      return values.length >= 4 ? Number(values[3]) : 1;
    };
    assert(Math.abs(alpha(material.background) - .01) < .002, 'Desktop fill must remain 1%');
    assert(Math.abs(alpha(material.border) - .24) < .002, 'Desktop edge must remain 24%');
    assert(Math.abs(alpha(material.lens) - .11) < .002, 'Desktop selected lens fill must remain 11%');
    assert(material.blur.includes('blur(1px)') && (material.blur.includes('115%') || material.blur.includes('1.15')), 'Desktop blur/saturation differ from locked 1px/115%');
    assert(Math.abs(material.width - 360) < 2, 'Desktop width must be 360px');
    assert(Math.abs(material.height - 45) < 1, 'Desktop height must remain 45px');
    assert(Math.abs(material.left + material.width / 2 - material.viewport / 2) < 2, 'Desktop capsule must be centered');
    const r = await bar.boundingBox();
    assert(r);
    const center = (index) => r.x + (index + .5) * (r.width / 4);
    const y = r.y + r.height / 2;
    await desktop.mouse.move(center(1), y);
    await desktop.mouse.down();
    await bar.locator('.friday-navigation-lens[data-phase="lift"]').waitFor();
    await desktop.mouse.up();
    await bar.locator('.friday-navigation-lens[data-phase="snap"]').waitFor();
    await bar.locator('.friday-navigation-lens[data-phase="rest"]').waitFor();
    await desktop.mouse.move(center(1), y);
    await desktop.mouse.down();
    await desktop.mouse.move((center(1) + center(2)) / 2, y, { steps: 4 });
    await desktop.waitForFunction(() => (() => { const el = document.querySelector('.ipad-nav__topbar-inner .friday-drag-selection__lens'); return el && (el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; })(el) > 37.5; })());
    const during = await lens.evaluate((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; }));
    assert(during > 37.5 && during < 62.6, 'Desktop highlight must follow the pointer before release');
    assert.equal(new URL(desktop.url()).pathname, '/ipad-edition', 'Dragging cannot navigate before release');
    await desktop.mouse.move(center(2), y);
    await desktop.mouse.up();
    await desktop.waitForURL('**/ipad-edition/search');
    await desktop.waitForFunction(() => { const el = document.querySelector('.ipad-nav__topbar-inner .friday-drag-selection__lens'); return el && Math.abs((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; })(el) - 62.5) < 1; });
    const snapped = await lens.evaluate((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; }));
    assert(Math.abs(snapped - 62.5) < 1, 'Desktop selected lens must snap to search center');

    await mobile.goto(new URL('/ipad-edition', candidate).href);
    const dock = mobile.locator('body > nav.friday-ipad-mobile-dock');
    await dock.waitFor({ state: 'visible' });
    const mobileSelection = dock.locator('.friday-navigation-lens');
    await mobileSelection.and(mobile.locator('[data-reduced-motion="false"]')).waitFor();
    const mobileLens = dock.locator('.friday-drag-selection__lens');
    await mobileLens.waitFor();
    assert.equal(await dock.locator('.friday-v6-optics').count(), 0, 'iPhone navigation must not mount desktop GPU optics');
    const mobileStyle = await dock.evaluate(element => {
      const css = getComputedStyle(element);
      const lens = element.querySelector('.friday-drag-selection__lens');
      const box = element.getBoundingClientRect();
      const backdrop = getComputedStyle(element.querySelector('.friday-navigation-lens__backdrop'));
      return { background: css.backgroundColor, blur: backdrop.backdropFilter || backdrop.webkitBackdropFilter,
        border: css.borderTopColor, lens: lens ? getComputedStyle(lens).backgroundColor : '',
        width: box.width, height: box.height, left: box.left, viewport: innerWidth };
    });
    assert(Math.abs(alpha(mobileStyle.background) - .06) < .002, 'Mobile fill must remain 6%');
    assert(Math.abs(alpha(mobileStyle.border) - .02) < .002, 'Mobile edge must remain 2%');
    assert(Math.abs(alpha(mobileStyle.lens) - .22) < .002, 'Mobile selected lens fill must remain 22%');
    assert(mobileStyle.blur.includes('blur(4px)') && (mobileStyle.blur.includes('105%') || mobileStyle.blur.includes('1.05')), 'Mobile blur/saturation differ from locked 4px/105%');
    assert(Math.abs(mobileStyle.width - mobileStyle.viewport * .96) < 2, 'Mobile width must remain 96%');
    assert(Math.abs(mobileStyle.height - 58) < 1, 'Mobile height must remain 58px');
    assert(Math.abs(mobileStyle.left + mobileStyle.width / 2 - mobileStyle.viewport / 2) < 2, 'Mobile dock must be centered');
    const m = await dock.boundingBox();
    assert(m);
    const fromX = m.x + m.width / 8, toX = m.x + m.width * 3 / 8, my = m.y + m.height / 2;
    const touch = await mobile.context().newCDPSession(mobile);
    try {
      const point = (x) => ({ x, y: my, id: 1 });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(fromX)] });
      await mobileSelection.and(mobile.locator('[data-phase="lift"]')).waitFor();
      for (let i = 1; i <= 6; i++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(fromX + (toX - fromX) * i / 6)] });
      assert.equal(new URL(mobile.url()).pathname, '/ipad-edition', 'Mobile drag cannot navigate before release');
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await mobile.waitForURL('**/ipad-edition/search');
      await mobile.waitForFunction(() => { const el = document.querySelector('nav.friday-ipad-mobile-dock .friday-drag-selection__lens'); return el && Math.abs((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; })(el) - 37.5) < 1; });
      assert(Math.abs(await mobileLens.evaluate((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; })) - 37.5) < 1);
    } finally {
      await touch.detach();
    }
    await dock.getByRole('link', { name: '设置' }).tap();
    await mobile.waitForURL('**/ipad-edition/settings');
    await dock.getByRole('link', { name: '我的' }).tap();
    await mobile.waitForURL('**/ipad-edition/library');
    results.push({ route: 'Friday draggable navigation', desktop: material, mobile: mobileStyle, desktopSnap: snapped });
  } finally {
    await desktop.close();
    await mobile.close();
  }
}

async function checkUnifiedIpadNavigation() {
  for (const phone of [true, false]) {
    const page = await browser.newPage({
      viewport: { width: 440, height: 956 },
      hasTouch: true,
      userAgent: phone ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1' : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15',
    });
    try {
      for (const suffix of ['', '/search', '/settings', '/library']) {
        await page.goto(new URL('/ipad-edition' + suffix, candidate).href);
        const dock = page.locator(phone ? 'nav.friday-ipad-mobile-dock' : '.ipad-nav__topbar-inner');
        await dock.waitFor({ state: 'visible' });
        assert.equal(await dock.count(), 1);
        assert.equal(await page.locator(phone ? '.ipad-nav__topbar-inner' : 'nav.friday-ipad-mobile-dock').count(), 0);
        const style = await dock.evaluate(el => ({ pointer: getComputedStyle(el).pointerEvents, height: el.getBoundingClientRect().height }));
        assert.notEqual(style.pointer, 'none', 'Navigation must accept input on every route');
        assert(Math.abs(style.height - (phone ? 58 : 45)) < 1, 'Frozen navigation height must match on every route');
        if (phone) assert.equal(await dock.locator('a[aria-current="page"]').getAttribute('href'), '/ipad-edition' + suffix);
        if (phone && suffix === '') {
          const bounds = await dock.boundingBox();
          assert(bounds);
          const lens = dock.locator('.friday-drag-selection__lens');
          const x = fraction => bounds.x + bounds.width * fraction;
          const y = bounds.y + bounds.height / 2;
          const touch = await page.context().newCDPSession(page);
          const point = fraction => ({ x: x(fraction), y, id: 1 });
          try {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(.375)] });
            await dock.locator('.friday-navigation-lens[data-phase="lift"]').waitFor();
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.52)] });
            await page.waitForFunction(() => {
              const el = document.querySelector('nav.friday-ipad-mobile-dock .friday-drag-selection__lens');
              return el?.parentElement?.dataset.phase === 'drag' && Math.abs((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; })(el) - 52) < 2;
            });
            assert.equal(new URL(page.url()).pathname, '/ipad-edition');
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.85)] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await page.waitForURL('**/ipad-edition/library');
            await page.waitForFunction(() => { const el = document.querySelector('nav.friday-ipad-mobile-dock .friday-drag-selection__lens'); return el && Math.abs((el => { const r = el.getBoundingClientRect(); const bar = el.parentElement.parentElement.getBoundingClientRect(); return (r.left + r.width / 2 - bar.left) / bar.width * 100; })(el) - 87.5) < 1; });
            await dock.locator('.friday-navigation-lens[data-phase="rest"]').waitFor();
            await page.waitForFunction(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0.22)',
              await lens.elementHandle());
            assert.equal(await dock.locator('a[aria-current="page"]').evaluate(el => getComputedStyle(el).color), 'rgb(100, 210, 255)');
            await dock.getByRole('link', { name: '搜索' }).tap();
            await page.waitForURL('**/ipad-edition/search');
          } finally { await touch.detach(); }
        }
      }
    } finally { await page.close(); }
  }
}

async function checkPlayback(url, body, verifyTouchSeek = false) {
  const page = await browser.newPage({ viewport: { width: 1194, height: 834 }, hasTouch: true });
  try {
    const sourceUrl = 'https://preview.invalid/api.php/provide/vod';
    const mediaUrl = 'https://media.preview.invalid/friday-audit.webm';
    await page.route('**/api/status', (route) => route.fulfill({ json: {
      passwordRequired: false, verified: true, defaultSources: [], defaultLiveSources: [], defaultSubscriptions: [],
    } }));
    await page.route('**/api/detail?*', (route) => route.fulfill({ json: {
      episodes: [mediaUrl],
      episodeItems: [{ title: '玻璃性能样片', url: mediaUrl }],
      videoInfo: { title: '玻璃性能样片', sourceKey: 'friday-cms', sourceName: 'Preview Fixture', sourceUrl },
    } }));
    await page.route(mediaUrl, (route) => {
      const headers = { 'accept-ranges': 'bytes', 'access-control-allow-origin': '*' };
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
      if (!range) return route.fulfill({ contentType: 'video/webm', headers, body });
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      if (start > end) {
        return route.fulfill({ status: 416, headers: { ...headers, 'content-range': `bytes */${body.length}` } });
      }
      return route.fulfill({
        status: 206, contentType: 'video/webm',
        headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}` },
        body: body.subarray(start, end + 1),
      });
    });
    const watch = new URL('/ipad-edition/watch', url);
    watch.search = new URLSearchParams({ source: 'friday-cms', id: 'ipad-preview-fixture', index: '0', title: '玻璃性能样片', sourceUrl });
    await page.goto(watch.href);
    const video = page.locator('.netflix-player-frame video').first();
    await video.waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('.netflix-player-frame video')?.readyState >= 2);
    await video.evaluate(async (element) => {
      element.muted = true;
      await element.play();
    });
    await page.waitForFunction(() => {
      const video = document.querySelector('.netflix-player-frame video');
      return video?.currentTime >= 4;
    });
    const playback = await video.evaluate((element) => {
      const { totalVideoFrames, droppedVideoFrames } = element.getVideoPlaybackQuality();
      return {
        decodedFrames: totalVideoFrames,
        droppedFrames: droppedVideoFrames,
        protected: document.documentElement.dataset.fridayPlayback === 'protected',
      };
    });
    assert(playback.decodedFrames > 0, 'Browser did not decode the media fixture');
    if (!verifyTouchSeek) return playback;
    await video.evaluate((element) => element.pause());
    const slider = page.getByRole('slider', { name: '播放进度' });
    await slider.scrollIntoViewIfNeeded();
    const bounds = await slider.boundingBox();
    const duration = await video.evaluate((element) => element.duration);
    const before = await video.evaluate((element) => element.currentTime);
    assert(bounds && Number.isFinite(duration), 'Seek surface or media duration is missing');
    const y = bounds.y + bounds.height / 2;
    const hit = await slider.evaluate((element, point) =>
      element.contains(document.elementFromPoint(point.x, point.y)),
    { x: bounds.x + bounds.width / 2, y });
    assert(hit, 'Another control intercepts the seek surface');
    const touch = await page.context().newCDPSession(page);
    const point = (fraction) => ({ x: bounds.x + bounds.width * fraction, y, id: 1 });
    try {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(.5)] });
      for (const fraction of [.56, .62, .68, .74, .8]) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(fraction)] });
      }
      const whileDragging = await video.evaluate((element) => element.currentTime);
      assert(Math.abs(whileDragging - before) < .2, 'Video seek must wait for touch release');
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForFunction((expected) => {
        const video = document.querySelector('.netflix-player-frame video');
        return video && Math.abs(video.currentTime - expected) < .3 && !video.seeking;
      }, .8 * duration, { timeout: 5000 });
    } finally {
      await touch.detach();
    }
    return { ...playback, scrubBefore: before, scrubAfter: await video.evaluate((element) => element.currentTime) };
  } finally {
    await page.close();
  }
}



async function checkFridayV6Optics() {
  const page = await browser.newPage({ viewport: { width: 1194, height: 834 }, reducedMotion: 'no-preference' });
  try {
    const url = new URL('/ipad-edition?friday_v6_audit=1', candidate);
    const response = await page.goto(url.href);
    assert(response?.ok(), 'V6 page must be reachable');
    const glAvailable = await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')));
    assert(glAvailable, 'WebGL2 is required for Friday V6 optical acceptance');
    await page.locator('.ipad-nav__topbar-inner .friday-navigation-lens').waitFor();
    await page.evaluate(async () => {
      // A deterministic CORS-safe photographic-pattern fixture verifies that
      // the real page renderer fetches/decodes and samples image pixels.
      const testCanvas = document.createElement('canvas');
      testCanvas.width = 256; testCanvas.height = 128;
      const context = testCanvas.getContext('2d');
      const gradient = context.createLinearGradient(0, 0, 256, 128);
      gradient.addColorStop(0, '#172b52');
      gradient.addColorStop(.4, '#e49b67');
      gradient.addColorStop(.7, '#4dcbd5');
      gradient.addColorStop(1, '#33214d');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 256, 128);
      let media = document.querySelector('.ipad-edition__cinema-hero-media');
      if (!media) {
        media = document.createElement('div');
        media.className = 'ipad-edition__cinema-hero-media';
        media.style.cssText = 'position:fixed;inset:0;z-index:-1;pointer-events:none;';
        document.querySelector('.ipad-edition__main').prepend(media);
      }
      const fixture = document.createElement('img');
      fixture.className = 'poster-engine__image';
      fixture.alt = '';
      fixture.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;opacity:0;pointer-events:none;';
      fixture.src = testCanvas.toDataURL('image/png');
      media.prepend(fixture);
      await fixture.decode();
    });
    const bar = page.locator('.ipad-nav__topbar-inner');
    const lens = bar.locator('.friday-navigation-lens');
    const r = await bar.boundingBox();
    assert(r, 'Desktop navigation bounds must exist');
    const x = index => r.x + r.width * (index + .5) / 4;
    const y = r.y + r.height / 2;
    await page.mouse.move(x(1), y);
    await page.mouse.down();
    await page.waitForFunction(() => document.querySelector('.ipad-nav__topbar-inner .friday-navigation-lens')?.dataset.v6Optics === 'ready', undefined, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('.ipad-nav__topbar-inner .friday-navigation-lens')?.dataset.v6Live === 'true');
    await page.mouse.move(x(2), y, { steps: 12 });
    await page.waitForFunction(() => Number(document.querySelector('.friday-v6-optics')?.dataset.v6Frames) >= 6);
    const optical = await lens.evaluate(el => {
      const canvas = el.querySelector('canvas.friday-v6-optics');
      const gl = canvas?.getContext('webgl2');
      return {
        source: el.dataset.v6Source,
        frames: Number(canvas?.dataset.v6Frames),
        fps: Number(canvas?.dataset.v6Fps || 0),
        refractionDifference: Number(canvas?.dataset.v6RefractionDifference || 0),
        version: Number(el.dataset.v6ImageVersion || 0),
        gpu: Boolean(gl?.getParameter(gl.VERSION)),
        canvasWidth: canvas?.width,
      };
    });
    assert.equal(optical.source, 'hero-image', 'Real fetched image must be sampled');
    assert(optical.gpu && optical.canvasWidth > 0, 'WebGL2 program must be active');
    assert(optical.refractionDifference > 0, 'V6 pixel output must differ from the original image');
    assert(optical.frames >= 6, 'V6 renderer must draw multiple motion frames');
    await page.waitForFunction(() => Number(document.querySelector('.friday-v6-optics')?.dataset.v6Fps) > 0);
    const fps = Number(await bar.locator('.friday-v6-optics').getAttribute('data-v6-fps'));
    assert(fps >= 24, 'V6 software-accelerated Chromium motion must sustain at least 24 FPS');
    optical.fps = fps;
    const iconOpacity = await bar.locator('a svg').first().evaluate(el => getComputedStyle(el).opacity);
    assert.equal(iconOpacity, '0', 'GPU must own rendered icon pixels during gesture');
    assert.equal(new URL(page.url()).pathname, '/ipad-edition', 'Dragging must not navigate before release');
    await page.mouse.up();
    await page.waitForURL('**/ipad-edition/search');
    await bar.locator('.friday-navigation-lens[data-phase="rest"]').waitFor();
    assert.equal(await bar.locator('.friday-navigation-lens').getAttribute('data-v6-live'), 'false');
    results.push({ route: 'Friday V6 optical renderer', optical });
  } finally {
    await page.close();
  }
}

async function checkV12GlassLab() {
  const page = await browser.newPage({
    viewport: { width: 1194, height: 834 },
    reducedMotion: 'no-preference',
  });
  try {
    const response = await page.goto(new URL('/ipad-edition/glass-lab', candidate).href);
    assert(response?.ok(), 'Friday V1.2 Glass Lab did not load');
    await page.waitForFunction(() => ['optical', 'native', 'webkit'].includes(document.documentElement.dataset.fridayGlass));
    const samples = page.locator('.liquid-glass[data-friday-material]').filter({ hasText: 'Friday · V1.2' });
    await samples.first().waitFor();
    assert.equal(await samples.count(), 6, 'Six material samples must be visible');
    const materials = await samples.evaluateAll(elements => elements.map(element => ({
      material: element.getAttribute('data-friday-material'),
      background: getComputedStyle(element).backgroundColor,
    })));
    assert.deepEqual(materials.map(item => item.material),
      ['regular', 'clear', 'frosted', 'cinema', 'ambient', 'solid']);
    assert.notEqual(materials[1].background, materials[2].background,
      'Clear and Frosted must have visibly distinct CSS fill');
    assert.notEqual(materials[0].background, materials[5].background,
      'Regular and Solid must not share the same fill');
    const difference = page.locator('output[data-refraction-pixel-difference]');
    await page.waitForFunction(() =>
      Number(document.querySelector('[data-refraction-pixel-difference]')
        ?.getAttribute('data-refraction-pixel-difference')) > 0);
    const enabledPixels = Number(await difference.getAttribute('data-refraction-pixel-difference'));
    await page.getByRole('button', { name: '关闭折射（对照原图）' }).click();
    await page.waitForFunction(() => document.querySelector('[data-refraction-pixel-difference]')
      ?.getAttribute('data-refraction-pixel-difference') === '0');
    await page.getByRole('button', { name: '开启折射' }).click();
    await page.waitForFunction(() =>
      Number(document.querySelector('[data-refraction-pixel-difference]')
        ?.getAttribute('data-refraction-pixel-difference')) > 0);
    await page.getByRole('combobox', { name: 'Friday 玻璃主题' }).selectOption('dark');
    await page.waitForFunction(() => document.documentElement.dataset.fridayTheme === 'dark');
    await page.getByRole('combobox', { name: 'Friday 玻璃主题' }).selectOption('light');
    await page.waitForFunction(() => document.documentElement.dataset.fridayTheme === 'light');
    await page.getByRole('combobox', { name: 'Friday 玻璃主题' }).selectOption('system');
    results.push({ route: '/ipad-edition/glass-lab', materials, enabledPixels, controlPixels: 0 });
  } finally {
    await page.close();
  }
}

try {
  for (const viewport of settings) {
    for (const scheme of ['light', 'dark']) {
      console.error(`Checking ${viewport.prefix || '/'} settings at ${viewport.width} × ${viewport.height} (${scheme})`);
      await checkAppearance(viewport, scheme);
    }
  }
  await checkMotion();
  await checkDraggableNavigation();
  await checkFridayV6Optics();
  await checkUnifiedIpadNavigation();
  await checkV12GlassLab();
  if (mediaPath) {
    const body = await fs.readFile(mediaPath);
    const test = await checkPlayback(candidate, body, true);
    assert(test.protected, 'The player did not enter the protected rendering mode');
    const reference = baseline ? await checkPlayback(baseline, body) : null;
    if (reference) {
      const ratio = ({ droppedFrames, decodedFrames }) => droppedFrames / decodedFrames;
      assert(ratio(test) <= ratio(reference) + .05, 'Dropped video-frame rate regressed by over five percentage points');
    }
    results.push({ route: '/ipad-edition/watch', media: 'controlled WebM fixture', test, baseline: reference });
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
