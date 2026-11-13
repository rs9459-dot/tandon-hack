import { createBuildingSummaryMiddleware } from '../../server/building-summary.mjs';

/** Mount the production API on the local development and preview origins. */
export function buildingSummaryApi() {
  const mount = server => { server.middlewares.use(createBuildingSummaryMiddleware()); };
  return { name: 'building-summary-api', configureServer: mount, configurePreviewServer: mount };
}
