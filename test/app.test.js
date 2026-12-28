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
    const n = new URL(r.request().url()).pathname.split('/').pop().split(';').length, car = /car/.test(r.request().url());
    r.fulfill({ headers: cors, json: { code: 'Ok', durations: [[...Array(n).keys()].map(k => k * (car ? 60 : 180))], distances: [[...Array(n).keys()].map(k => k * (car ? 500 : 250))] } });
  });
  await ctx.route(/query\.wikidata/, r => down ? r.abort() : r.fulfill({ headers: cors, json: { results: { bindings: [{ i: { value: 'http://www.wikidata.org/entity/Q1' }, l: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Big%20logo.svg' } }] } } }));
  await ctx.route(/commons\.wikimedia/, r => down ? r.abort() : /api\.php/.test(r.request().url()) ? r.fulfill({ headers: cors, json: { query: { pages: { 1: { title: 'File:Street.jpg', imageinfo: [{ mime: 'image/jpeg', thumburl: 'https://commons.wikimedia.org/t.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Street.jpg', extmetadata: { Artist: { value: '<a href="x">A. Person</a>' } } }] } } } } }) : r.fulfill({ body: png, contentType: 'image/png' }));
  await ctx.route(/nominatim/, r => down ? r.abort() : r.fulfill({ headers: cors, json: r.request().url().includes('/reverse') ? { address: { suburb: 'Westminster', city: 'London' } } : [{ lat: '53.48', lon: '-2.24', name: 'Manchester', display_name: 'Manchester, England' }] }));
  await ctx.route(/tile\.openstreetmap/, r => down ? r.abort() : r.fulfill({ body: png, contentType: 'image/png', headers: cors }));
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); p.on('dialog', () => errors.push('dialog opened'));
  const names = () => p.$$eval('#list b', x => x.map(e => e.textContent)), shot = n => shots && p.screenshot({ path: `${shots}/${n}.png` });
  await p.goto(url); await shot('1-start');
  await p.click('.find'); await p.waitForSelector('#list b'); await p.waitForFunction(() => /Westminster/.test(document.getElementById('status').textContent));
  assert.deepEqual(await names(), ['Station Road toilets', 'Corner Café', 'Public toilet', '<img src=x onerror=alert(1)>']); await shot('2-found');
  console.log('ok finds, sorts, hides private');
  await p.waitForFunction(() => /3 min walk/.test(document.querySelector('.near').textContent) && !/about/.test(document.querySelector('.near').textContent));
  assert.equal(await p.textContent('#recs b'), 'Station Road toilets'); assert.match(await p.textContent('#recs small'), /open now, free/i);
  assert.equal(await p.textContent('#likely b'), 'Big Shop'); await p.waitForSelector('#likely img.logo');
  await p.click('.mode label:has([value=drive])'); await p.waitForFunction(() => /1 min drive/.test(document.querySelector('.near').textContent)); await p.click('.mode label:has([value=walk])');
  await p.locator('#recBox').scrollIntoViewIfNeeded(); await shot('2b-recommended'); await p.locator('#likelyBox').scrollIntoViewIfNeeded(); await shot('2c-likely'); await p.evaluate(() => scrollTo(0, 0));
  console.log('ok recommendations, routes, shops worth asking');
  await p.click('.seg label:has([value=large])'); assert.deepEqual(await names(), ['Station Road toilets']);
  await p.click('#unknownRow'); assert.equal((await names()).length, 3);
  await p.click('.seg label:has([value=any])');
  await p.$eval('#radius', e => { e.value = 0; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  assert.deepEqual(await names(), ['Station Road toilets']);
  await p.$eval('#radius', e => { e.value = 2; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.click('.chips label:has([name=venues])'); assert.ok(!(await names()).includes('Corner Café')); await p.click('.chips label:has([name=venues])');
  console.log('ok size, radius and venue filters');
  await p.evaluate(() => scrollTo(0, 420)); await shot('3-filters'); await p.evaluate(() => scrollTo(0, 0));
  await p.click('.near'); assert.match(await p.getAttribute('#apple', 'href'), /^https:\/\/maps\.apple\.com\/\?daddr=51\.508\d+,-0\.126\d+&dirflg=w$/); await shot('4-detail');
  await p.waitForSelector('#shops b'); await p.waitForSelector('#photos img'); assert.match(await p.textContent('#shops'), /from the toilet/); assert.match(await p.textContent('#photos small'), /^A\. Person/);
  await p.waitForFunction(() => /Driving.*without traffic/.test(document.getElementById('dFacts').textContent)); await p.locator('#photoBox').scrollIntoViewIfNeeded(); await shot('4b-shops'); console.log('ok shops, distances and photos beside a toilet'); await p.click('#detail .close');
  await p.click('#regionsBtn'); await p.click('#saveBtn'); await p.waitForSelector('#saved .n'); await shot('5-regions'); await p.click('#regions .close');
  await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await p.waitForSelector('#list b'); await p.waitForTimeout(800);
  const before = calls; down = true; await ctx.setOffline(true); server.closeAllConnections(); await new Promise(r => server.close(r));
  await p.reload(); await p.waitForSelector('#list b'); assert.equal((await names()).length, 4); await p.waitForTimeout(800); await shot('6-offline');
  console.log('ok restarts with no server and no network; downloads made offline:', calls - before);
  await ctx.setGeolocation({ latitude: lat + .012, longitude: lon }); await p.waitForFunction(() => document.querySelector('.near')?.textContent.includes('Far one'));
  console.log('ok follows a moving phone offline');
  await ctx.setGeolocation({ latitude: 48.85, longitude: 2.35 }); await p.waitForFunction(() => /offline.*saved/i.test(document.getElementById('status').textContent)); await shot('7-unsaved');
  console.log('ok says so outside saved areas');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(errors, []);
  console.log('ok no script errors, no sideways scroll'); await b.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
