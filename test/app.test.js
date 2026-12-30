// Runs the real app on an emulated iPhone with stand-in map servers. node test/app.test.js [screenshot folder]
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';
const { chromium, devices } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..'), shots = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'text/plain' }); r.end(d); });
});
const lat = 51.5074, lon = -0.1278, node = (id, dy, dx, tags) => ({ type: 'node', id, lat: lat + dy, lon: lon + dx, tags: { amenity: 'toilets', ...tags } });
const elements = [
  node(1, .0012, .001, { name: 'Station Road toilets', 'toilets:num_chambers': '10', fee: 'no', wheelchair: 'yes', changing_table: 'yes', opening_hours: '24/7' }),
  node(2, -.003, .002, { capacity: '1', fee: 'yes', charge: '0.50 GBP', opening_hours: '24/7' }),
  node(3, .004, -.003, { name: '<img src=x onerror=alert(1)>' }), node(4, .001, 0, { access: 'private' }), node(5, .02, 0, { name: 'Far one' }),
  { type: 'node', id: 6, lat: lat + .002, lon: lon - .004, tags: { amenity: 'cafe', name: 'Corner Café', toilets: 'yes' } },
  { type: 'node', id: 7, lat: lat + .002, lon: lon + .002, tags: { shop: 'supermarket', name: 'Big Shop', 'brand:wikidata': 'Q1' } }];
