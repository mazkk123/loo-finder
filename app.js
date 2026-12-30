(() => {
  const L_ = self.Logic, C = self.LOO_CONFIG, $ = id => document.getElementById(id);
  const RADII = [250, 500, 1000, 1500, 2000, 3000, 5000, 10000, 15000, 25000];
  const FRESH = 7 * 864e5, KEEP_AUTO = 12, DATA = 3; // raise DATA when downloads change, so older saved areas get refreshed
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const wait = ms => new Promise(ok => setTimeout(ok, ms)), cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  // ---------- saved areas (IndexedDB) ----------
  let areas = [], items = [], dbp;
  const db = () => dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('loo-finder', 2);
    r.onupgradeneeded = () => {
      for (const n of ['areas', 'shops']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  async function tx(mode, work, name = 'areas') {
    const d = await db();
    return new Promise((ok, no) => {
      const t = d.transaction(name, mode), r = work(t.objectStore(name));
      t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error);
    });
  }
  const remerge = () => { items = L_.mergeAreas(areas); };
  async function addArea(a) {
    // A refreshed region replaces its old copy; old automatic copies are trimmed.
    const drop = areas.filter(o => o.id === a.id);
    const autos = areas.filter(o => !o.pinned && o.id !== a.id).sort((x, y) => y.time - x.time);
    if (!a.pinned) drop.push(...autos.slice(KEEP_AUTO - 1));
    areas = areas.filter(o => !drop.includes(o)).concat(a); remerge();
    await tx('readwrite', s => { drop.forEach(o => s.delete(o.id)); s.put(a); });
  }

  // ---------- state ----------
  const PLAIN = { step: 2, size: 'any', who: 'any', open: false, wheelchair: false, free: false, baby: false, venues: true, unknown: false };
  const filters = { mode: 'walk', by: 'best', ...PLAIN, ...store.get('filters', {}) };
  let miles = store.get('miles', /^en-(GB|US)\b/.test(navigator.language));
  let me = null, origin = null, shown = 20, results = [], closest = [], likely = [], hidden = 0, hero = null, current = null, heading = null;
  let busy = false, slow = false, failedAt = 0, watching = false, firstFix = true, problem = '', fitNext = false;
  const dist = m => L_.formatDistance(m, miles);
  const radius = () => RADII[filters.step] || 1000;
  const say = t => { if ($('status').textContent !== t) $('status').textContent = t; };
  const activeFilters = () => Object.keys(PLAIN).filter(k => k !== 'step' && k !== 'unknown' && filters[k] !== PLAIN[k]).length;

  // ---------- bottom sheet ----------
  let snap = 'mid', view = 'start', dragged = false;
  const wide = matchMedia('(min-width:900px)');
  function heights() {
    const H = innerHeight, box = $('scroll'), top = box.getBoundingClientRect().top - box.scrollTop;
    const to = (e, extra) => e.getBoundingClientRect().bottom - top + 26 + extra;
    const full = Math.round(H * .93);
    if (view === 'start') { const h = Math.min(full, to($('startBtn'), 30)); return { peek: h, mid: h, full: h }; }
    const peek = Math.min(H * .6, view === 'detail' ? to($('apple'), 18) : to($('hero'), 14));
    return { peek, mid: Math.max(peek, Math.min(H * .66, peek + (view === 'detail' ? 100 : 62))), full };
  }
  function setSnap(s) { snap = s; document.body.dataset.snap = s; document.documentElement.style.setProperty('--h', Math.round(heights()[s]) + 'px'); }
  const covered = () => wide.matches ? 0 : heights()[snap === 'full' ? 'mid' : snap];
  function show(v) { view = v; document.body.dataset.view = v; $('scroll').scrollTop = 0; setSnap('mid'); }
  {
    let y = 0, h0 = 0, on = false;
    const sheet = $('sheet');
    sheet.addEventListener('pointerdown', e => { dragged = false; if (wide.matches || !e.target.closest('.drag')) return; on = true; y = e.clientY; h0 = sheet.offsetHeight; });
    addEventListener('pointermove', e => {
      if (!on || (!dragged && Math.abs(e.clientY - y) < 6)) return;
      dragged = true; document.body.classList.add('dragging');
      document.documentElement.style.setProperty('--h', Math.max(90, Math.min(innerHeight * .95, h0 + y - e.clientY)) + 'px');
    });
    const end = e => {
      if (!on) return; on = false; document.body.classList.remove('dragging');
      if (!dragged) return;
      const h = heights(), now = h0 + y - e.clientY, up = y - e.clientY;
      const order = ['peek', 'mid', 'full'];
      let s = order.reduce((a, b) => Math.abs(h[b] - now) < Math.abs(h[a] - now) ? b : a);
      if (s === snap && Math.abs(up) > 40) s = order[Math.max(0, Math.min(2, order.indexOf(snap) + Math.sign(up)))]; // a short flick is enough
      setSnap(s);
    };
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
    sheet.addEventListener('click', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);
    $('grab').onclick = () => setSnap(snap === 'full' ? 'mid' : 'full');
    addEventListener('resize', () => setSnap(snap));
  }

  // ---------- one layer at a time, and Back always closes it ----------
  let layer = null;
  function openLayer(name) {
    if (layer === name) return;
    if (layer) shut(); else history.pushState({ layer: name }, '');
    layer = name;
    if (name === 'detail') show('detail'); else $(name).showModal();
  }
  function shut() {
    const was = layer; layer = null;
    if (was === 'detail') { current = null; show('results'); render(); } else if (was && $(was).open) $(was).close();
  }
  const closeLayer = () => { if (layer) history.back(); };
  addEventListener('popstate', () => { if (layer) shut(); });
  if (history.state?.layer) history.replaceState(null, '');
  for (const d of document.querySelectorAll('dialog')) {
    d.querySelector('.close').onclick = closeLayer;
    d.addEventListener('cancel', e => { e.preventDefault(); closeLayer(); });
    d.addEventListener('click', e => { if (e.target === d) closeLayer(); });
  }

  // ---------- map ----------
  const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([54, -2.5], 5);
  map.attributionControl.setPrefix(false);
  L.tileLayer(C.tiles, { maxZoom: 19, crossOrigin: true, attribution: '© OpenStreetMap contributors' }).addTo(map);
  const line = L.layerGroup().addTo(map), dots = L.layerGroup().addTo(map);
  let meDot, ring;
  map.on('dragend', () => { fitNext = false; if (origin) $('hereBtn').hidden = false; });
  const PIN = '<svg viewBox="0 0 30 40" width="W" aria-hidden="true"><path d="M15 39C6 27 1.5 21.5 1.5 14.5a13.5 13.5 0 0 1 27 0C28.5 21.5 24 27 15 39z" fill="currentColor" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="14.5" r="5" fill="#fff"/></svg>';
  function pin(i) {
    const w = { small: 24, medium: 30, large: 38 }[i.size] || 27;
    const cls = ['pin', i.id === hero?.id && 'rec', i.open === false && 'shut', i.id === current?.id && 'sel'].filter(Boolean).join(' ');
    return L.marker([i.lat, i.lon], { icon: L.divIcon({ className: cls, html: PIN.replace('W', w), iconSize: [44, 52], iconAnchor: [22, 52] }), title: nameOf(i), alt: nameOf(i), keyboard: false, zIndexOffset: cls.includes('sel') ? 2000 : cls.includes('rec') ? 1000 : 0 }).on('click', () => openToilet(i));
  }
  function drawMap() {
    dots.clearLayers();
    const near = closest.slice(0, 12);
    for (const x of [hero, current]) if (x && !near.some(i => i.id === x.id)) near.push(x);
    for (const i of closest.slice(12, 400)) L.circleMarker([i.lat, i.lon], { radius: 5, weight: 1.5, color: '#fff', fillOpacity: 1, fillColor: i.open === false ? '#69728a' : '#0b3fa8' }).on('click', () => openToilet(i)).addTo(dots);
    near.forEach(i => pin(i).addTo(dots));
    if (origin) { if (!ring) ring = L.circle([0, 0], { color: '#0b3fa8', weight: 1.5, fill: false, opacity: .5, interactive: false }).addTo(map); ring.setLatLng([origin.lat, origin.lon]).setRadius(radius()); }
    if (me) {
      if (!meDot) meDot = L.circleMarker([me.lat, me.lon], { radius: 9, weight: 3, color: '#0d1b3d', fillColor: '#ffd21f', fillOpacity: 1, interactive: false }).addTo(map);
      meDot.setLatLng([me.lat, me.lon]).bringToFront();
    }
  }
  // Frame the choices that matter, not the whole search radius.
  function fit(points) {
    const b = L.latLngBounds(points.map(p => [p.lat, p.lon]));
    map.fitBounds(b, { paddingTopLeft: [wide.matches ? 450 : 36, view === 'detail' ? 90 : 168], paddingBottomRight: [36, covered() + 24], maxZoom: 17, animate: false });
  }

  // ---------- network ----------
  async function getJson(url, opts = {}, ms = 30000, outer) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms), halt = () => stop.abort();
    outer?.addEventListener('abort', halt);
    try {
      const r = await fetch(url, { ...opts, signal: stop.signal });
      if (!r.ok) throw new Error('Server answered ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); outer?.removeEventListener('abort', halt); }
  }
  // The free servers are often busy. Ask the second one if the first fails or takes over 4 seconds, use whichever answers, and try once more.
  async function overpass(query, parse, onSlow) {
    for (let round = 0; ; round++) {
      const stop = new AbortController(); let done = false;
      const ask = url => getJson(url, { method: 'POST', body: new URLSearchParams({ data: query }) }, 30000, stop.signal).then(parse);
      const tries = []; let before = null;
      for (const url of C.overpass) {
        const prev = before;
        tries.push(before = prev ? Promise.race([wait(4000), prev.then(() => {}, () => {})]).then(() => { if (done) throw new Error('Not needed'); onSlow?.(); return ask(url); }) : ask(url));
      }
      try { const out = await Promise.any(tries); done = true; stop.abort(); return out; }
      catch (e) { if (round || !navigator.onLine) throw e; onSlow?.(); await wait(4000); }
    }
  }
  // The point sent out is rounded to about 100 m, and the radius widened to make up for it.
  async function download(at, r, onSlow) {
    const lat = +at.lat.toFixed(3), lon = +at.lon.toFixed(3);
    const items = await overpass(L_.overpassQuery(lat, lon, r + 100), L_.parseOverpass, onSlow);
    return { lat, lon, radius: r, v: DATA, time: Date.now(), items };
  }
  async function addShops(a) {
    if (a.shops || Date.now() - (a.shopsTried || 0) < 60000) return;
    a.shopsTried = Date.now();
    const more = await overpass(L_.likelyQuery(a.lat, a.lon, a.radius + 100), L_.parseOverpass);
    const have = new Set(a.items.map(i => i.id));
    a.items = a.items.concat(more.filter(i => !have.has(i.id))); a.shops = true;
    if (areas.includes(a)) { remerge(); await tx('readwrite', s => { s.put(a); }).catch(() => {}); }
  }
  async function placeName(at) {
    try {
      const j = await getJson(`${C.nominatim}/reverse?format=jsonv2&zoom=14&lat=${at.lat.toFixed(3)}&lon=${at.lon.toFixed(3)}`, {}, 10000);
      const a = j.address || {}, town = a.suburb || a.city_district || a.town || a.village || a.city || a.municipality || a.county, big = a.city || a.county || a.state;
      return [...new Set([town, big])].filter(Boolean).join(', ') || j.name || '';
    } catch { return ''; }
  }
  const why = () => navigator.onLine ? 'The toilet server is too busy to answer.' : 'You are offline.';
  const coverage = () => origin && areas.filter(a => L_.covers(a, origin, radius())).sort((a, b) => b.time - a.time)[0];
  async function ensure(force) {
    if (!origin || busy) return;
    const c = coverage();
    if (!force && c && c.v === DATA && Date.now() - c.time < FRESH) {
      problem = '';
      if (!c.shops && navigator.onLine) addShops(c).then(render).catch(() => {});
      return;
    }
    if (!force && Date.now() - failedAt < 60000) return;
    busy = true; slow = false; render();
    const at = { ...origin }, r = radius(); let a;
    try {
      a = await download(at, r + Math.max(500, Math.min(r / 2, 2000)), () => { slow = true; status(); });
      a.id = 'auto-' + a.time; a.name = '';
      problem = ''; failedAt = 0;
      await addArea(a).catch(() => {}); // still usable this visit if the phone refuses to store it
    } catch { failedAt = Date.now(); problem = why(); a = null; }
    busy = false; render();
    if (!problem && !coverage()) return ensure(); // moved or widened while waiting
    if (a) { // extras must never hold up the answer
      placeName(at).then(n => { if (n) { a.name = n; status(); tx('readwrite', s => { if (areas.includes(a)) s.put(a); }).catch(() => {}); } });
      addShops(a).then(render).catch(() => {});
    }
  }
  function setOrigin(o) {
    origin = o; shown = 20; $('hereBtn').hidden = true; failedAt = 0; problem = ''; fitNext = true;
    if (view === 'start') show('results');
    map.setView([o.lat, o.lon], 15, { animate: false });
    render(); setSnap('mid'); ensure();
  }

  // ---------- real walking and driving distances ----------
  const routes = { walk: { map: new Map() }, drive: { map: new Map() } }, streets = new Map(), lines = new Map();
  let queue = Promise.resolve(), routeFail = 0, routing = false;
  const trip = (i, mode = filters.mode) => {
    const r = routes[mode], hit = r.at && L_.distance(r.at, origin) < 300 && r.map.get(i.id);
    return hit ? { ...hit, exact: true } : L_.estimate(L_.distance(origin, i), mode);
  };
  const minutes = t => `${t.exact ? '' : 'about '}${t.min} min`;
  const spot = p => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`;
  // The free route server asks for no more than one request a second.
  async function routeServer(url) {
    const turn = queue; let done; queue = new Promise(ok => { done = ok; });
    await turn;
    try { const j = await getJson(url, {}, 15000); if (j.code !== 'Ok') throw new Error('No route'); return j; }
    catch (e) { routeFail = Date.now(); throw e; }
    finally { setTimeout(done, 1100); }
  }
  const canRoute = () => origin && navigator.onLine && Date.now() - routeFail > 60000;
  async function getRoutes(mode, list) {
    if (!canRoute()) return false;
    const r = routes[mode];
    if (!r.at || L_.distance(r.at, origin) > 75) { r.at = { lat: origin.lat, lon: origin.lon }; r.map = new Map(); }
    const at = r.at, m = r.map, want = list.filter(i => !m.has(i.id)).slice(0, 24);
    if (!want.length) return false;
    try {
      const j = await routeServer(`${C[mode].replace('{service}', 'table')}${[at, ...want].map(spot).join(';')}?sources=0&annotations=duration,distance`);
      want.forEach((i, n) => {
        const s = j.durations[0][n + 1], d = j.distances[0][n + 1], street = j.destinations?.[n + 1]?.name;
        m.set(i.id, s == null || d == null ? null : { m: d, min: Math.max(1, Math.round(s / 60)) });
        if (mode === 'walk' && street) streets.set(i.id, street);
      });
      return true;
    } catch { return false; }
  }
  async function refineTrips() {
    if (routing || busy || !origin) return;
    routing = true;
    const close = [...results].sort((a, b) => a.distance - b.distance).slice(0, 13).concat(results.slice(0, 4)).filter((i, n, all) => all.findIndex(o => o.id === i.id) === n);
    const changed = await getRoutes(filters.mode, [...close, ...likely.slice(0, 6)]);
    routing = false;
    if (changed) render(); else drawRoute();
  }
  // Draws the way to the open toilet, or to the recommended one. Dashed and straight when there is no real route.
  let drawn = '';
  async function drawRoute() {
    const to = current || hero, mode = filters.mode;
    if (!to || !origin) { line.clearLayers(); drawn = ''; return; }
    const key = `${mode} ${to.id} ${origin.lat.toFixed(3)} ${origin.lon.toFixed(3)}`;
    const paint = (path, real) => {
      line.clearLayers(); drawn = key + real;
      if (real) L.polyline(path, { color: '#fff', weight: 9, interactive: false }).addTo(line);
      L.polyline(path, { color: '#c4005f', weight: 5, dashArray: real ? null : '2 10', interactive: false }).addTo(line);
      if (current && fitNext) { fitNext = false; fit([origin, to, ...path.map(([lat, lon]) => ({ lat, lon }))]); }
    };
    if (lines.has(key)) { if (drawn !== key + true) paint(lines.get(key), true); return; }
    if (!drawn.startsWith(key)) paint([[origin.lat, origin.lon], [to.lat, to.lon]], false);
    if (!canRoute() || lines.get('asking') === key || routing || busy) return;
    lines.set('asking', key);
    try {
      const j = await routeServer(`${C[mode].replace('{service}', 'route')}${spot(origin)};${spot(to)}?overview=full&geometries=geojson`);
      lines.set(key, j.routes[0].geometry.coordinates.map(([x, y]) => [y, x]));
      if ((current || hero)?.id === to.id && filters.mode === mode) paint(lines.get(key), true);
    } catch {}
    if (lines.get('asking') === key) lines.delete('asking');
  }

  // ---------- pictures ----------
  const known = new Map(); // Wikidata id -> { photo, logo } file names
  const fileName = u => { try { return decodeURIComponent(u.split('/Special:FilePath/')[1]).replace(/_/g, ' '); } catch { return ''; } };
  function picBox(s) { const d = el('div', { className: 'pic' }); mapPic(d, s, 72); return d; }
  function setPic(box, file, alt, logo) {
    const img = el('img', { alt, className: logo ? 'logo' : '', src: `${C.commons}/wiki/Special:FilePath/${encodeURIComponent(file)}?width=250` });
    img.onload = () => box.replaceChildren(el('a', { href: `${C.commons}/wiki/File:${encodeURIComponent(file.replace(/ /g, '_'))}`, target: '_blank', rel: 'noopener', title: 'Picture credit' }, img));
  }
  async function lookUp(list) {
    const need = [...new Set(list.flatMap(s => s.photo ? [] : [s.wd, s.brand]).filter(q => q && !known.has(q)))].slice(0, 40);
    if (need.length && navigator.onLine) {
      const q = `SELECT ?i ?p ?l WHERE { VALUES ?i { ${need.map(i => 'wd:' + i).join(' ')} } OPTIONAL { ?i wdt:P18 ?p } OPTIONAL { ?i wdt:P154 ?l } }`;
      try {
        const j = await getJson(`${C.wikidata}?format=json&query=${encodeURIComponent(q)}`, {}, 15000);
        for (const i of need) known.set(i, {});
        for (const b of j.results.bindings) {
          const k = known.get(b.i.value.split('/').pop());
          if (k && !k.photo && b.p) k.photo = fileName(b.p.value);
          if (k && !k.logo && b.l) k.logo = fileName(b.l.value);
        }
      } catch {}
    }
  }
  async function fillPics(pairs) {
    await lookUp(pairs.map(p => p[1]));
    for (const [box, s] of pairs) {
      const own = known.get(s.wd) || {}, chain = known.get(s.brand) || {}, name = s.name || s.tags?.name || s.kind;
      if (s.photo || own.photo) setPic(box, s.photo || own.photo, `Photo of ${name}`, false);
      else if (own.logo || chain.logo) setPic(box, own.logo || chain.logo, `${name} logo`, true);
    }
  }
  // ---------- one picture for every toilet ----------
  let photos = [], photosAt = null;
  const kept = new Map(); // picture boxes are reused, so they do not flicker each time you move
  // Always there, and works offline for places already viewed: a small map centred on the toilet.
  function mapPic(box, i, size) {
    const z = 17, n = 2 ** z, x = (i.lon + 180) / 360 * n, y = (1 - Math.asinh(Math.tan(i.lat * Math.PI / 180)) / Math.PI) / 2 * n, half = size / 512;
    for (let a = Math.floor(x - half); a <= Math.floor(x + half); a++) for (let b = Math.floor(y - half); b <= Math.floor(y + half); b++) {
      const t = el('img', { alt: '', className: 'tile', crossOrigin: 'anonymous', loading: 'lazy' });
      t.style.left = (a - x) * 256 + size / 2 + 'px'; t.style.top = (b - y) * 256 + size / 2 + 'px';
      t.onerror = () => t.remove(); t.src = C.tiles.replace('{z}', z).replace('{x}', a).replace('{y}', b); box.append(t);
    }
    box.append(el('i'));
  }
  function photoFor(i) {
    const own = known.get(i.wd) || {}, chain = known.get(i.brand) || {};
    if (i.photo || own.photo) return { file: i.photo || own.photo, note: `Photo of ${nameOf(i)}.` };
    if (own.logo || chain.logo) return { file: own.logo || chain.logo, logo: true, note: 'Logo.' };
    const p = L_.matchPhoto(i, photos);
    return p && { file: p.file, note: p.loo ? 'Photo of toilets at or near this spot.' : `Street photo taken ${dist(p.distance)} away, not the toilet itself.` };
  }
  function picOf(i, place, size = 72) {
    const key = place + i.id; let box = kept.get(key);
    if (!box) { if (kept.size > 400) kept.clear(); box = el('div', { className: 'pic' }); mapPic(box, i, size); kept.set(key, box); }
    const p = photoFor(i);
    if (p && box.dataset.file !== p.file) {
      box.dataset.file = p.file;
      const img = el('img', { alt: p.note, className: p.logo ? 'logo' : '' });
      img.onload = () => box.replaceChildren(img);
      img.src = `${C.commons}/wiki/Special:FilePath/${encodeURIComponent(p.file)}?width=250`;
    }
    return box;
  }
  async function loadPhotos() {
    if (!origin || !navigator.onLine || photosAt && L_.distance(photosAt, origin) < 300) return;
    photosAt = { ...origin };
    const at = photosAt, venues = closest.filter(i => i.venue).slice(0, 40), found = [];
    const ask = q => getJson(`${C.commons}/w/api.php?action=query&format=json&origin=*&${q}`, {}, 15000);
    // Searching by title spreads the answers over the area. The plain "nearest photos" list can all come from one busy spot.
    const titled = async (word, metres) => {
      const j = await ask(`generator=search&gsrnamespace=6&gsrlimit=500&prop=coordinates&colimit=500&gsrsearch=${encodeURIComponent(`nearcoord:${metres}m,${at.lat.toFixed(3)},${at.lon.toFixed(3)} intitle:${word}`)}`);
      const got = Object.values(j.query?.pages || {}).filter(p => p.coordinates).map(p => ({ title: p.title, lat: p.coordinates[0].lat, lon: p.coordinates[0].lon }));
      found.push(...got); return got.length;
    };
    await Promise.all([lookUp(venues), (async () => {
      await titled('toilet', Math.min(3000, radius()));
      let n = await titled('geograph', 500);
      if (n < 150) n = await titled('geograph', Math.min(3000, radius()));
      if (!n) found.push(...((await ask(`list=geosearch&gsnamespace=6&gslimit=500&gsradius=1000&gscoord=${at.lat.toFixed(3)}%7C${at.lon.toFixed(3)}`)).query?.geosearch || [])); // outside Britain and Ireland
    })().catch(() => { setTimeout(() => { if (photosAt === at) photosAt = null; }, 60000); })]);
    if (photosAt === at || !photosAt) photos = found;
    render();
  }
  async function showPhotos(i) {
    $('photoBox').hidden = true;
    try {
      const j = await getJson(`${C.commons}/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggsnamespace=6&ggsradius=150&ggslimit=12&ggscoord=${i.lat}%7C${i.lon}&prop=imageinfo&iiprop=url%7Cmime%7Cextmetadata&iiurlwidth=330&iiextmetadatafilter=Artist%7CLicenseShortName`, {}, 15000);
      if (current?.id !== i.id) return;
      const plain = h => new DOMParser().parseFromString(h || '', 'text/html').body.textContent.trim().slice(0, 60);
      const shots = Object.values(j.query?.pages || {}).map(p => p.imageinfo?.[0] && { title: p.title.replace(/^File:|\.\w+$/g, ''), ...p.imageinfo[0] }).filter(p => p && p.mime === 'image/jpeg' && /^https:/.test(p.thumburl)).slice(0, 8);
      $('photos').replaceChildren(...shots.map(p => el('li', {}, el('a', { href: p.descriptionurl, target: '_blank', rel: 'noopener' }, el('img', { src: p.thumburl, alt: p.title, loading: 'lazy' })),
        el('small', { textContent: [plain(p.extmetadata?.Artist?.value), plain(p.extmetadata?.LicenseShortName?.value)].filter(Boolean).join(', ') }))));
      $('photoBox').hidden = !shots.length;
    } catch {}
  }
  async function showShops(i) {
    $('shops').replaceChildren(); $('shopsMsg').textContent = 'Looking for shops…';
    let saved = await tx('readonly', s => s.get(i.id), 'shops').catch(() => null);
    if ((!saved || Date.now() - saved.time > 30 * 864e5) && navigator.onLine) {
      try {
        saved = { id: i.id, time: Date.now(), shops: await overpass(L_.shopsQuery(i), j => L_.parseShops(j, i)) };
        tx('readwrite', s => { s.put(saved); }, 'shops').catch(() => {});
      } catch {}
    }
    if (current?.id !== i.id) return;
    if (!saved) { $('shopsMsg').textContent = navigator.onLine ? 'The shop server is too busy. Go back and try again in a minute.' : 'Offline, shops show only for toilets you have opened before.'; return; }
    $('shopsMsg').textContent = saved.shops.length ? 'Straight-line distance from each shop to the toilet.' : 'No named shops recorded within 250 m.';
    const pairs = saved.shops.map(s => [picBox(s), s]);
    $('shops').replaceChildren(...pairs.map(([box, s]) => el('li', {}, box, el('div', { className: 't' }, el('b', { textContent: s.name }),
      el('small', { textContent: `${dist(s.distance)} from the toilet, ${L_.compassPoint(L_.bearing(i, s))} of it` }),
      el('small', { textContent: cap(s.kind) + (s.toilet ? ', has its own toilet' : '') })))));
    fillPics(pairs);
  }

  // ---------- words ----------
  function nameOf(i) {
    if (i.tags.name) return i.tags.name;
    const what = i.venue ? (cap(i.kind) || 'Building') + (i.likely ? '' : ' with toilets') : { men: 'Men’s toilet', women: 'Women’s toilet' }[L_.onlyFor(i)] || 'Public toilet';
    return streets.has(i.id) ? `${what}, ${streets.get(i.id)}` : what;
  }
  const sizeText = i => i.cubicles ? `${cap(i.size)}, ${i.cubicles} cubicle${i.cubicles > 1 ? 's' : ''}` : i.size ? `${cap(i.size)}, judged from its building` : '';
  const whoText = i => i.tags['toilets:position'] === 'urinal' ? 'urinals only' : { men: 'men only', women: 'women only' }[L_.onlyFor(i)] || '';
  const costText = i => i.tags.fee === 'no' ? 'free' : i.tags.fee ? 'paid' : '';
  // Says what helps or stops you, and stays quiet about what nobody has recorded.
  function meta(i, brief) {
    const out = [];
    if (i.likely) out.push('not confirmed, ask staff');
    if (i.open !== null) out.push(el('span', { className: i.open ? 'open' : 'shut', textContent: i.open ? 'Open now' : 'Closed now' }));
    else if (!i.likely && !brief) out.push('hours not recorded');
    out.push(whoText(i), costText(i), i.cubicles ? `${i.cubicles} cubicle${i.cubicles > 1 ? 's' : ''}` : i.size ? `${i.size} building` : '', i.access === 'customers' ? 'customers only' : '', /^(yes|designated)$/.test(i.tags['toilets:wheelchair'] || i.tags.wheelchair || '') ? 'wheelchair access' : '');
    const kept = out.filter(Boolean); if (typeof kept[0] === 'string') kept[0] = cap(kept[0]);
    if (brief && !kept.length) return ['Few details recorded'];
    return kept.flatMap((k, n) => n ? [' · ', k] : [k]);
  }
  const mapsLink = i => `https://maps.apple.com/?daddr=${i.lat.toFixed(6)},${i.lon.toFixed(6)}&dirflg=${filters.mode === 'drive' ? 'd' : 'w'}`;
  function tripLine(i) { const t = trip(i); return [el('b', { textContent: cap(minutes(t)) }), ` ${filters.mode}, ${dist(t.m)}`]; }

  // ---------- drawing the page ----------
  function render() {
    showControls();
    if (!origin) return;
    const found = L_.search(items, origin, { ...filters, radius: radius() }, new Date());
    closest = L_.order(found.list.map(i => ({ ...i, trip: trip(i) })), 'distance'); results = L_.order(closest, filters.by);
    likely = found.likely; hidden = found.unknownSize;
    const recs = L_.recommend(results, filters.who, filters.by); hero = recs[0] || results[0] || null;
    const loading = busy && !results.length;

    const box = $('hero');
    if (hero) {
      const none = { open: 'None are recorded as open now. Best guess:', free: 'None are recorded as free. Best guess:', size: 'No sizes are recorded here. Best guess:', access: 'None are recorded with full access. Best guess:', baby: 'None are recorded with baby changing. Best guess:' };
      const note = !recs.length ? 'Everything here is closed now. The closest is:' : (filters.by === 'size' ? L_.tier(hero, 'size') === 3 : L_.tier(hero, filters.by) > 0) ? none[filters.by] : '';
      box.replaceChildren(...(note ? [el('p', { className: 'hint', textContent: note })] : []),
        el('div', { className: 'head' }, el('div', {}, el('h2', { textContent: nameOf(hero) }), el('p', { className: 'trip' }, ...tripLine(hero)), el('p', { className: 'meta' }, ...meta(hero))), picOf(hero, 'hero', 92)),
        el('div', { className: 'acts' }, el('a', { className: 'primary', href: mapsLink(hero), textContent: 'Directions' }), el('button', { type: 'button', className: 'plain', textContent: 'Details', onclick: () => openToilet(hero) })));
    } else if (loading) box.replaceChildren(...[1, 2, 3].map(() => el('div', { className: 'wait' })));
    else box.replaceChildren(...emptyState());

    const rest = results.filter(i => i.id !== hero?.id), also = new Set(recs.slice(1).map(i => i.id));
    $('picHint').hidden = !rest.length;
    $('count').textContent = rest.length ? `${rest.length} more within ${dist(radius())}` : '';
    $('list').replaceChildren(...rest.slice(0, shown).map(i => el('li', {}, el('button', { type: 'button', onclick: () => openToilet(i) }, picOf(i, 'row'),
      el('b', { textContent: nameOf(i) }), el('span', { className: 'd', textContent: minutes(i.trip) }),
      el('small', {}, ...(i === closest[0] ? [el('span', { className: 'tag', textContent: 'Closest' }), ' · '] : also.has(i.id) ? [el('span', { className: 'tag', textContent: 'Also good' }), ' · '] : []), ...meta(i, true)), el('small', { textContent: dist(i.trip.m) })))));
    $('more').hidden = rest.length <= shown;
    drawLikely(); drawMap(); status();
    if (current) fillDetail();
    if (fitNext && hero && !current) { if (!busy) fitNext = false; setSnap('mid'); fit([origin, hero, ...closest.slice(0, 2)]); }
    else if (snap !== 'full' && !document.body.classList.contains('dragging') && view === 'results') setSnap(snap);
    refineTrips();
    drawRoute();
    if (!busy && results.length) loadPhotos();
  }
  function emptyState() {
    const out = [], n = activeFilters(), next = RADII[filters.step + 1];
    const btn = (text, cls, go) => el('button', { type: 'button', className: cls, textContent: text, onclick: go });
    if (problem && !coverage()) {
      out.push(el('h2', { textContent: navigator.onLine ? 'The toilet server is busy' : 'You are offline here' }), el('p', { className: 'meta', textContent: navigator.onLine ? 'It is a free service and gets overloaded. A second try often works.' : 'This area is not saved. Your saved regions still work.' }),
        el('div', { className: 'acts' }, navigator.onLine ? btn('Try again', 'primary', () => ensure(true)) : btn('See saved regions', 'primary', openRegions)));
      return out;
    }
    out.push(el('h2', { textContent: `No toilets found within ${dist(radius())}` }), el('p', { className: 'meta', textContent: n ? 'Your filters may be hiding some.' : 'None are recorded this close.' }));
    const acts = el('div', { className: 'acts' });
    if (n) acts.append(btn('Clear filters', next ? 'plain' : 'primary', () => { Object.assign(filters, PLAIN, { step: filters.step }); changed(); }));
    if (next) acts.append(btn(`Search within ${dist(next)}`, 'primary', () => { filters.step++; fitNext = true; changed(); }));
    out.push(acts); return out;
  }
  function drawLikely() {
    const ask = likely.slice(0, 6), key = ask.map(i => i.id).join();
    $('likelyBox').hidden = !ask.length;
    if ($('likely').dataset.key !== key) {
      $('likely').dataset.key = key;
      const pairs = ask.map(i => [picBox(i), i]);
      $('likely').replaceChildren(...pairs.map(([box, i]) => el('li', {}, box, el('button', { type: 'button', className: 't', onclick: () => openToilet(i) }, el('b', { textContent: nameOf(i) }), el('small', { className: 'far' })))));
      fillPics(pairs);
    }
    [...$('likely').querySelectorAll('.far')].forEach((e, n) => { const t = trip(ask[n]); e.textContent = `${cap(minutes(t))} ${filters.mode}, ${dist(t.m)}`; });
  }
  function ago(t) {
    const h = (Date.now() - t) / 36e5, d = Math.round(h / 24);
    return h < 1 ? 'just now' : h < 24 ? `${Math.round(h)} h ago` : `${d} day${d > 1 ? 's' : ''} ago`;
  }
  function status() {
    if (!origin) return;
    const c = coverage(), rough = origin.gps && me?.accuracy > 200 ? `Location only accurate to ${dist(me.accuracy)}. ` : '';
    const where = c?.name || origin.name || '';
    if (busy) say(rough + (slow ? 'The free toilet server is slow today. Still trying…' : 'Looking for toilets…'));
    else if (c) say(`${rough}${where ? where + '. ' : ''}${problem ? (navigator.onLine ? 'Server busy' : 'Offline') + ', toilets saved' : 'Updated'} ${ago(c.time)}.`);
    else if (problem) say(rough + problem + (results.length ? ' Some toilets may be missing.' : ''));
  }

  // ---------- one toilet ----------
  function openToilet(i) {
    const again = current?.id === i.id; current = i; fitNext = true; heading ?? ($('dial').hidden = navigator.onLine);
    if (layer !== 'detail') openLayer('detail'); else show('detail');
    render(); setSnap('mid'); $('dName').focus({ preventScroll: true });
    fitNext = true; drawn = ''; drawRoute();
    if (again) return;
    $('photoBox').hidden = true; showShops(i); showPhotos(i);
    Promise.all(['walk', 'drive'].map(m => getRoutes(m, [i]))).then(r => { if (r.some(Boolean) && current?.id === i.id) render(); });
  }
  function fillDetail() {
    const i = current, t = i.tags, yes = { yes: 'Yes', designated: 'Yes', limited: 'Limited', no: 'No' };
    $('dName').textContent = nameOf(i); $('dTrip').replaceChildren(...tripLine(i)); $('dMeta').replaceChildren(...meta(i));
    const other = filters.mode === 'walk' ? 'drive' : 'walk', far = trip(i, other);
    const facts = [[other === 'drive' ? 'Driving' : 'Walking', `${cap(minutes(far))}, ${dist(far.m)}${other === 'drive' && far.exact ? ', without traffic' : ''}`],
      ['Hours', t.opening_hours], ['Cost', t.charge || cap(costText(i))], ['Wheelchair', yes[t['toilets:wheelchair'] || t.wheelchair]], ['Baby changing', yes[t.changing_table]], ['Size', sizeText(i)],
      ['Access', i.access === 'customers' ? 'Customers only' : i.venue && !i.likely ? 'Inside a venue, you may need to be a customer' : ''], ['Floor', t.level && t.level !== '0' ? t.level : ''], ['Run by', t.operator], ['Notes', t.description]];
    const missing = facts.slice(1, 6).filter(f => !f[1]).map(f => f[0].toLowerCase());
    $('dFacts').replaceChildren(...[...facts, ['Not recorded', missing.join(', ')]].filter(f => f[1]).map(f => el('div', {}, el('dt', { textContent: f[0] }), el('dd', { textContent: cap(f[1]) }))));
    if ($('dPic').firstChild !== picOf(i, 'detail', 92)) $('dPic').replaceChildren(picOf(i, 'detail', 92));
    const pic = photoFor(i); $('dCredit').hidden = !pic;
    if (pic) $('dCredit').replaceChildren(pic.note + ' ', el('a', { href: `${C.commons}/wiki/File:${encodeURIComponent(pic.file.replace(/ /g, '_'))}`, target: '_blank', rel: 'noopener', textContent: 'Credit' }));
    $('apple').href = mapsLink(i);
    $('google').href = `https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lon}&travelmode=${filters.mode === 'drive' ? 'driving' : 'walking'}`;
    aim();
  }
  function aim() {
    if (!current) return;
    const from = me || origin, b = L_.bearing(from, current);
    $('dDist').textContent = dist(L_.distance(from, current));
    $('dDir').textContent = `${L_.compassPoint(b)}, in a straight line`;
    $('arrow').style.transform = `rotate(${heading === null ? b : b - heading}deg)`;
    if (heading === null && !$('dialMsg').textContent) $('dialMsg').textContent = 'Arrow assumes the top of your screen is north. Tap Compass to turn it with you.';
  }
  function turn(e) {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null);
    if (h === null || h === undefined || h < 0) return;
    heading = (h + (screen.orientation?.angle || 0)) % 360;
    $('dialMsg').textContent = 'Hold your phone flat and follow the arrow.';
    aim();
  }
  let compassOn = false;
  $('compass').onclick = async () => {
    $('dial').hidden = false; aim();
    const none = t => { $('dialMsg').textContent = t + ' The arrow assumes the top of your screen is north.'; };
    try {
      const D = self.DeviceOrientationEvent;
      if (!D) throw 0;
      if (D.requestPermission && await D.requestPermission() !== 'granted') throw 0;
      if (!compassOn) addEventListener('ondeviceorientationabsolute' in self ? 'deviceorientationabsolute' : 'deviceorientation', turn);
      compassOn = true;
      setTimeout(() => { if (heading === null) none('No compass on this device.'); }, 2500);
    } catch { none('Compass not allowed.'); }
  };
  $('back').onclick = closeLayer;

  // ---------- location ----------
  function gotFix(p) {
    const next = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy };
    const far = !me || L_.distance(me, next) > 10; me = next; store.set('located', true);
    if (firstFix) { firstFix = false; setOrigin({ ...me, gps: true }); }
    else if (origin?.gps && far) { origin = { ...me, gps: true }; render(); ensure(); }
    else if (far) drawMap();
    aim();
  }
  function startScreen(title, text, button) { $('startTitle').textContent = title; $('startText').textContent = text; $('startBtn').hidden = !button; if (button) $('startBtn').textContent = button; if (view === 'start') setSnap('mid'); }
  function noFix(e) {
    if (me) return;
    if (e.code === 1) {
      navigator.geolocation.clearWatch(watching); watching = false; store.set('located', false);
      if (origin) say('Location is off for this app.');
      startScreen('Location is turned off', 'On iPhone, open Settings, Privacy & Security, Location Services, Safari Websites, and choose While Using. Or search for a place above.', 'Try again');
    } else startScreen('Still looking for you', 'Your phone cannot find its location yet. Move near a window or outside, or search for a place above.', 'Try again');
  }
  function start() {
    if (!navigator.geolocation || !isSecureContext) { startScreen('Location needs a secure page', 'Open this app from its https address, or search for a place above.', ''); return; }
    firstFix = !me;
    if (me) setOrigin({ ...me, gps: true }); else if (view === 'start') startScreen('Finding you…', 'Tap Allow if your phone asks.', 'Finding you…');
    if (watching === false) watching = navigator.geolocation.watchPosition(gotFix, noFix, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
  }
  $('startBtn').onclick = () => { if (watching !== false && !me) { navigator.geolocation.clearWatch(watching); watching = false; } start(); };
  $('locate').onclick = start;
  $('hereBtn').onclick = () => {
    const y = (map.getSize().y - covered() + 150) / 2, c = map.containerPointToLatLng([map.getSize().x / 2, y]).wrap(); // middle of the part you can see
    setOrigin({ lat: c.lat, lon: c.lng });
  };

  // ---------- place search ----------
  $('placeForm').onsubmit = async e => {
    e.preventDefault(); const q = $('place').value.trim(); if (!q) return;
    $('place').blur(); const out = $('placeResults'); out.replaceChildren(el('li', { textContent: 'Searching…' }));
    try {
      const r = await getJson(`${C.nominatim}/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, {}, 15000);
      out.replaceChildren(...r.map(p => el('li', {}, el('button', { type: 'button', textContent: p.display_name, onclick: () => {
        out.replaceChildren(); $('place').value = p.name || p.display_name.split(',')[0]; setOrigin({ lat: +p.lat, lon: +p.lon, name: $('place').value });
      } }))));
      if (!r.length) out.append(el('li', { textContent: 'No place found with that name.' }));
    } catch { out.replaceChildren(el('li', { textContent: navigator.onLine ? 'Place search did not answer. Try again.' : 'You are offline. Saved regions are under Offline.' })); }
  };
  $('place').oninput = () => { if (!$('place').value) $('placeResults').replaceChildren(); };

  // ---------- filters ----------
  const form = $('filterForm');
  function showControls() {
    $('radius').value = filters.step; $('radiusOut').textContent = dist(radius()); $('radius').setAttribute('aria-valuetext', dist(radius()));
    $('units').textContent = miles ? 'Use kilometres' : 'Use miles';
    for (const n of ['open', 'wheelchair', 'free', 'baby', 'venues', 'unknown']) form.elements[n].checked = filters[n];
    $('by').value = filters.by;
    form.elements.size.value = filters.size; form.elements.who.value = filters.who;
    for (const b of document.querySelectorAll('#chips [data-f]')) b.setAttribute('aria-pressed', filters[b.dataset.f]);
    for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', filters.mode === b.dataset.mode);
    const n = activeFilters(); $('filtersBtn').textContent = n ? `Filters (${n})` : 'Filters'; $('filtersBtn').classList.toggle('on', n > 0);
    $('unknownRow').hidden = filters.size === 'any' || !hidden; $('unknownText').textContent = `Also show ${hidden} with no size recorded`;
    $('apply').textContent = results.length ? `Show ${results.length} toilet${results.length > 1 ? 's' : ''}` : 'Show results';
  }
  function changed(load = true) { store.set('filters', filters); shown = 20; render(); showControls(); if (load) ensure(); }
  form.onsubmit = e => e.preventDefault();
  $('radius').oninput = () => { filters.step = +$('radius').value; fitNext = true; render(); showControls(); };
  form.onchange = e => {
    if (e.target.type === 'radio') filters[e.target.name] = e.target.value; else if (e.target.name) filters[e.target.name] = e.target.checked;
    fitNext = true; changed(e.target.id === 'radius');
  };
  for (const b of document.querySelectorAll('#chips [data-f]')) b.onclick = () => { filters[b.dataset.f] = !filters[b.dataset.f]; fitNext = true; changed(false); };
  for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => { filters.mode = b.dataset.mode; changed(false); };
  $('by').onchange = () => { filters.by = $('by').value; fitNext = true; changed(false); };
  $('filtersBtn').onclick = () => openLayer('filters');
  $('apply').onclick = closeLayer;
  $('reset').onclick = () => { Object.assign(filters, PLAIN); fitNext = true; changed(); };
  $('units').onclick = () => { miles = !miles; store.set('miles', miles); render(); };
  $('more').onclick = () => { shown += 40; render(); };

  // ---------- offline regions ----------
  const real = a => a.items.filter(i => !i.likely).length;
  function openRegions() { $('saveMsg').textContent = ''; drawRegions(); openLayer('regions'); }
  function drawRegions() {
    $('saveWhere').textContent = origin ? origin.gps ? 'where you are' : origin.name || 'the point you chose' : 'a place (find one first)';
    $('saveBtn').disabled = !origin;
    const pinned = areas.filter(a => a.pinned).sort((a, b) => a.name.localeCompare(b.name));
    const link = (text, a, onclick) => el('button', { type: 'button', className: 'text', textContent: text, ariaLabel: `${text} ${a.name}`, onclick });
    $('saved').replaceChildren(...pinned.map(a => el('li', {},
      el('div', { className: 'n' }, a.name, el('small', { textContent: `${real(a)} toilets within ${dist(a.radius)}, updated ${ago(a.time)}` })),
      link('View', a, () => { closeLayer(); setTimeout(() => setOrigin({ lat: a.lat, lon: a.lon, name: a.name }), 50); }),
      link('Update', a, () => save(a, a.radius, a)),
      link('Delete', a, async () => { areas = areas.filter(o => o !== a); remerge(); drawRegions(); render(); await tx('readwrite', s => { s.delete(a.id); }).catch(() => {}); }))));
    if (!pinned.length) $('saved').append(el('li', { className: 'hint', textContent: 'No regions saved yet.' }));
  }
  async function save(at, r, old) {
    $('saveBtn').disabled = true; $('saveMsg').textContent = 'Downloading toilets. A big city can take up to a minute…';
    try {
      const a = await download(at, r);
      Object.assign(a, { pinned: true, id: old ? old.id : 'region-' + a.time, name: old ? old.name : at.name || await placeName(at) || `${a.lat}, ${a.lon}` });
      await addArea(a);
      const kept = await navigator.storage?.persist?.().catch(() => false);
      $('saveMsg').textContent = `Saved ${real(a)} toilets around ${a.name}.` + (kept || navigator.standalone ? '' : ' Add this app to your Home Screen so iPhone does not clear it.');
      problem = ''; addShops(a).then(render).catch(() => {});
    } catch (e) { $('saveMsg').textContent = e?.name === 'QuotaExceededError' ? 'Your phone is out of storage for this app. Delete a region and try again.' : `${why()} The region was not saved. Try again, or choose a smaller distance.`; }
    drawRegions(); render();
  }
  $('regionsBtn').onclick = openRegions;
  $('saveBtn').onclick = () => save({ ...origin }, +$('saveRadius').value);

  addEventListener('online', () => { failedAt = 0; problem = ''; render(); ensure(); });
  addEventListener('offline', () => { problem = why(); render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && origin) { render(); ensure(); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  showControls(); show('start');
  tx('readonly', s => s.getAll()).then(a => { areas = a || []; remerge(); }).catch(() => {}).then(() => { if (store.get('located', false)) start(); });
})();
