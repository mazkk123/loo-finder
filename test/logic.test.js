const t = require('node:test'), a = require('node:assert'), L = require('../logic.js');
const at = { lat: 51.5, lon: -0.12 }, F = { radius: 1000, size: 'any', venues: true };
const el = (id, tags, x = {}) => ({ type: 'node', id, lat: 51.5, lon: -0.12, tags: { amenity: 'toilets', ...tags }, ...x });
const when = (day, h, m = 0) => new Date(2026, 5, 7 + day, h, m); // 7 June 2026 is a Sunday
t('distance, bearing', () => {
  a.ok(Math.abs(L.distance({ lat: 51, lon: 0 }, { lat: 52, lon: 0 }) - 111195) < 50);
  a.equal(L.compassPoint(L.bearing(at, { lat: 51.5, lon: 0 })), 'east');
  a.equal(L.compassPoint(359), 'north');
});
t('size from count, then outline, else unknown', () => {
  a.equal(L.sizeOf({ 'toilets:num_chambers': '2' }).size, 'small');
  a.equal(L.sizeOf({ capacity: '8' }, 5).size, 'large');
  a.equal(L.sizeOf({}, 40).size, 'medium');
  a.equal(L.sizeOf({}).size, null);
  const d = 10 / 111195, k = Math.cos(51.5 * Math.PI / 180);
  const sq = [[0, 0], [0, d / k], [d, d / k], [d, 0], [0, 0]].map(([y, x]) => ({ lat: 51.5 + y, lon: x }));
  a.ok(Math.abs(L.footprint(sq) - 100) < 1);
});
t('private dropped; cafe tags not mistaken for its toilet', () => {
  const r = L.parseOverpass({ elements: [el(1, { access: 'private' }), el(2), { type: 'node', id: 3, lat: 1, lon: 1, tags: { amenity: 'cafe', toilets: 'yes', capacity: '80', wheelchair: 'yes' } }] });
  a.deepEqual(r.map(i => i.id), ['n2', 'n3']);
  a.equal(r[1].size, null); a.equal(r[1].tags.wheelchair, undefined);
  a.throws(() => L.parseOverpass({ remark: 'runtime error: Query timed out', elements: [] }));
});
t('opening hours', () => {
  a.equal(L.isOpen('24/7', when(0, 3)), true);
  a.equal(L.isOpen('Mo-Fr 08:00-18:00; Sa 10:00-14:00', when(1, 9)), true);
  a.equal(L.isOpen('Mo-Fr 08:00-18:00; Sa 10:00-14:00', when(6, 15)), false);
  a.equal(L.isOpen('Mo-Su 08:00-18:00; We off', when(3, 9)), false);
  a.equal(L.isOpen('Fr 20:00-02:00', when(6, 1)), true);
  a.equal(L.isOpen('Fr-Mo 09:00-10:00,12:00-13:00', when(0, 12, 30)), true);
  a.equal(L.isOpen('sunrise-sunset', when(1, 9)), null);
  a.equal(L.isOpen('Apr-Oct 09:00-18:00', when(1, 9)), null);
  a.equal(L.isOpen(undefined, when(1, 9)), null);
});
t('radius and size filters', () => {
  const items = L.parseOverpass({ elements: [el(1, { capacity: '1' }), el(2, { capacity: '9' }, { lat: 51.505 }), el(3, {}, { lat: 51.502 }), el(4, {}, { lat: 51.6 })] });
  const ids = f => L.search(items, at, { ...F, ...f }, when(1, 9)).list.map(i => i.id);
  a.deepEqual(ids({}), ['n1', 'n3', 'n2']);
  a.deepEqual(ids({ radius: 300 }), ['n1', 'n3']);
  a.deepEqual(ids({ size: 'large' }), ['n2']);
  a.deepEqual(ids({ size: 'large', unknown: true }), ['n3', 'n2']);
  a.equal(L.search(items, at, { ...F, size: 'large' }, when(1, 9)).unknownSize, 1);
});
t('shops: likely ones kept apart, tagged-no dropped, picture sources read', () => {
  const shop = (id, tags) => ({ type: 'node', id, lat: 51.5, lon: -0.12, tags: { shop: 'supermarket', name: 'S' + id, ...tags } });
  const items = L.parseOverpass({ elements: [shop(1, { 'brand:wikidata': 'Q487494' }), shop(2, { toilets: 'yes' }), shop(3, { toilets: 'no' })] });
  const r = L.search(items, at, F, when(1, 9));
  a.deepEqual([r.list.map(i => i.id), r.likely.map(i => i.id)], [['n2'], ['n1']]); a.equal(r.likely[0].brand, 'Q487494');
  a.equal(L.pictureOf({ image: 'https://commons.wikimedia.org/wiki/File:A_b.jpg' }).photo, 'A b.jpg');
  a.deepEqual(L.pictureOf({ image: 'https://evil.example/x.jpg', wikidata: 'Q1 } DROP' }), {});
  a.deepEqual(L.parseShops({ elements: [shop(5, {}), { ...shop(6, {}), lat: 51.501 }] }, { id: 'n9', ...at }).map(s => Math.round(s.distance)), [0, 111]);
});
t('recommend skips closed, prefers open and free over slightly nearer', () => {
  const i = (id, min, open, tags = {}) => ({ id, trip: { min }, open, tags, access: '' });
  a.deepEqual(L.recommend([i('near', 3, null, { fee: 'yes' }), i('good', 5, true, { fee: 'no' }), i('shut', 1, false)]).map(x => x.id), ['good', 'near']);
});
t('men-only urinals are not recommended to everyone', () => {
  const i = (id, min, tags) => ({ id, trip: { min }, open: null, tags, access: '' });
  a.equal(L.onlyFor(i('u', 1, { male: 'yes' })), 'men'); a.equal(L.onlyFor(i('u', 1, { male: 'yes', female: 'yes' })), ''); a.equal(L.onlyFor(i('u', 1, { male: 'no', female: 'yes' })), 'women'); a.equal(L.onlyFor(i('u', 1, {})), '');
  const list = [i('men', 2, { male: 'yes', fee: 'no' }), i('all', 4, {})];
  a.equal(L.recommend(list, 'any')[0].id, 'all'); a.equal(L.recommend(list, 'men')[0].id, 'men');
  const items = L.parseOverpass({ elements: [el(1, { male: 'yes' }), el(2, {})] });
  a.deepEqual(L.search(items, at, { ...F, who: 'women' }, when(1, 9)).list.map(x => x.id), ['n2']);
});
t('recommend by a chosen measure, unknown between yes and no', () => {
  const i = (id, m, x = {}, tags = {}) => ({ id, trip: { m, min: m / 80 }, open: null, tags, access: '', ...x });
  const list = [i('near', 80), i('free', 800, {}, { fee: 'no' }), i('big', 900, { size: 'large' }), i('paid', 90, {}, { fee: 'yes', wheelchair: 'yes' }), i('shut', 10, { open: false })];
  const top = by => L.recommend(list, 'any', by)[0].id;
  a.deepEqual(['distance', 'free', 'size', 'access'].map(top), ['near', 'free', 'big', 'paid']);
  a.deepEqual(L.order(list, 'free').map(x => x.id), ['free', 'shut', 'near', 'big', 'paid']);
});
t('photo match: toilets first, then street survey, never far or non-photo', () => {
  const p = (title, dy) => ({ title: 'File:' + title, lat: 51.5 + dy, lon: -0.12 });
  a.equal(L.matchPhoto(at, [p('Bust.jpg', 0.0001), p('High St - geograph.jpg', .0003), p('Public toilets.jpg', .0005)]).file, 'Public toilets.jpg');
  a.equal(L.matchPhoto(at, [p('Bust.jpg', 0.0001), p('High St - geograph.jpg', .0003)]).file, 'High St - geograph.jpg');
  a.equal(L.matchPhoto(at, [p('Plan.svg', 0), p('Far toilets.jpg', .01), p('Bust.jpg', .0005)]), null);
});
t('newer download removes a closed toilet', () => {
  const i = id => ({ id, ...at, tags: {} }), A = (time, items) => ({ ...at, radius: 1000, time, items });
  a.deepEqual(L.mergeAreas([A(1, [i('x'), i('y')]), A(2, [i('y')])]).map(v => v.id), ['y']);
});
