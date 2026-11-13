# Vercel hosting

The public site is https://nyc-building-watch.vercel.app/. Its project is `nyc-building-watch` in the
`atrio23s-projects` Vercel scope. Hosting work and verification are tracked in
[issue #9](https://github.com/rs9459-dot/tandon-hack/issues/9).

## Deployment

Deploy from a clean checkout of the intended project commit. Never include
unfinished UI edits, local reports, photos, credentials, or downloaded city banks.

```sh
npm ci
npm ci --prefix client
npm run build
vercel link --yes --project nyc-building-watch --scope atrio23s-projects
vercel deploy --prod --yes --scope atrio23s-projects
```

`vercel.json` builds at the repository root and publishes `client/dist`.
`.vercelignore` limits upload to the client, shared renderer, and optional summary
endpoint build inputs, excluding downloaded banks and local environment files.
Vercel installs both lockfiles. The core explorer requires no database, account
secret, or NYC app token. The optional GPT endpoint added in #18 requires a
server-only `OPENAI_API_KEY`; without it, the app retains its local record summary.
An optional `VITE_NYC_APP_TOKEN` is a public client identifier, never an account
secret. Production deployments are public; preview protection is independent.

The original Git `origin` can still point at `mkturkcan/valdrada`. Do not accept
that repository as the Vercel Git integration. A manual CLI deployment does not
require a Git integration. Only `rs9459-dot/tandon-hack` is the project repository.

## City assets

The `tiles`, `models`, and `textures` paths are external rewrites to Hugging Face.
Release `v0.7.1` is pinned to dataset commit
`efff244716ac9c33d03ff01173185077740819c8`, rather than a movable branch or tag.
Requests begin on the app origin; Hugging Face then redirects large-file requests
to its CORS-enabled CDN using expiring signed links. The browser does not download the
multi-gigabyte banks up front; the lightweight viewer fetches nearby tiles only.
The Vite lazy-download plugin is development/preview middleware and is not used
in production. The app's existing tile timeout, failure notice, and retry control
remain in charge of failure recovery. A missing asset must return an HTTP error,
never `index.html`. There is deliberately no catch-all SPA rewrite.

Asset rewrites use `no-store` in Vercel and in the browser: caching Hugging Face's
302 responses could keep an expired signed download link. Final CDN responses
carry ETags; their caching is controlled by the provider. Hashed JavaScript/CSS
bundles are immutable; HTML revalidates.
On a release change, update all three destinations together,
and verify hashes against the new dataset listing before publishing.
Sample hash verification is a deployment audit, not runtime verification of every
asset. No backend disk or persistent storage is provisioned. Proxied responses
still count toward the Vercel account's transfer/request usage. Check the current
plan's usage dashboard before expanding traffic; there is no application-level
spending cap. CLI source-upload limits are 100 MB on Hobby and 1 GB on Pro as
documented on [Vercel's limits page](https://vercel.com/docs/limits).

`/?view=records` starts without city assets or WebGL. Live NYC API requests go to
the official services, preserving unavailable/unknown states and BIN identity.
The optional original simulator is not the deployment acceptance target;
additional experimental terrain banks are not included.

## Verification and rollback

```sh
EXPLORER_URL=https://YOUR-PRODUCTION-URL/ node tools/explorer-browser.mjs --production-smoke
EXPLORER_URL=https://YOUR-PRODUCTION-URL/ node tools/building-review-browser.mjs
```

The first harness uses real tiles and live NYC services. The second deliberately
mocks NYC responses and verifies summary/pagination behavior; do not describe it
as a live API audit. Also inspect tile MIME types, a missing tile's HTTP status,
SHA-256 against the pinned release listing, cold/warm browser transfer, and
records-only operation with blocked asset requests. Phone emulation is not a
physical-phone measurement.

For rollback, use `vercel rollback <previous-production-deployment-url>` in the
linked project, then repeat the smoke check against its production domain.
Alternatively redeploy the previous known-good commit from a clean checkout.
Keep the previous immutable deployment URL in issue #9 after each release.

## Initial production verification (2026-11-12, New York)

Deployed source: `6ca2f89`; immutable Vercel deployment:
https://nyc-building-watch-28bxkjrcw-atrio23s-projects.vercel.app/.
The first cloud build identified an omitted shared `core/` directory; the upload
list was corrected and a clean build from the exact upload inputs passed.
The initial successful upload contains 3,634 files / 99,714,858 bytes (about 99.7 MB).
It contains no downloaded city banks, local environment files, or reports.

The production map/Flatbush smoke check passed with live NYC requests. All eight
mocked summary checks and all eight texture checks passed against the hosted
build, including texture failure/retry, phone texture limits, and records-only
startup without WebGL or city assets. Both the manifest and Flatbush tile matched
the pinned release listing's SHA-256; MIME types are JSON and octet-stream.
An unknown tile returns 404. Repeated asset requests verify `no-store` and no
Vercel cache HIT, preventing cached expiring CDN redirects.

One desktop Chrome run (1440 × 1000, unthrottled, no physical-phone measurement)
loaded the first nine tiles in 2.67 seconds / 10.87 MB transferred from a fresh
browser cache. A reload took 1.08 seconds / 10.58 MB with 17 cache hits.
These are single-run measurements, not a performance guarantee. Warm tile
transfer remains an optimization item in #9; no claim of whole-bank caching or
runtime per-file hash verification is made.

During final verification another project session merged #19 and published the
GPT endpoint from `27b71ef`. The production domain now points to
https://nyc-building-watch-7i7993sjg-atrio23s-projects.vercel.app/.
All 19 map behavior assertions and 15 phone/records-only checks passed; the
unmocked GPT endpoint returned its documented 503 `NOT_CONFIGURED` response.
Real GPT activation remains tracked in #18, separate from the completed hosting.

References: [external rewrites](https://vercel.com/docs/routing/rewrites),
[CLI deployments](https://vercel.com/docs/cli/deploy).
