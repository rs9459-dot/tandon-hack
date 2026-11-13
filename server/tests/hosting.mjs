import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildingSummaryApi } from '../../client/tools/buildingSummaryApi.js';

// Ensure this hosting contract check never spends OpenAI credits, even when
// the developer has a real key in their environment.
const previousKey = process.env.OPENAI_API_KEY;
process.env.OPENAI_API_KEY = '';
const { default: handler } = await import('../../api/building-summary.js');
if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
else process.env.OPENAI_API_KEY = previousKey;

test('Vite dev and preview hooks register middleware without returning a post hook', () => {
  const plugin = buildingSummaryApi();
  for (const hook of ['configureServer', 'configurePreviewServer']) {
    const registered = [];
    const server = { middlewares: { use(fn) { registered.push(fn); return server.middlewares; } } };
    assert.equal(plugin[hook](server), undefined);
    assert.equal(registered.length, 1);
    assert.equal(typeof registered[0], 'function');
  }
});

test('Vercel entry serves a bounded missing-key error and keeps API routes separate', async () => {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const result = await fetch(`${base}/api/building-summary`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bin: '1001004' }),
    });
    assert.equal(result.status, 503);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await result.json()).error.code, 'NOT_CONFIGURED');
    const other = await fetch(`${base}/api/not-a-summary`);
    assert.equal(other.status, 404);
    assert.equal((await other.json()).error.code, 'NOT_FOUND');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
