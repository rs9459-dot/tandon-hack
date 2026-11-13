// Synthetic GPT responses: this harness never makes paid model calls.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const out = 'output/playwright/gpt-summary'; await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const requests = [], errors = [], results = [];
let releaseOld, releasePending;
const fixture = bin => ({ bin, status: 'complete', headline: `Summary for ${bin}`, summary: 'The published records describe an open elevator filing and a resolved energy report.', paragraphs: [`GPT fixture ${bin}: an elevator inspection filing remains active.`, 'An energy reporting record is dismissed. This describes agency status, not a physical inspection.'], sections: [], limitations: [], retrievedAt: '2026-11-12T20:00:00Z', generation: { provider: 'openai', model: 'mocked-model' } });
await context.route('https://data.cityofnewyork.us/**', route => route.fulfill({ contentType: 'application/json', body: '[]' }));
await context.route('https://geosearch.planninglabs.nyc/**', route => route.fulfill({ contentType: 'application/json', body: '{"features":[]}' }));
await context.route('**/api/building-summary', async route => {
  const body = route.request().postDataJSON(); requests.push(body);
  if (body.bin === '1000101') await new Promise(resolve => { releasePending = resolve; });
  if (body.bin === '1000103') await new Promise(resolve => { releaseOld = resolve; });
  if (body.bin === '1000102') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'No key in this test' } }) });
  const result = fixture(body.bin);
  if (body.bin === '1000105') result.bin = '1000999';
  if (body.bin === '1000104') result.paragraphs.push('<img src=x onerror="window.gptInjected=true">');
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(result) }).catch(() => {});
});
const page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message));
async function check(name, fn) { await fn(); results.push(name); console.log('PASS', name); }
async function choose(bin) {
  await page.evaluate(bin => { const input = document.getElementById('records-bin-input'); input.value = bin; document.getElementById('records-bin-form').requestSubmit(); }, bin);
}
try {
  await check('selection immediately requests one server GPT summary and puts it above the rating', async () => {
    await page.goto(`${base}?view=records&bin=1000101`);
    await page.waitForFunction(() => document.querySelector('.building-review')?.dataset.gptStatus === 'loading');
    await page.locator('.review-rating').waitFor();
    assert.equal(requests.filter(row => row.bin === '1000101').length, 1);
    assert.deepEqual(requests[0], { bin: '1000101' });
    assert.ok(await page.locator('.building-review').evaluate(node => !!(node.compareDocumentPosition(document.querySelector('.review-rating')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    releasePending();
    await page.waitForFunction(() => document.querySelector('.building-review')?.dataset.mode === 'gpt');
    assert.match(await page.locator('.building-review h2').textContent(), /GPT building summary/);
    assert.match(await page.locator('.building-review').textContent(), /elevator inspection filing remains active/);
  });
  await check('missing server configuration retains a clearly labeled local summary', async () => {
    await choose('1000102');
    await page.waitForFunction(() => document.querySelector('.building-review')?.dataset.gptStatus === 'unavailable');
    assert.equal(await page.locator('.building-review').getAttribute('data-mode'), 'local');
    assert.match(await page.locator('.building-review').textContent(), /GPT summary is unavailable.*local record summary/);
  });
  await check('late GPT results cannot replace a newly selected building and text is escaped', async () => {
    await choose('1000103');
    await page.waitForFunction(() => document.querySelector('.building-review')?.dataset.gptStatus === 'loading');
    await choose('1000104');
    await page.waitForFunction(() => document.querySelector('.building-review')?.dataset.mode === 'gpt');
    releaseOld(); await page.waitForTimeout(100);
    assert.equal(await page.locator('.building-review').getAttribute('data-bin'), '1000104');
    assert.doesNotMatch(await page.locator('.building-review').textContent(), /GPT fixture 1000103/);
    assert.equal(await page.locator('.building-review img').count(), 0);
    assert.equal(await page.evaluate(() => window.gptInjected), undefined);
  });
  await check('a response for a different BIN is rejected instead of being presented as GPT evidence', async () => {
    await choose('1000105');
    await page.waitForFunction(() => document.querySelector('.building-review')?.dataset.gptStatus === 'error');
    assert.equal(await page.locator('.building-review').getAttribute('data-mode'), 'local');
    assert.doesNotMatch(await page.locator('.building-review').textContent(), /Summary for 1000999/);
  });
  await check('the 3D selected-building panel shows summary before rating and model facts', async () => {
    await page.evaluate(() => localStorage.removeItem('sign-nyc:building-searches:v1'));
    await page.goto(`${base}?quality=low`);
    await page.waitForFunction(() => !!window.__BUILDING_EXPLORER, { timeout: 45000 });
    await page.evaluate(() => window.__BUILDING_EXPLORER.showCase());
    await page.waitForFunction(() => document.querySelector('#building-summary .building-review')?.dataset.mode === 'gpt', { timeout: 45000 });
    const position = await page.evaluate(() => {
      const summary = document.querySelector('#building-summary'), rating = document.querySelector('#review-rating'), facts = document.querySelector('.fact-grid');
      return { summary: summary.getBoundingClientRect().top, rating: rating.getBoundingClientRect().top, facts: facts.getBoundingClientRect().top, panel: document.querySelector('.panel').getBoundingClientRect().top, visible: !summary.hidden };
    });
    assert.ok(position.visible && position.summary < position.rating && position.rating < position.facts);
    assert.ok(position.summary < position.panel + 260, 'Summary starts near the top of the selected panel.');
    await page.screenshot({ path: `${out}/map-summary-first.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: `${out}/phone-summary-first.png` });
  });
  assert.deepEqual(errors, []);
} finally {
  releaseOld?.(); releasePending?.();
  await fs.writeFile(`${out}/results.json`, JSON.stringify({ results, requests, errors }, null, 2));
  await browser.close();
}
