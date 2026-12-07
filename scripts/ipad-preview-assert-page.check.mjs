import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { waitForPreviewElement } from './ipad-preview-assert-page.mjs';

test('locator failure remains fatal and produces redacted JSON and screenshot', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ipad-preview-guard-'));
  const expected = new Error('locator.waitFor timeout');
  let screenshotPath;
  const page = {
    locator: () => ({ waitFor: async () => { throw expected; } }),
    evaluate: async () => ({ pathname: '/ipad-edition', shellFound: false,
      watchFound: false, nextErrorFound: true, bodyText: 'token=TOP_SECRET' }),
    screenshot: async ({ path }) => { screenshotPath = path; },
  };
  const response = { status: () => 503,
    headers: () => ({ 'content-type': 'text/html', 'set-cookie': 'SESSION_SECRET' }) };
  await assert.rejects(waitForPreviewElement({ page, response,
    selector: '[data-ipad-edition="true"]', state: 'attached', outputDir: dir,
    label: 'series-dark', errors: ['SECRET'] }), error => error === expected);
  assert.match(screenshotPath, /FAILED-series-dark.png$/);
  const json = await readFile(path.join(dir, 'FAILED-series-dark.json'), 'utf8');
  assert.match(json, /"status": 503/);
  assert.match(json, /"shellFound": false/);
  assert.doesNotMatch(json, /TOP_SECRET|SESSION_SECRET|SECRET|token=/);
  await rm(dir, { recursive: true, force: true });
});

test('successful locator adds no failure artifact', async () => {
  let waits = 0;
  const page = { locator: () => ({ waitFor: async () => { waits += 1; } }) };
  await waitForPreviewElement({ page, selector: '.netflix-watch', state: 'visible',
    outputDir: 'unused', label: 'ok' });
  assert.equal(waits, 1);
});
