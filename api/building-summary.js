import { createBuildingSummaryMiddleware } from '../server/building-summary.mjs';

// The same server-only endpoint runs in Vite and on Vercel. Keys are read from
// the function environment; no secret is bundled with the browser application.
const middleware = createBuildingSummaryMiddleware();
export default function handler(request, response) {
  return middleware(request, response, () => {
    response.statusCode = 404;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'API route not found.' } }));
  });
}
