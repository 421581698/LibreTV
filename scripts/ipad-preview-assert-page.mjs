// Fail-closed Playwright Preview diagnostics. Never log media URLs, cookies,
// raw page responses, request headers, or authentication details.
import fs from 'node:fs/promises';
import path from 'node:path';

/** Keep the exact Playwright assertion while preserving a redacted failure snapshot. */
export async function waitForPreviewElement({
  page, response, selector, state, outputDir, label, errors = [], timeout = 30000,
}) {
  try {
    await page.locator(selector).waitFor({ state, timeout });
  } catch (originalError) {
    const safeLabel = String(label).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90);
    const diagnostics = {
      label: safeLabel,
      expectedSelector: selector,
      expectedState: state,
      status: typeof response?.status === 'function' ? response.status() : null,
      contentType: typeof response?.headers === 'function'
        ? (() => {
          const type = String(response.headers()['content-type'] ?? '').split(';')[0].trim().toLowerCase();
          return ['text/html', 'application/json', 'text/plain'].includes(type) ? type : 'other';
        })()
        : null,
      pageErrorCount: errors.length,
    };
    try {
      const dom = await page.evaluate(() => {
        const text = document.body?.innerText ?? '';
        return {
          pathname: location.pathname,
          shellFound: Boolean(document.querySelector('[data-ipad-edition="true"]')),
          watchFound: Boolean(document.querySelector('.netflix-watch')),
          nextErrorFound: Boolean(document.querySelector('next-error-h1, #__next_error__')),
          bodyCharacterCount: text.length,
          hasErrorPage: /(?:internal server error|application error|worker exceeded|error 1102|error 429|too many requests)/i.test(text.slice(0, 3000)),
          htmlPresent: Boolean(document.documentElement),
        };
      });
      // Whitelist only safe types; never serialize untrusted DOM text or URL query.
      diagnostics.dom = {
        pathname: typeof dom.pathname === 'string' && dom.pathname.startsWith('/') && !/[^a-zA-Z0-9/_-]/.test(dom.pathname) ? dom.pathname : '[redacted]',
        shellFound: dom.shellFound === true,
        watchFound: dom.watchFound === true,
        nextErrorFound: dom.nextErrorFound === true,
        bodyCharacterCount: Number.isFinite(dom.bodyCharacterCount) ? dom.bodyCharacterCount : null,
        hasErrorPage: dom.hasErrorPage === true,
        htmlPresent: dom.htmlPresent === true,
      };
    } catch {
      diagnostics.domCaptureFailed = true;
    }
    await fs.mkdir(outputDir, { recursive: true });
    await fs.writeFile(path.join(outputDir, 'FAILED-' + safeLabel + '.json'), JSON.stringify(diagnostics, null, 2));
    try {
      await page.screenshot({ path: path.join(outputDir, 'FAILED-' + safeLabel + '.png'), fullPage: false, timeout: 10000 });
    } catch {
      // Screenshot failure must never replace the actual assertion failure.
    }
    console.error('Preview DOM assertion failed; redacted evidence:', JSON.stringify(diagnostics));
    throw originalError;
  }
}
