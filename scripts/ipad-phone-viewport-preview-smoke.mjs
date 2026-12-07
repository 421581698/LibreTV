// Simulated Chromium phone viewports, never a physical iPhone / Safari acceptance.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import { waitForPreviewElement } from './ipad-preview-assert-page.mjs';
const require = createRequire(process.env.RUNNER_TEMP + '/ipad-audit/package.json');
const { chromium } = require('playwright');
const target = 'https://libretv-ipad-edition-preview.bggdbh.workers.dev/ipad-edition';
const cases = [
  { name: 'iphone-small', width: 354, height: 768 },
  { name: 'iphone-standard', width: 375, height: 812 },
  { name: 'iphone-390', width: 390, height: 844 },
  { name: 'iphone-large', width: 430, height: 932 },
];
const out = 'artifacts/ipad-visual-audit/phone-chromium';
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const viewport of cases) {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme,
      });
      try {
        await context.addInitScript((scheme) => {
          try { localStorage.setItem('libretv-theme', scheme); } catch { /* isolated */ }
        }, theme);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await waitForPreviewElement({ page, response, selector: '[data-ipad-edition="true"]', state: 'attached',
          outputDir: out, label: viewport.name + '-' + theme, errors });
        await page.locator('.ipad-nav__topbar').waitFor({ state: 'visible', timeout: 30000 });
        // Wait for the React click handler and compact layout to settle.
        await page.waitForFunction(() => {
          const button = document.querySelector('.ipad-nav__menu-button');
          const propsKey = button && Object.keys(button).find(key => key.startsWith('__reactProps$'));
          return Boolean(propsKey && typeof button[propsKey]?.onClick === 'function'
            && document.querySelector('[data-ipad-edition="true"]')?.getAttribute('data-ipad-layout') === 'compact');
        }, undefined, { timeout: 25000 });
        await page.evaluate(() => new Promise(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const closedInitially = await page.locator('.ipad-nav__menu-button').getAttribute('aria-expanded') === 'false';
        await page.locator('.ipad-nav__menu-button').click();
        try {
          await page.locator('.ipad-nav__sidebar.is-open').waitFor({ state: 'visible', timeout: 10000 });
        } catch (error) {
          // Never retry/mask an actual missed click; preserve evidence and fail.
          const diagnostics = await page.evaluate(() => ({
            buttonExpanded: document.querySelector('.ipad-nav__menu-button')?.getAttribute('aria-expanded'),
            sidebarClass: document.querySelector('#ipad-edition-sidebar')?.className,
            shellOpen: document.querySelector('[data-ipad-edition="true"]')?.getAttribute('data-ipad-sidebar-open'),
            layout: document.querySelector('[data-ipad-edition="true"]')?.getAttribute('data-ipad-layout'),
            pathname: location.pathname,
          }));
          await page.screenshot({ path: `${out}/FAILED-${viewport.name}-${theme}.png`, fullPage: true });
          results.push({ viewport: viewport.name, theme, failed: true,
            reason: 'drawer did not open after click', diagnostics, errors });
          throw new Error(`Drawer interaction failed on ${viewport.name}/${theme}: ${JSON.stringify(diagnostics)}; ${String(error)}`);
        }
        const opened = await page.locator('.ipad-nav__menu-button').getAttribute('aria-expanded') === 'true';
        await page.keyboard.press('Escape');
        await page.locator('.ipad-nav__sidebar.is-open').waitFor({ state: 'hidden', timeout: 10000 });
        const closedAgain = await page.locator('.ipad-nav__menu-button').getAttribute('aria-expanded') === 'false';
        const metrics = await page.evaluate(() => {
          const root = document.querySelector('.ipad-edition');
          const main = root?.querySelector('main');
          const box = root?.getBoundingClientRect();
          return {
            viewportWidth: innerWidth,
            documentWidth: document.documentElement.scrollWidth,
            rootWidth: box?.width ?? 0,
            mainWidth: main?.getBoundingClientRect().width ?? 0,
            layout: root?.getAttribute('data-ipad-layout'),
            environment: root?.getAttribute('data-environment'),
          };
        });
        await page.screenshot({ path: `${out}/${viewport.name}-${theme}.png`, fullPage: true });
        const failed = !response?.ok() || metrics.documentWidth > metrics.viewportWidth + 2 ||
          metrics.rootWidth < viewport.width * .95 || metrics.rootWidth > viewport.width + 2 ||
          !closedInitially || !opened || !closedAgain || errors.length > 0;
        results.push({ viewport: viewport.name, theme, httpStatus: response?.status() ?? null,
          ...metrics, closedInitially, opened, closedAgain, errors, failed });
        console.log(JSON.stringify(results[results.length - 1]));
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  await fs.writeFile(`${out}/report.json`, JSON.stringify({
    method: 'Chromium mobile touch emulation, not iPhone Safari hardware',
    results, failures: results.filter(item => item.failed).length,
  }, null, 2));
}
if (results.some(item => item.failed)) process.exitCode = 1;
