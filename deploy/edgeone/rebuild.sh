#!/usr/bin/env bash
# Rebuild the IP.NodeCloak function bundle and redeploy to EdgeOne Makers.
set -euo pipefail
SRC=~/ipnodecloak
DST=~/ipn-eo
cd "$SRC"
npx --yes esbuild@0.25.0 edge-entry.mjs --bundle --platform=node --format=esm --target=node14 \
  --outfile="$DST/cloud-functions/api/[[default]].js" \
  --banner:js='import{createRequire as __ocr}from"node:module";globalThis.require=__ocr(import.meta.url);' \
  --define:process.env.SENTRY_DSN_BACKEND='""' --log-level=warning
cd "$DST"
rm -rf .edgeone/cloud-functions .edgeone/assets dist
cp -a "$SRC/dist" dist
~/.local/bin/edgeone makers deploy -n ipnodecloak -e production -a overseas --json
