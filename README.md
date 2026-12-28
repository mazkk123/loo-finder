# Loo finder

A web app for iPhone that finds the nearest toilets, online or offline. No build step, account or API key.

## Put it on your iPhone
1. Host this folder on any https address, with `index.html` at the top level (GitHub Pages, Netlify and Cloudflare Pages all work). GPS and offline use need https.
2. Open the address in Safari, tap Share, then Add to Home Screen.
3. Open it from the Home Screen, tap "Find the nearest toilet" and allow location.
4. While you have signal, open Offline regions and save where you are going. Do this in the Home Screen app: iPhone keeps its storage separate from Safari's.

## Changing it
Raise `VERSION` in `sw.js` after changing any file, or phones keep the old copy.
Tests: `node --test test/logic.test.js` and `node test/app.test.js` (needs Playwright).

## Data
Toilets, places and map pictures come from OpenStreetMap's free public servers (`config.js`). They suit personal use; for a public launch, switch to a paid or self-hosted provider. Bulk map downloads are not allowed, so only map pictures already viewed are kept offline.
