// Browser acceptance checks. Uses an isolated headless Chrome; never attaches to a user's browser.
// Run while `npm run dev` serves localhost:5219: node tools/explorer-browser.mjs
import { EXPLORER_URL, launchBrowser, mockNycServices } from './browser.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const base = EXPLORER_URL;
const output = path.resolve('output/playwright');
const productionSmoke = process.argv.includes('--production-smoke');
const includeSimulation = process.argv.includes('--simulation');
await fs.mkdir(output, { recursive: true });
const browser = await launchBrowser({ headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
// Deterministic checks must never call the paid GPT endpoint.
await context.route('**/api/building-summary', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'GPT intentionally disabled in this fixture.' } }) }));
const nycMock = await mockNycServices(context);
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.setDefaultNavigationTimeout(60000);
const errors = [], results = [], requests = [], writes = [];
page.on('request', request => {
  requests.push(new URL(request.url()).pathname);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push({ url: request.url(), method: request.method() });
});
let deliberateFailure = false;
page.on('pageerror', error => errors.push({ kind: 'pageerror', message: error.message, expected: deliberateFailure }));
// The browser logs the fixture's deliberate 503 above as a failed resource load; the summary's unavailable state is
// asserted by the app itself, so only that exact log is expected.
const disabledSummaryLog = message => /^Failed to load resource: .*\b503\b/.test(message.text())
  && new URL(message.location()?.url || 'about:blank', base).pathname === '/api/building-summary';
