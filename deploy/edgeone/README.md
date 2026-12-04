# Running IP.NodeCloak on EdgeOne Makers

The upstream app is a Vue 3 frontend (Vite) plus an Express backend that keeps
MaxMind / CAIDA / IEEE datasets on disk. EdgeOne Makers can host the frontend as
static files and run the backend as a Cloud Function, but the function has **no
persistent disk**, so anything read from local disk (datasets) is unavailable and
`/api/configs` reports those features as off.

What this folder contains:

| file | purpose |
| --- | --- |
| `edge-entry.mjs` | the Cloud Function entry: starts the Express app on a loopback port and proxies each invocation to it |
| `make-app-edge.py` | regenerates `app.edge.mjs` (the Express app without the boot/listen block) from `backend-server.js` |
| `edgeone.json` | project config: `nodeVersion`, `cloudFunctions.maxDuration`, SPA rewrites |
| `rebuild.sh` | bundles the function with esbuild and deploys the project |

## Why a loopback proxy instead of an adapter

EdgeOne invokes the function with a Web `Request` and expects a Web `Response`,
while the app is plain Node `req`/`res`. Starting `app.listen()` on a random
loopback port once per cold start and forwarding to it keeps real `req`/`res`
everywhere, so cookies, streaming, `Set-Cookie`, rate limiting and redirects all
behave as they do on a server.

## Build

```sh
# 1. regenerate the app entry (only after backend-server.js changes)
python3 deploy/edgeone/make-app-edge.py

# 2. bundle + deploy (needs `edgeone login`, see edgeone.json)
deploy/edgeone/rebuild.sh
```

## Platform gotchas learned the hard way

1. `edgeone.json` must set `"nodeVersion": "20"`. Leave it out and every
   invocation fails with `502 CLOUD_FUNCTION_INVOCATION_FAILED`.
2. `cloudFunctions.maxDuration` goes at the top level; the nested
   `cloudFunctions.nodejs.maxDuration` form is deprecated.
3. The bundler compiles for node14, so **top-level `await` is rejected** — the
   dynamic `import()` of the app has to live inside an async function.
4. An esbuild banner of `const require = createRequire(...)` breaks the function
   at runtime (module-scope `const require` → 502). Use the global form:
   `import{createRequire as __ocr}from"node:module";globalThis.require=__ocr(import.meta.url);`
5. The handler must be exported under a name the builder can parse
   (`export async function onRequest`, plus `export default onRequest`). A bare
   anonymous default export is skipped with "No node functions found".
6. Return `new Response(...)`. Returning a `{status, headers, body}` object is
   serialised as JSON instead of being treated as a response.
7. Pass `--define:process.env.SENTRY_DSN_BACKEND='""'` when bundling, otherwise
   the Sentry dynamic imports keep top-level `await` in `common/logger.js` and
   `common/sentry-cron.js` and the build fails.
8. Deploying a bare directory does not process functions. Run `edgeone makers
   deploy` from a project root that has `package.json` and `edgeone.json`.
9. The build step **moves** `dist/` into `.edgeone/assets`, so re-copy `dist/`
   before every deploy.
10. The referer gate (`ALLOWED_DOMAINS`) is checked against the deployed domain,
    which is only known after the first deploy. `edge-entry.mjs` fills the list
    from the `eo-pages-host` / `x-forwarded-host` / `host` headers at runtime.

## Deploying from this repository (Git integration)

A plain "connect the repository" deploy works without any local step, because
the two inputs the platform needs are committed:

- `edgeone.json` at the repository root (`outputDirectory: dist`,
  `installCommand`/`buildCommand` running the project's own pnpm scripts,
  `nodeVersion: 20`, the SPA rewrites);
- `cloud-functions/api/[[default]].js` — the bundled function. It is a **build
  artifact**: regenerate and commit it whenever `backend-server.js`, `api/` or
  `common/` change (step 1 of `rebuild.sh` does exactly that, it just also
  deploys).

Everything else the platform does itself: `pnpm build` produces `dist/`, then the
trees under `cloud-functions/` are compiled and routed.

## Local changes vs upstream

`frontend/composables/use-info-mask.js` — `showMaskButton` starts `true` instead
of waiting for `store.allHasLoaded`. Upstream only reveals the info-mask button
after every homepage test settles, which never happens on a self-hosted backend
without the IPCheck.ing / Cloudflare keys: the IP cards stay unsettled, so
`IPInfo` never flips and the button stays hidden. The mask itself is CSS-only, so
showing the control earlier changes nothing else. Re-apply this when merging
upstream.