(async () => {
  await new Promise(r => server.listen(0, r)); const url = `http://localhost:${server.address().port}/`;
  const b = await chromium.launch(), errors = [];
  const ctx = await b.newContext({ ...devices['iPhone 14'], defaultBrowserType: undefined, locale: 'en-GB', geolocation: { latitude: lat, longitude: lon }, permissions: ['geolocation'] });
  let down = false, calls = 0; const cors = { 'access-control-allow-origin': '*' };
  const png = fs.readFileSync(path.join(root, 'icons/icon-192.png'));
  await ctx.route(/overpass/, r => { calls++; return down ? r.abort() : r.fulfill({ json: { elements }, headers: cors }); });
  let table = 0;
  await ctx.route(/routing\.openstreetmap/, r => {
    if (down) return r.abort(); table++;
    if (/\/route\//.test(r.request().url())) return r.fulfill({ headers: cors, json: { code: 'Ok', routes: [{ geometry: { coordinates: [[lon, lat], [lon, lat + .001], [lon + .001, lat + .0012]] } }] } });
    const n = new URL(r.request().url()).pathname.split('/').pop().split(';').length, car = /car/.test(r.request().url());
    r.fulfill({ headers: cors, json: { code: 'Ok', durations: [[...Array(n).keys()].map(k => k * (car ? 60 : 180))], distances: [[...Array(n).keys()].map(k => k * (car ? 500 : 250))] } });
  });
  await ctx.route(/query\.wikidata/, r => down ? r.abort() : r.fulfill({ headers: cors, json: { results: { bindings: [{ i: { value: 'http://www.wikidata.org/entity/Q1' }, l: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Big%20logo.svg' } }] } } }));
  await ctx.route(/commons\.wikimedia/, r => down ? r.abort() : /generator=search/.test(r.request().url()) ? r.fulfill({ headers: cors, json: { query: { pages: { 5: { title: 'File:Station Road - geograph.org.uk.jpg', coordinates: [{ lat: lat + .0013, lon: lon + .001 }] } } } } }) : /api\.php/.test(r.request().url()) ? r.fulfill({ headers: cors, json: { query: { pages: { 1: { title: 'File:Street.jpg', imageinfo: [{ mime: 'image/jpeg', thumburl: 'https://commons.wikimedia.org/t.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Street.jpg', extmetadata: { Artist: { value: '<a href="x">A. Person</a>' } } }] } } } } }) : r.fulfill({ body: png, contentType: 'image/png' }));
  await ctx.route(/nominatim/, r => down ? r.abort() : r.fulfill({ headers: cors, json: r.request().url().includes('/reverse') ? { address: { suburb: 'Westminster', city: 'London' } } : [{ lat: '53.48', lon: '-2.24', name: 'Manchester', display_name: 'Manchester, England' }] }));
  await ctx.route(/tile\.openstreetmap/, r => down ? r.abort() : r.fulfill({ body: png, contentType: 'image/png', headers: cors }));
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); p.on('dialog', () => errors.push('dialog opened'));
  const text = q => p.textContent(q), shot = n => shots && p.screenshot({ path: `${shots}/${n}.png` });
  const names = () => p.evaluate(() => [...document.querySelectorAll('#hero h2, #list b')].map(e => e.textContent)), until = (f, a) => p.waitForFunction(f, a, { timeout: 12000 });
  const has = (q, r) => until(([q, r]) => new RegExp(r).test(document.querySelector(q)?.textContent), [q, r]);
  await p.goto(url); await p.waitForTimeout(400); await shot('1-start');
  await p.click('#startBtn'); await has('#hero h2', 'Station Road'); await has('#status', 'Westminster'); await has('#hero .trip', '^3 min');
  assert.deepEqual(await names(), ['Station Road toilets', 'Corner Café', 'Public toilet', '<img src=x onerror=alert(1)>']);
  assert.match(await p.getAttribute('#hero a', 'href'), /^https:\/\/maps\.apple\.com\/\?daddr=51\.508600,-0\.126800&dirflg=w$/);
  await p.waitForTimeout(1500); await shot('2-found'); console.log('ok answer, order and one-tap directions');
  await has('#likely', 'Big Shop'); await p.waitForSelector('#likely img.logo', { state: 'attached' });
  await p.click('[data-mode=drive]'); await has('#hero .trip', '^1 min drive, 0.3'); assert.match(await p.getAttribute('#hero a', 'href'), /dirflg=d/); await p.click('[data-mode=walk]');
  console.log('ok walking, driving and shops worth asking');
  await p.waitForSelector('#hero .pic img[alt*="not the toilet itself"]'); assert.equal(await p.locator('#list .pic').count(), 3); assert.ok(await p.locator('#list .pic .tile').count() >= 2);
  await p.selectOption('#by', 'baby'); assert.equal((await names())[0], 'Station Road toilets'); await p.selectOption('#by', 'distance'); assert.equal((await names())[0], 'Station Road toilets');
  await p.click('#chips [data-f=free]'); await p.selectOption('#by', 'size'); assert.deepEqual(await names(), ['Station Road toilets']); await p.click('#chips [data-f=free]'); await p.selectOption('#by', 'best'); console.log('ok a picture for each, and recommended by a choice');
  await p.click('#filtersBtn'); await p.click('.seg label:has([value=large])'); assert.deepEqual(await names(), ['Station Road toilets']);
  await p.click('#unknownRow'); assert.equal((await names()).length, 3); await p.waitForTimeout(200); await shot('3-filters');
  const slide = v => p.$eval('#radius', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  await p.click('#reset'); await slide(0); assert.deepEqual(await names(), ['Station Road toilets']); await p.click('#reset');
  await p.goBack(); assert.equal(await p.evaluate(() => document.getElementById('filters').open), false); console.log('ok filters, reset, and Back closes them');
  await p.click('#chips [data-f=baby]'); assert.deepEqual(await names(), ['Station Road toilets']); await p.click('#chips [data-f=baby]');
  await p.click('.pin.rec'); await has('#dName', 'Station Road'); await has('#shops', 'from the toilet'); await p.waitForSelector('#photos img', { state: 'attached' }); await has('#dFacts', 'Driving.*without traffic'); await p.waitForTimeout(1500); await shot('4-detail');
  await p.click('#grab'); await p.waitForTimeout(400); await p.locator('#shops').scrollIntoViewIfNeeded(); await shot('4b-detail-full');
  await p.goBack(); assert.equal(await p.getAttribute('body', 'data-view'), 'results'); console.log('ok pin opens details with shops and photos, Back returns');
  const h = () => p.$eval('#sheet', e => e.offsetHeight), settled = await p.waitForTimeout(500), g = await p.locator('#grab').boundingBox(), h0 = await h();
  await p.mouse.move(190, g.y + 12); await p.mouse.down(); await p.mouse.move(190, g.y - 60, { steps: 4 }); await p.mouse.move(190, g.y - 250, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(400); assert.ok(await h() > h0 + 100); await shot('5-list');
  await p.click('#grab'); await p.waitForTimeout(400); console.log('ok panel drags and taps between sizes');
  await p.click('#regionsBtn'); await p.click('#saveBtn'); await p.waitForSelector('#saved .n'); await shot('6-regions'); await p.click('#regions .close');
  await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await has('#hero h2', 'Station Road'); await p.waitForTimeout(800);
  const before = calls; down = true; await ctx.setOffline(true); server.closeAllConnections(); await new Promise(r => server.close(r));
  await p.reload(); await has('#hero h2', 'Station Road'); assert.equal((await names()).length, 4); await p.waitForTimeout(600); await shot('7-offline');
  console.log('ok restarts with no server and no network; downloads made offline:', calls - before);
  await ctx.setGeolocation({ latitude: lat + .012, longitude: lon }); await has('#hero h2', 'Far one'); console.log('ok follows a moving phone offline');
  await ctx.setGeolocation({ latitude: 48.85, longitude: 2.35 }); await has('#hero', 'offline here'); await shot('8-unsaved'); console.log('ok says so outside saved areas');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(errors, []);
  console.log('ok no script errors, no sideways scroll'); await b.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