page.on('console', message => {
  if (message.type() === 'error') errors.push({ kind: 'console', message: message.text(), location: message.location(), expected: deliberateFailure || disabledSummaryLog(message) });
});
const log = (message, data = '') => console.log(`[${new Date().toISOString()}] ${message}`, data);
async function check(name, fn) {
  log(`CHECK ${name}`);
  const start = Date.now();
  try { await fn(); results.push({ name, pass: true, durationMs: Date.now() - start }); log(`PASS ${name}`); }
  catch (error) {
    results.push({ name, pass: false, message: error.message, durationMs: Date.now() - start });
    log(`FAIL ${name}`, error.message);
    try { await page.screenshot({ path: path.join(output, 'browser-failure.png') }); } catch {}
    throw error;
  }
}
async function ready(pageToWait = page) {
  await pageToWait.waitForFunction(() => {
    const e = window.__BUILDING_EXPLORER;
    return e && e.picker.count > 0 && e.streamer.queue.length === 0 && !e.streamer.fetching && e.streamer.outstanding === 0 && getComputedStyle(document.querySelector('#loading')).display === 'none';
  }, null, { timeout: 60000 });
}
async function selected(id) {
  await page.waitForFunction(id => window.__BUILDING_EXPLORER?.selected?.id === id, id, { timeout: 60000 });
}
async function roofPoint(id = null) {
  return page.evaluate(id => {
    const e = window.__BUILDING_EXPLORER;
    const records = id ? [e.picker.get(id)].filter(Boolean) : [...e.picker.tiles.values()].flatMap(tile => [...tile.records.values()]);
    const canvas = document.querySelector('#app canvas');
    const rect = canvas.getBoundingClientRect();
    for (const r of records) {
      const point = e.camera.position.clone().set(r.x, r.baseY + r.height + .05, r.z).project(e.camera);
      const x = rect.left + (point.x + 1) * rect.width / 2, y = rect.top + (1 - point.y) * rect.height / 2;
      if (point.z <= -1 || point.z >= 1 || x < 55 || x > 1020 || y < 180 || y > 800) continue;
      if (document.elementFromPoint(x, y) !== canvas) continue;
      if (e.picker.pick({ x: point.x, y: point.y }, e.camera)?.id !== r.id) continue;
      return { x, y, id: r.id };
    }
    return null;
  }, id);
}
async function clickRoof(id) {
  const point = await roofPoint(id);
  assert.ok(point, `No exposed roof coordinate available${id ? ` for ${id}` : ''}`);
  await page.mouse.click(point.x, point.y);
  await selected(point.id);
  return point.id;
}
const cameraPosition = () => page.evaluate(() => window.__BUILDING_EXPLORER.camera.position.toArray());
let genericId;
try {
  if (productionSmoke) {
    await check('production built viewer and Flatbush profile', async () => {
      await page.goto(base, { waitUntil: 'domcontentloaded' }); await ready();
      await page.locator('#show-case').click();
      await selected('v0.7.1:2_31:130'); await ready();
      assert.equal(await page.locator('#case-profile').isVisible(), true);
      assert.equal(await page.locator('#building-title').textContent(), '1321 Flatbush Avenue');
      assert.match(await page.locator('#case-profile').textContent(), /98/);
      assert.match(await page.locator('#case-profile').textContent(), /3120364/);
      await page.screenshot({ path: path.join(output, 'browser-production-flatbush.png') });
    });
  } else {
  await check('initial Lower Manhattan startup', async () => {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await ready();
    log('Initial snapshot', (await page.locator('#explorer').ariaSnapshot()).slice(0, 1000));
    assert.equal(await page.locator('#place-caption').textContent(), 'Lower Manhattan');
    await page.screenshot({ path: path.join(output, 'browser-manhattan.png') });
  });
  await check('viewer excludes heavy simulator and decorative assets', async () => {
    assert.equal(requests.some(url => /\/(models|textures)\//.test(url)), false, 'Lite view must not fetch model or texture banks');
    assert.equal(requests.some(url => /\/(?:src\/)?main(?:-[^/]*)?\.js$/.test(url)), false, 'Lite view must not import the simulator entry');
  });
  await check('actual canvas click selects; orbit drag does not select', async () => {
    genericId = await clickRoof();
    assert.equal(await page.locator('#no-safety').isVisible(), true);
    assert.equal(await page.locator('#case-profile').isVisible(), false);
    await page.mouse.move(650, 700); await page.mouse.down(); await page.mouse.move(700, 730, { steps: 12 }); await page.mouse.up();
    assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.selected?.id), genericId);
  });
  for (const borough of ['Manhattan', 'Brooklyn', 'Queens', 'The Bronx', 'Staten Island']) {
    await check(`borough navigation and picking: ${borough}`, async () => {
      await page.getByRole('button', { name: borough, exact: true }).click();
      await ready();
      assert.equal(await page.getByRole('button', { name: borough, exact: true }).getAttribute('aria-pressed'), 'true');
      const id = await clickRoof();
      log(`${borough} view`, await page.evaluate(() => window.__BUILDING_EXPLORER.stats()));
      assert.ok(id.startsWith('v0.7.1:'));
      await page.screenshot({ path: path.join(output, `browser-${borough.toLowerCase().replaceAll(' ', '-')}.png`) });
    });
  }
  await check('repeated borough jumps keep GPU resources bounded and idle rendering stops', async () => {
    for (const borough of ['Brooklyn', 'Queens', 'The Bronx', 'Staten Island', 'Manhattan', 'Brooklyn', 'Queens', 'The Bronx', 'Staten Island', 'Manhattan']) {
      await page.getByRole('button', { name: borough, exact: true }).click(); await ready();
      const stats = await page.evaluate(() => window.__LITE_EXPLORER_STATS());
      assert.equal(stats.mode, 'lightweight');
      assert.ok(stats.maxTiles <= 9 && stats.tiles <= stats.maxTiles, `Tile budget exceeded: ${JSON.stringify(stats)}`);
      assert.ok(stats.geometries <= 20, `Geometry resources leaked: ${JSON.stringify(stats)}`);
      // Three keeps up to two tiny shared fallback textures since #14 (explorer-textures-browser.mjs measures them at
      // 16x16 or less); anything more means simple buildings allocated texture banks.
      assert.ok(stats.textures <= 2, `Simple buildings should not allocate texture banks: ${JSON.stringify(stats)}`);
      assert.ok(stats.calls <= 20, `Too many draw calls: ${JSON.stringify(stats)}`);
      assert.ok(stats.pixels <= 1_000_000, `Drawing buffer exceeds one million pixels: ${JSON.stringify(stats)}`);
      assert.ok(stats.pixelRatio <= 1);
      assert.equal(stats.contextLost, false);
      assert.ok(await page.evaluate(() => window.__BUILDING_EXPLORER.picker.tiles.size <= 9));
    }
    await page.waitForTimeout(600);
    const frames = await page.evaluate(() => window.__LITE_EXPLORER_STATS().frames);
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => window.__LITE_EXPLORER_STATS().frames), frames, 'GPU drawing must stop when view is idle');
    log('Lite renderer budgets', await page.evaluate(() => window.__LITE_EXPLORER_STATS()));
  });
  await check('Flatbush exact building and red flag', async () => {
    await page.locator('#show-case').click();
    await selected('v0.7.1:2_31:130'); await ready();
    assert.equal(await page.locator('#case-profile').isVisible(), true);
    assert.equal(await page.locator('#building-title').textContent(), '1321 Flatbush Avenue');
    assert.match(await page.locator('#case-profile').textContent(), /98/);
    assert.match(await page.locator('#case-profile').textContent(), /3120364/);
    await page.screenshot({ path: path.join(output, 'browser-flatbush-case.png') });
  });
  await check('neighbor click cannot inherit Flatbush flag', async () => {
    await clickRoof('v0.7.1:2_31:10');
    assert.equal(await page.locator('#case-profile').isVisible(), false);
    assert.equal(await page.locator('#no-safety').isVisible(), true);
  });
  await check('save, leave borough, return, and reload persistence', async () => {
    await page.locator('#show-case').click();
    await selected('v0.7.1:2_31:130');
    const before = await cameraPosition();
    await page.locator('#save-building').click();
    assert.deepEqual(await cameraPosition(), before, 'Panel save must not move the camera');
    assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.saved?.id), 'v0.7.1:2_31:130');
    await page.getByRole('button', { name: 'Queens', exact: true }).click(); await ready();
    await page.locator('#go-saved').click();
    await selected('v0.7.1:2_31:130');
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    assert.equal(await page.locator('#go-saved').isEnabled(), true);
    await page.locator('#go-saved').click();
    await selected('v0.7.1:2_31:130'); await ready();
  });
  await check('structural categories and sample alerts are clearly scoped', async () => {
    const structural = await page.locator('#structural-profile').textContent();
    for (const category of ['Façade inspections', 'Vacate orders', 'Stop-work orders', 'Nearby construction permits']) assert.ok(structural.includes(category));
    assert.match(await page.locator('#case-profile').textContent(), /count does not establish structural risk/);
    assert.doesNotMatch(await page.locator('#case-profile').textContent(), /50\+ open/);
    await page.locator('#preview-alert').click();
    assert.equal(await page.locator('#sample-alert').isVisible(), true);
    assert.match(await page.locator('#sample-alert').textContent(), /fictional event/);
    assert.match(await page.locator('#sample-alert').textContent(), /No new order was detected/);
  });
  await check('neighbor photo draft downloads locally and resets on selection change', async () => {
    const before = await cameraPosition(), writesBefore = writes.length;
    await page.locator('#open-report').click();
    assert.match(await page.locator('#report-address').inputValue(), /1321 Flatbush/);
    await page.locator('#report-description').fill('Test-only draft: crack visible beside a window.');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
    await page.locator('#report-photo').setInputFiles({ name: 'test-concern.png', mimeType: 'image/png', buffer: png });
    await page.waitForFunction(() => document.querySelector('#report-feedback').textContent.includes('Photo attached locally'));
    assert.equal(await page.locator('#report-photo-preview').isVisible(), true);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download report draft', exact: true }).click();
    const download = await downloadPromise;
    const draft = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    assert.equal(draft.modelId, 'v0.7.1:2_31:130');
    assert.match(draft.status, /LOCAL DRAFT.*NOT FILED/);
    assert.equal(draft.photo.name, 'test-concern.png');
    assert.match(draft.photo.dataUrl, /^data:image\/png;base64,/);
    assert.equal(writes.length, writesBefore, 'Draft actions must not upload or submit anything');
    assert.deepEqual(await cameraPosition(), before, 'Report interactions must not move map');
    await page.locator('#clear-report').click();
    assert.equal(await page.locator('#report-photo-preview').isVisible(), false);
    assert.equal(await page.locator('#report-description').inputValue(), '');
    await page.locator('#report-description').fill('Should clear when the selected building changes.');
    await clickRoof('v0.7.1:2_31:10');
    assert.equal(await page.locator('#report-section').isVisible(), false);
    assert.equal(await page.locator('#report-description').inputValue(), '');
  });
  await check('replace and remove saved building', async () => {
    await clickRoof('v0.7.1:2_31:10');
    await page.locator('#save-building').click();
    assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.saved?.id), 'v0.7.1:2_31:10');
    await page.locator('#remove-saved').click();
    assert.equal(await page.locator('#go-saved').isDisabled(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('nyc-building-explorer.my-building.v1')), null);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#intro').isVisible(), true);
  });
  await check('tile HTTP 503 surfaces a retry state and recovers', async () => {
    await page.getByRole('button', { name: 'Manhattan', exact: true }).click(); await ready();
    await page.waitForFunction(() => !window.__BUILDING_EXPLORER.streamer.tiles.has('2_31'), null, { timeout: 60000 });
    deliberateFailure = true;
    await page.route('**/tiles/t_2_31.bin', route => route.fulfill({ status: 503, body: 'Deliberate acceptance test failure' }));
    await page.locator('#show-case').click();
    await page.waitForFunction(() => window.__BUILDING_EXPLORER.streamer.failures.has('near:2_31'), null, { timeout: 60000 });
    await page.getByRole('button', { name: 'Retry', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    await page.screenshot({ path: path.join(output, 'browser-retry-state.png') });
    await page.unroute('**/tiles/t_2_31.bin');
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await page.waitForFunction(() => window.__BUILDING_EXPLORER.streamer.tiles.get('2_31')?.state === 'ready', null, { timeout: 60000 });
    // A very slow test host may let the pending-selection deadline expire; the explicit case button must still work.
    await page.locator('#show-case').click();
    await selected('v0.7.1:2_31:130');
    assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.streamer.failures.size), 0);
    deliberateFailure = false;
  });
  await check('graphics context loss presents recovery instead of continuing to draw', async () => {
    await page.locator('#app canvas').evaluate(canvas => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
    await page.waitForFunction(() => window.__LITE_EXPLORER_STATS().contextLost);
    await page.locator('#retry-assets').waitFor({ state: 'visible' });
    await page.waitForFunction(() => /graphics context was lost/i.test(document.querySelector('#status-text').textContent));
    const frames = await page.evaluate(() => window.__LITE_EXPLORER_STATS().frames);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__LITE_EXPLORER_STATS().frames), frames);
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  });
  await check('unavailable storage keeps map usable and explains save failure', async () => {
    await page.addInitScript(() => {
      Storage.prototype.getItem = () => { throw new DOMException('Disabled for acceptance test', 'SecurityError'); };
      Storage.prototype.setItem = () => { throw new DOMException('Disabled for acceptance test', 'SecurityError'); };
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    await clickRoof();
    assert.equal(await page.locator('#save-building').isDisabled(), true);
    assert.equal(await page.locator('#storage-note').isVisible(), true);
    assert.equal(await page.locator('#go-saved').isDisabled(), true);
  });
  if (includeSimulation) await check('original simulator remains available with its own HUD', async () => {
    const simulator = await context.newPage();
    await simulator.goto(base + '?mode=simulation&nosim=1&near=350&macro=2000&pr=1&ao=0&gi=0&nodress=1&hero=0&tw=0&pc26=0', { waitUntil: 'domcontentloaded' });
    await simulator.waitForFunction(() => document.querySelector('#app canvas') && window.__STREAMER?.tiles?.size > 0, null, { timeout: 60000 });
    assert.equal(await simulator.locator('#explorer').count(), 0);
    assert.equal(await simulator.locator('body').evaluate(el => el.classList.contains('building-explorer')), false);
    assert.match(await simulator.locator('#help').textContent(), /WASD/);
    await simulator.close();
  });
  await check('WebGL2 unavailable opens searchable records without the map', async () => {
    const noGL = await context.newPage();
    await noGL.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) { return type === 'webgl2' ? null : getContext.call(this, type, ...args); };
    });
    await noGL.goto(base, { waitUntil: 'domcontentloaded' });
    await noGL.locator('#records-fallback').waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await noGL.getByRole('combobox', { name: 'Find an NYC building' }).isVisible(), true);
    assert.equal(await noGL.locator('#bar').isVisible(), false);
    assert.equal(await noGL.locator('#loading button').count(), 0);
    await noGL.screenshot({ path: path.join(output, 'browser-webgl-unavailable.png') });
    await noGL.close();
  });
  }
} catch {
  process.exitCode = 1;
} finally {
  const report = { base, timestamp: new Date().toISOString(), mockedNycRequests: nycMock.requests(), results, errors };
  await fs.writeFile(path.join(output, productionSmoke ? 'browser-production-smoke.json' : 'browser-acceptance.json'), JSON.stringify(report, null, 2));
  log('RESULTS', { passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length, consoleErrors: errors.length, mockedNycRequests: nycMock.requests() });
  if (errors.length) log('ERRORS', errors.slice(0, 15));
  if (errors.some(error => !error.expected)) process.exitCode = 1;
  await browser.close();
}
