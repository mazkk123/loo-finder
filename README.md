# Loo finder

A web app for iPhone that finds the nearest toilets, online or offline. No build step, account or API key.

## Put it on your iPhone
1. Host this folder on any https address, with `index.html` at the top level (GitHub Pages, Netlify and Cloudflare Pages all work). GPS and offline use need https.
2. Open the address in Safari, tap Share, then Add to Home Screen.
3. Open it from the Home Screen, tap "Use my location" and allow location.
4. While you have signal, tap Offline and save where you are going. Do this in the Home Screen app: iPhone keeps its storage separate from Safari's.

## Changing it
Raise `VERSION` in `sw.js` after changing any file, or phones keep the old copy.
Tests: `node --test test/logic.test.js` and `node test/app.test.js` (needs Playwright).

## How it flows
Map, then one recommended toilet with Directions one tap away, then details. Only one panel is open at a time and Back always closes it. Toilets load first; names, shops, routes and pictures fill in after. If one toilet server is slow, the second is asked too.

## Extras
- Recommended: trip time, adjusted for being open, free, public, large and accessible (`recommend` in `logic.js`).
- Walking and driving distances are real routes when online, and estimates marked "about" when offline.
- "Shops worth asking" are big shops and chains with no toilet recorded either way. They are guesses.
- "Recommended by" ranks by trip, open now, free, size, wheelchair access or baby changing (`tier` in `logic.js`). Unrecorded counts as worse than yes and better than no.
- Every toilet has a picture: its own photo or logo, else a Wikimedia street photo taken close by, else a small map of the spot (`matchPhoto`, `mapPic`).

## Data
Toilets, places and map pictures and routes come from OpenStreetMap's free public servers (`config.js`). They suit personal use; for a public launch, switch to a paid or self-hosted provider. Bulk map downloads are not allowed, so only map pictures already viewed are kept offline.
