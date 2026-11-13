// Shared headless browser launch for the explorer harnesses. Never attaches to a user's browser.
// CHROME_PATH overrides the executable; otherwise a local macOS Chrome is used when present, else Playwright's
// bundled Chromium (`npx playwright install chromium`), which is what CI runs.
import fs from 'node:fs';
import { chromium } from 'playwright';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const EXPLORER_URL = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';

export function chromeExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return fs.existsSync(MAC_CHROME) ? MAC_CHROME : undefined;
}

export function launchBrowser({ args = [], ...options } = {}) {
  // GPU-less CI runners render WebGL through SwiftShader, which Chrome only allows with an explicit opt-in.
  return chromium.launch({ headless: true, ...options, executablePath: chromeExecutable(),
    args: [...new Set(['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...args])] });
}

// Deterministic stand-in for the live NYC services: no records and no address matches. CI sets EXPLORER_MOCK_NYC=1
// for harnesses whose assertions do not depend on agency data; harnesses with their own fixtures route before this.
export async function mockNycServices(context, { enabled = process.env.EXPLORER_MOCK_NYC === '1' } = {}) {
  if (!enabled) return { requests: () => 0 };
  let count = 0;
  const reply = (route, body) => { count++; return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }); };
  await context.route('https://data.cityofnewyork.us/**', route => reply(route, []));
  await context.route('https://geosearch.planninglabs.nyc/**', route => reply(route, { type: 'FeatureCollection', features: [] }));
  return { requests: () => count };
}
