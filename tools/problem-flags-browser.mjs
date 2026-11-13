// Synthetic, BIN-scoped evidence: this does not assert findings about real properties.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const output = 'output/playwright/problem-flags';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
// Deterministic checks must never call the paid GPT endpoint.
await page.route('**/api/building-summary', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'GPT intentionally disabled in this fixture.' } }) }));
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(`${base}?view=records`);
  await page.locator('main').waitFor();
  await page.evaluate(async () => {
    const { createLivePanel } = await import('/src/explorer/live-panel.js');
    const container = document.createElement('div'); container.id = 'flag-test';
    document.querySelector('main').append(container);
    window.flagPanel = createLivePanel({ container });
    const bin = '1000002';
    const sections = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'].map(key => ({
      key, label: `Fixture ${key}`, sourceUrl: 'https://data.cityofnewyork.us/resource/6bgk-3dad.json',
      status: 'ok', total: key === 'ecb' ? 1 : 0,
      counts: key === 'ecb' ? [{ status: 'ACTIVE', class: '1', count: 1 }] : [],
      records: key === 'ecb' ? [{ id: 'fixture-active', status: 'ACTIVE', class: '1', date: '2026-11-01', description: 'Structural crack in exterior masonry wall; inspection required.' }] : [],
    }));
    window.flagState = { status: 'matched', identity: { bin, label: 'Synthetic test building' },
      records: { bin, retrievedAt: new Date().toISOString(), sections },
      adjacency: { bin, status: 'ok', items: [], retrievedAt: new Date().toISOString() } };
    window.flagPanel.render(window.flagState);
  });
  const panel = page.locator('#flag-test .problem-flags');
  await panel.waitFor();
  assert.ok(await panel.locator('.problem-flag').count() > 0);
  assert.match(await panel.textContent(), /ACTIVE|active/);
  assert.equal(await panel.locator('.problem-flag[data-category="structural-review"]').count(), 1);
  assert.match(await panel.textContent(), /Structural crack in exterior masonry/);
  assert.doesNotMatch(await panel.locator('.problem-flags-summary').textContent(), /undefined|\[object Object\]/);
  assert.ok(await panel.locator('a[href^="https://data.cityofnewyork.us/"]').count() > 0);
  console.log('PASS active evidence automatically renders source-linked flags');

  await page.evaluate(() => {
    const section = window.flagState.records.sections.find(s => s.key === 'ecb');
    section.counts[0].status = 'RESOLVE'; section.records[0].status = 'RESOLVE';
    window.flagPanel.render(window.flagState);
  });
  assert.equal(await panel.locator('.problem-flag[data-temporal="current-snapshot"][data-category="structural-review"]').count(), 0);
  assert.match(await panel.textContent(), /resolved|historical/i);
  console.log('PASS resolved evidence is separate from current structural review');

  await page.evaluate(() => window.flagPanel.render({ status: 'loading', identity: null, records: null }));
  assert.doesNotMatch(await page.locator('#flag-test').textContent(), /fixture-active|Structural crack in exterior masonry/);
  await page.evaluate(() => window.flagPanel.render({ status: 'matched', identity: { bin: '1000003' }, records: null, loadingRecords: true }));
  assert.doesNotMatch(await page.locator('#flag-test').textContent(), /fixture-active|Structural crack in exterior masonry/);
  console.log('PASS changing buildings removes previous evidence during loading');

  await page.evaluate(() => {
    window.flagState.records.bin = '1000003';
    window.flagPanel.render(window.flagState);
  });
  assert.doesNotMatch(await page.locator('#flag-test').textContent(), /fixture-active|Structural crack in exterior masonry/);
  console.log('PASS mismatched BIN evidence is excluded');

  await page.evaluate(() => { window.flagState.records.bin = window.flagState.identity.bin; window.flagPanel.render(window.flagState); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#flag-test').scrollIntoViewIfNeeded();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${output}/mobile.png`, fullPage: true });
  console.log('PASS mobile flags fit the viewport');
  assert.deepEqual(errors, []);
  console.log('PASS no browser runtime errors');
} finally { await browser.close(); }
