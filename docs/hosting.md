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
VALDRADA_ASSET_REVISION=efff244716ac9c33d03ff01173185077740819c8 npm run build
vercel link --yes --project nyc-building-watch --scope atrio23s-projects
vercel deploy --prod --yes --scope atrio23s-projects
```

`vercel.json` builds at the repository root with the same `VALDRADA_ASSET_REVISION`
and publishes `client/dist` (see [Verified release assets](#verified-release-assets-in-the-browser)).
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
For a build without `VALDRADA_ASSET_REVISION`, requests begin on the app origin;
Hugging Face then redirects large-file requests to its CORS-enabled CDN using expiring signed links. The browser does not download the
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
Without the build variable, sample hash verification is only a deployment audit; with it,
every fetched bank file is verified at runtime (below).
No backend disk or persistent storage is provisioned. Proxied responses
still count toward the Vercel account's transfer/request usage. Check the current
plan's usage dashboard before expanding traffic; there is no application-level
spending cap. CLI source-upload limits are 100 MB on Hobby and 1 GB on Pro as
documented on [Vercel's limits page](https://vercel.com/docs/limits).

### Verified release assets in the browser

A build made with `VALDRADA_ASSET_REVISION=<dataset commit>` (`client/tools/releaseAssets.js`,
`client/src/asset-source.js`) leaves the banks out of `dist` and has the browser read them from
`https://huggingface.co/datasets/mehmetkeremturkcan/valdrada/resolve/<commit>/Content/` directly:

- The build refuses anything other than a 40-character commit. It writes `dist/asset-index.json`
  (about 0.5 MB, 0.3 MB gzipped) with the size and SHA-256 of every bank file, taken from the
  Hugging Face listing at that commit and cached in `.cache/`.
- `dist/` receives everything in `client/public` except `tiles/`, `models/`, `textures/` and `tiles_*`.
  A build without the variable is unchanged: it copies `client/public`, including any downloaded
  banks, for an offline or self-contained deployment after `npm run assets`.
- In the browser, every bank file is checked against the index before use. A size or hash
  mismatch is retried and never cached. Verified files are kept in Cache Storage under
  `valdrada-assets-<commit>`, so a repeat visit needs no network for them; caches of other
  revisions are deleted on load. This is runtime verification of every fetched file, not a
  deployment sample.
- Network errors, `429` (honouring `Retry-After`, capped at 30 s) and `5xx` are retried up to three
  times with backoff; `404` and other `4xx` are final. Concurrent requests for one file share a
  download, at most six run at once, and a caller that aborts stops waiting without cancelling the
  shared download. A path outside the release is a `404` without a network request. If the index
  cannot be fetched the request fails and the next one retries it. The tile timeout, failure notice
  and retry control still handle what remains.
- three.js `<img>` texture loads (`.jpg`, `.png`) go to the release URL directly. They are covered
  by TLS and the pinned commit, not by the SHA check.
- `VITE_ASSET_BASE=https://mirror.example/<commit>/Content/` (https, ending in `/`) selects a mirror
  with the same layout and CORS for the site's origin. Its bytes are still checked against the
  index built from the Hugging Face commit, so a mirror holding different files fails closed.

Because bank requests no longer pass through the site, they do not count toward Vercel transfer.
The rewrites above stay as a fallback for direct links and builds without the variable. Each
Hugging Face redirect is signed afresh, so the HTTP cache cannot reuse files across visits; Cache
Storage provides that persistence. The resolver allows 3,000 resolves per 5 minutes per client IP
(`RateLimit-Policy: "fixed window";"resolvers";q=3000;w=300`, observed 2026-11-12); a clean visit
to the default view makes about 10, so only many visitors behind one address approach it.
Cache Storage requires HTTPS (or localhost).

Measured on 2026-11-12 with `dist/` behind a plain static server and a new headless Chrome
profile (default Lower Manhattan view):

| Visit | Ready | Bank files from release | Bytes from release | Bank requests to the site |
| --- | ---: | ---: | ---: | ---: |
| `?view=records&bin=1015862` | n/a | 0 (index not requested) | 0 | 0 |
| First visit, empty cache | 1.3 s | 10, all SHA-256 verified | 10.6 MB | 0 |
| Repeat visit | 0.3 s | 0 (10 from Cache Storage) | 0 | 0 (the index is fetched again from the site) |

The index is 519 KB (237 KB gzipped). The first bank request waits for it, so `index.html`
preloads it while the JavaScript bundle downloads; `?view=records` skips the preload. Under
Chrome's Fast 4G emulation (9 Mbps, 170 ms RTT, served uncompressed), the index took about
0.9 s and the preload moved its start from 1.75 s to 0.19 s, so the first tile manifest request
started at 2.0 s instead of 2.4 s. The ready time (12.7 to 13.5 s across three runs) varied by
more than that difference.

On that build `tools/explorer-textures-browser.mjs` passed 8 of 8 and
`tools/explorer-browser.mjs --production-smoke` passed. Those are local static-server results,
not a measurement of the Vercel deployment.

To change the city release, update `VALDRADA_ASSET_REVISION` in `vercel.json` together with the
three rewrite destinations; `client/tools/tests/asset-source.mjs` fails if the four commits differ. Visitors' caches for the old revision are pruned on their next visit,
and an older deployment keeps reading the bytes it was built with.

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
