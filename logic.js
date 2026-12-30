// Pure functions: no page, no network. Tested by test/logic.test.js
(function (root) {
  const RAD = Math.PI / 180, EARTH = 6371000;

  function distance(a, b) {
    const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function bearing(a, b) {
    const dLon = (b.lon - a.lon) * RAD, p = a.lat * RAD, q = b.lat * RAD;
    const y = Math.sin(dLon) * Math.cos(q);
    const x = Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(dLon);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }

  const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const compassPoint = deg => POINTS[Math.round(deg / 45) % 8];

  function formatDistance(m, miles) {
    if (miles) {
      const mi = m / 1609.344;
      return mi < 0.1 ? Math.max(10, Math.round(m * 1.09361 / 10) * 10) + ' yd' : mi.toFixed(mi < 10 ? 1 : 0) + ' mi';
    }
    return m < 995 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(m < 9950 ? 1 : 0) + ' km';
  }

  // Streets are not straight: allow 30% extra at 80 m a minute.
  const walkMinutes = m => Math.max(1, Math.round(m * 1.3 / 80));

  // Used until a real route is known (and offline): straight line plus a detour allowance.
  function estimate(m, mode) {
    return mode === 'drive' ? { m: m * 1.4, min: Math.max(1, Math.round(1 + m * 1.4 / 450)) } : { m: m * 1.3, min: walkMinutes(m) };
  }

  function footprint(geometry) {
    if (!geometry || geometry.length < 4) return null;
    const a = geometry[0], z = geometry[geometry.length - 1];
    if (a.lat !== z.lat || a.lon !== z.lon) return null;
    const k = Math.cos(a.lat * RAD) * EARTH * RAD, j = EARTH * RAD;
    let sum = 0;
    for (let i = 1; i < geometry.length; i++) {
      const p = geometry[i - 1], q = geometry[i];
      sum += (p.lon - a.lon) * k * (q.lat - a.lat) * j - (q.lon - a.lon) * k * (p.lat - a.lat) * j;
    }
    return Math.abs(sum) / 2;
  }

  const wholeNumber = v => /^\d+$/.test(v || '') && +v > 0 ? +v : null;

  // Small 1-2 cubicles, medium 3-7, large 8+. The building outline is used only if there is no count.
  function sizeOf(tags, area) {
    const count = wholeNumber(tags['toilets:num_chambers']) || wholeNumber(tags.capacity);
    if (count) return { size: count <= 2 ? 'small' : count <= 7 ? 'medium' : 'large', cubicles: count };
    if (area) return { size: area < 20 ? 'small' : area < 70 ? 'medium' : 'large', area: Math.round(area) };
    return { size: null };
  }

  const KEEP = ['name', 'operator', 'opening_hours', 'fee', 'charge', 'wheelchair', 'toilets:wheelchair', 'changing_table',
    'unisex', 'male', 'female', 'toilets:position', 'level', 'description'];

  function parseElement(e) {
    const t = e.tags || {};
    const lat = e.lat ?? e.center?.lat ?? (e.bounds && (e.bounds.minlat + e.bounds.maxlat) / 2);
    const lon = e.lon ?? e.center?.lon ?? (e.bounds && (e.bounds.minlon + e.bounds.maxlon) / 2);
    if (lat == null || lon == null) return null;
    const venue = t.amenity !== 'toilets';
    if (venue && t.toilets === 'no') return null;
    const access = venue ? t['toilets:access'] || '' : t.access || '';
    if (/^(private|no|employees|residents|members)$/.test(access)) return null;
    const tags = {};
    for (const k of KEEP) if (t[k]) tags[k] = t[k];
    const item = { id: e.type[0] + e.id, lat, lon, venue, access, tags };
    if (venue) {
      const kind = t.amenity || t.shop || t.tourism || t.leisure || t.railway || t.public_transport || t.highway || t.office || '';
      item.kind = kind === 'yes' ? '' : kind.replace(/_/g, ' ');
      item.size = null;
      item.likely = t.toilets !== 'yes'; // the kind of shop that usually has one, but nobody has recorded it
      Object.assign(item, pictureOf(t));
      // A café's own fee, access and capacity tags are about the café, not its toilet.
      tags.fee = t['toilets:fee']; tags.charge = t['toilets:charge']; tags.wheelchair = t['toilets:wheelchair'];
      const cubicles = wholeNumber(t['toilets:num_chambers']);
      if (cubicles) Object.assign(item, sizeOf({ 'toilets:num_chambers': String(cubicles) }));
    } else {
      Object.assign(item, sizeOf(t, e.type === 'way' ? footprint(e.geometry) : null));
    }
    return item;
  }

  // Where a picture may come from: the shop's own photo, its Wikidata entry, or its chain's logo.
  function pictureOf(t) {
    const file = (t.wikimedia_commons || '').match(/^File:(.+)/) || (t.image || '').match(/commons\.wikimedia\.org\/wiki\/File:([^?#]+)/);
    const q = v => /^Q\d+$/.test(v || '') ? v : undefined, out = {};
    if (file) { try { out.photo = decodeURIComponent(file[1]).replace(/_/g, ' '); } catch { out.photo = file[1]; } }
    if (q(t.wikidata)) out.wd = t.wikidata;
    if (q(t['brand:wikidata'])) out.brand = t['brand:wikidata'];
    return out;
  }

  function parseShops(json, toilet) {
    if (json.remark && /error|timed out/i.test(json.remark)) throw new Error('The map server ran out of time');
    const seen = new Set(), out = [];
    for (const e of json.elements || []) {
      const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
      if (lat == null || !t.name) continue;
      const kind = t.shop && t.shop !== 'yes' ? t.shop : t.amenity || 'shop', id = e.type[0] + e.id;
      const s = { id, lat, lon, name: t.name, kind: kind.replace(/_/g, ' '), toilet: t.toilets === 'yes', ...pictureOf(t) };
      s.distance = distance(toilet, s);
      if (id === toilet.id || seen.has(t.name + kind) && s.distance > 0 && out.some(o => o.name === s.name && distance(o, s) < 30)) continue;
      seen.add(t.name + kind); out.push(s);
    }
    return out.sort((a, b) => a.distance - b.distance).slice(0, 12);
  }
  const shopsQuery = t => `[out:json][timeout:25];(nwr["shop"]["name"]["shop"!="vacant"](around:250,${t.lat},${t.lon});` +
    `nwr["amenity"~"^(cafe|fast_food|restaurant|pub|pharmacy)$"]["name"](around:250,${t.lat},${t.lon}););out tags center;`;

  // How well a toilet meets what you asked to be recommended by. 0 = recorded as yes; higher = worse or unknown.
  function tier(i, by) {
    const t = i.tags, rank = (v, order) => { const n = order.indexOf(v); return n < 0 ? order.indexOf(undefined) : n; };
    if (by === 'open') return i.open ? 0 : i.open === null ? 1 : 2;
    if (by === 'free') return t.fee === 'no' ? 0 : t.fee ? 2 : 1;
    if (by === 'size') return { large: 0, medium: 1, small: 2 }[i.size] ?? 3;
    if (by === 'access') return rank((t['toilets:wheelchair'] || t.wheelchair || '').replace('designated', 'yes') || undefined, ['yes', 'limited', undefined, 'no']);
    if (by === 'baby') return rank(t.changing_table, ['yes', 'limited', undefined, 'no']);
    return 0;
  }
  const order = (list, by) => [...list].sort((a, b) => tier(a, by) - tier(b, by) || a.trip.m - b.trip.m);

  // One picture per toilet from a list of nearby photos: one that names a toilet, then a street survey photo, then anything very close.
  function matchPhoto(i, photos) {
    let best = null;
    for (const p of photos) {
      if (!/\.jpe?g$/i.test(p.title)) continue;
      const d = distance(i, p), loo = /toilet|lavator|urinal|public convenience/i.test(p.title);
      const cost = loo && d < 80 ? d : /geograph/i.test(p.title) && d < 60 ? 100 + d : d < 25 ? 200 + d : null;
      if (cost !== null && (!best || cost < best.cost)) best = { cost, file: p.title.replace(/^File:/, ''), distance: d, loo };
    }
    return best;
  }

  // Recommended = short trip first, then adjusted, in minutes, for things that decide whether you can really use it.
  function recommend(list, who, by = 'best', n = 3) {
    const scored = [];
    for (const i of list) {
      if (i.open === false) continue;
      let score = i.trip.min; const why = [];
      const plus = (minutes, text) => { score -= minutes; why.push(text); };
      if (onlyFor(i) && onlyFor(i) !== who) score += 6; // do not send everyone to a men-only urinal
      if (i.open) plus(2, 'open now');
      if (i.tags.fee === 'no') plus(1.5, 'free'); else if (i.tags.fee) score += 1;
      if (i.size === 'large') plus(1.5, i.cubicles ? `${i.cubicles} cubicles` : 'large'); else if (i.size === 'medium') plus(.5, i.cubicles ? `${i.cubicles} cubicles` : 'medium size');
      if (/^(yes|designated)$/.test(i.tags.wheelchair || i.tags['toilets:wheelchair'] || '')) plus(.5, 'wheelchair access');
      if (i.access === 'customers') score += 3; else if (i.venue) score += 1; else plus(1, 'public');
      scored.push({ ...i, score, why });
    }
    if (by === 'distance') for (const i of scored) i.score = i.trip.m + (onlyFor(i) && onlyFor(i) !== who ? 1e6 : 0);
    return scored.sort((a, b) => tier(a, by) - tier(b, by) || a.score - b.score).slice(0, n);
  }

  function parseOverpass(json) {
    if (json.remark && /error|timed out/i.test(json.remark)) throw new Error('The map server ran out of time');
    if (!Array.isArray(json.elements)) throw new Error('The map server sent an unreadable answer');
    const byId = new Map();
    for (const e of json.elements) { const i = parseElement(e); if (i && !byId.has(i.id)) byId.set(i.id, i); }
    return [...byId.values()];
  }

  // Toilets come first in a small, quick request. Shops worth asking follow in a second one.
  function overpassQuery(lat, lon, radius) {
    const at = `(around:${Math.round(radius)},${lat},${lon})`;
    return `[out:json][timeout:25];nwr["amenity"="toilets"]${at}->.a;.a out geom;` +
      `nwr["toilets"="yes"]["amenity"!="toilets"]${at}->.b;.b out tags center;`;
  }
  function likelyQuery(lat, lon, radius) {
    const at = `(around:${Math.round(Math.min(radius, 5000))},${lat},${lon})`;
    return `[out:json][timeout:25];(nwr["shop"~"^(mall|department_store|supermarket)$"][!"toilets"]${at};` +
      `nwr["amenity"="fast_food"]["brand"~"McDonald|Burger King|KFC"][!"toilets"]${at};);out tags center;`;
  }

  // 'men' or 'women' if the toilet is only for them, else ''.
  function onlyFor(i) {
    const t = i.tags;
    if (t['toilets:position'] === 'urinal') return 'men';
    if (t.unisex === 'yes') return '';
    const men = t.male === 'yes' && t.female !== 'yes' || t.female === 'no', women = t.female === 'yes' && t.male !== 'yes' || t.male === 'no';
    return men === women ? '' : men ? 'men' : 'women';
  }

  // true = open, false = closed, null = cannot tell. Reads the common forms of opening_hours only.
  const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  function isOpen(text, now) {
    if (!text) return null;
    if (/^\s*24\/7\s*$/.test(text)) return true;
    const week = Array.from({ length: 7 }, () => []);
    for (const raw of text.split(';')) {
      const rule = raw.trim();
      if (!rule || /^(PH|SH)\b/.test(rule)) continue;
      const m = rule.match(/^((?:(?:Su|Mo|Tu|We|Th|Fr|Sa|PH)(?:-(?:Su|Mo|Tu|We|Th|Fr|Sa))?\s*,?\s*)*)(.*)$/);
      const days = new Set(), rest = m[2].trim();
      for (const part of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
        if (part === 'PH') continue;
        const [from, to] = part.split('-').map(d => DAYS.indexOf(d));
        if (from < 0 || to < 0) return null;
        for (let d = from; ; d = (d + 1) % 7) { days.add(d); if (to === undefined || d === to) break; }
      }
      if (!m[1].trim()) for (let d = 0; d < 7; d++) days.add(d);
      let ranges = [];
      if (/^(off|closed)$/.test(rest)) ranges = [];
      else if (rest === '24/7' || (rest === '' && days.size)) ranges = [[0, 1440]];
      else for (const r of rest.split(',')) {
        const h = r.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
        if (!h) return null;
        const a = +h[1] * 60 + +h[2]; let b = +h[3] * 60 + +h[4];
        if (b <= a) b += 1440;
        ranges.push([a, b]);
      }
      for (const d of days) week[d] = ranges;
    }
    const day = now.getDay(), min = now.getHours() * 60 + now.getMinutes();
    return week[day].some(([a, b]) => min >= a && min < b) || week[(day + 6) % 7].some(([a, b]) => min + 1440 >= a && min + 1440 < b);
  }

  const covers = (area, at, radius) => distance(area, at) + radius <= area.radius;

  // Newest saved copy wins: an older copy cannot bring back a toilet that a newer download no longer lists.
  function mergeAreas(areas) {
    const out = new Map(), newer = [];
    for (const a of [...areas].sort((x, y) => y.time - x.time)) {
      for (const i of a.items) if (!out.has(i.id) && !newer.some(n => distance(n, i) <= n.radius)) out.set(i.id, i);
      newer.push(a);
    }
    return [...out.values()];
  }

  // Returns the matches, nearest first, and how many were left out only because their size is not recorded.
  function search(items, at, f, now) {
    const list = [], likely = []; let unknownSize = 0;
    for (const i of items) {
      const d = distance(at, i);
      if (d > f.radius) continue;
      if (!f.venues && i.venue) continue;
      if (i.likely) { likely.push({ ...i, distance: d, bearing: bearing(at, i), open: isOpen(i.tags.opening_hours, now) }); continue; }
      if (f.wheelchair && !/^(yes|designated)$/.test(i.tags['toilets:wheelchair'] || i.tags.wheelchair || '')) continue;
      if (f.free && i.tags.fee !== 'no') continue;
      if (f.baby && !/^(yes|limited)$/.test(i.tags.changing_table || '')) continue;
      const open = isOpen(i.tags.opening_hours, now);
      if (f.open && open === false) continue;
      if (/^(men|women)$/.test(f.who) && onlyFor(i) && onlyFor(i) !== f.who) continue;
      if (f.size !== 'any' && i.size !== f.size) {
        if (i.size) continue;
        unknownSize++;
        if (!f.unknown) continue;
      }
      list.push({ ...i, distance: d, bearing: bearing(at, i), open });
    }
    list.sort((a, b) => a.distance - b.distance);
    likely.sort((a, b) => a.distance - b.distance);
    return { list, likely, unknownSize };
  }

  root.Logic = { distance, bearing, compassPoint, formatDistance, walkMinutes, estimate, pictureOf, parseShops, shopsQuery, recommend, tier, order, matchPhoto, onlyFor, likelyQuery, footprint, sizeOf, parseOverpass, overpassQuery, isOpen, covers, mergeAreas, search };
  if (typeof module !== 'undefined') module.exports = root.Logic;
})(typeof self !== 'undefined' ? self : globalThis);
