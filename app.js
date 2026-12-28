(() => {
  const L_ = self.Logic, C = self.LOO_CONFIG, $ = id => document.getElementById(id);
  const RADII = [250, 500, 1000, 1500, 2000, 3000, 5000, 10000, 15000, 25000];
  const FRESH = 7 * 864e5, KEEP_AUTO = 12;
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  // ---------- saved areas (IndexedDB) ----------
  let areas = [], items = [], dbp;
  const db = () => dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('loo-finder', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('areas', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  async function tx(mode, work) {
    const d = await db();
    return new Promise((ok, no) => {
      const t = d.transaction('areas', mode), r = work(t.objectStore('areas'));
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
  const filters = { step: 2, size: 'any', open: false, wheelchair: false, free: false, baby: false, venues: true, unknown: false, ...store.get('filters', {}) };
  let miles = store.get('miles', /^en-(GB|US)\b/.test(navigator.language));
  let me = null, origin = null, shown = 40, results = [], current = null, heading = null;
  let busy = false, failedAt = 0, watching = false, firstFix = true, problem = '';
  const dist = m => L_.formatDistance(m, miles);
  const radius = () => RADII[filters.step] || 1000;
  const say = t => { if ($('status').textContent !== t) $('status').textContent = t; };

  // ---------- map ----------
  const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([20, 0], 1);
  map.attributionControl.setPrefix(false);
  L.tileLayer(C.tiles, { maxZoom: 19, crossOrigin: true, attribution: '© OpenStreetMap contributors' }).addTo(map);
  const dots = L.layerGroup().addTo(map);
  let meDot, ring, moved = false;
  map.on('dragend', () => { moved = true; $('hereBtn').hidden = false; });

  function drawMap(fit) {
    dots.clearLayers();
    for (const i of results.slice(0, 400).reverse())
      L.circleMarker([i.lat, i.lon], {
        radius: { small: 7, medium: 10, large: 14 }[i.size] || 8, weight: 2.5, color: '#fff', fillOpacity: 1,
        fillColor: i === results[0] ? '#d1006c' : i.open === false ? '#7a8299' : '#0b3fa8',
      }).on('click', () => showDetail(i)).addTo(dots);
    if (origin) {
      if (ring) ring.remove();
      ring = L.circle([origin.lat, origin.lon], { radius: radius(), color: '#0b3fa8', weight: 1.5, fillOpacity: .04, interactive: false }).addTo(map);
      if (fit) map.fitBounds(ring.getBounds(), { animate: false });
    }
    if (me) {
      if (!meDot) meDot = L.circleMarker([me.lat, me.lon], { radius: 9, weight: 3, color: '#0d1b3d', fillColor: '#ffd21f', fillOpacity: 1, interactive: false }).addTo(map);
      meDot.setLatLng([me.lat, me.lon]).bringToFront();
    }
  }

  // ---------- drawing the page ----------
  const nameOf = i => i.tags.name || (i.venue ? (i.kind ? i.kind[0].toUpperCase() + i.kind.slice(1) : 'Building') + ' with toilets' : 'Public toilet');
  const sizeText = i => i.cubicles ? `${i.size[0].toUpperCase() + i.size.slice(1)}, ${i.cubicles} cubicle${i.cubicles > 1 ? 's' : ''}` : i.size ? `${i.size[0].toUpperCase() + i.size.slice(1)}, judged from its building` : 'Size not recorded';
  function arrowSvg(deg) {
    const s = $('arrow').cloneNode(true); s.removeAttribute('id'); s.style.transform = `rotate(${deg}deg)`; return s;
  }
  function render(fit) {
    if (!origin) return;
    const found = L_.search(items, origin, { ...filters, radius: radius() }, new Date());
    results = found.list;
    const from = origin.gps ? '' : ` from ${origin.name || 'the point you chose'}`;
    const near = results[0], box = $('nearest');
    box.replaceChildren();
    if (near) {
      const b = el('button', { className: 'near', type: 'button', onclick: () => showDetail(near) }, arrowSvg(near.bearing),
        el('div', {}, el('b', { textContent: dist(near.distance) }), el('span', { textContent: `${nameOf(near)}, ${L_.compassPoint(near.bearing)}${from}` })));
      box.append(b);
    }
    $('count').textContent = results.length ? `${results.length} toilet${results.length > 1 ? 's' : ''} within ${dist(radius())}` : busy ? 'Looking for toilets…' : `No matches within ${dist(radius())}`;
    $('unknownRow').hidden = filters.size === 'any' || !found.unknownSize;
    $('unknownText').textContent = `Also show ${found.unknownSize} with no size recorded`;
    const list = $('list'); list.replaceChildren();
    for (const i of results.slice(0, shown)) {
      const bits = el('small');
      if (i.open !== null) bits.append(el('span', { className: i.open ? 'open' : 'shut', textContent: i.open ? 'Open now' : 'Closed now' }), ' · ');
      bits.append([sizeText(i), i.tags.fee === 'no' ? 'free' : i.tags.fee ? 'paid' : '', i.access === 'customers' ? 'customers only' : ''].filter(Boolean).join(' · '));
      list.append(el('li', {}, el('button', { type: 'button', onclick: () => showDetail(i) }, el('b', { textContent: nameOf(i) }), el('span', { className: 'd', textContent: dist(i.distance) }), bits, el('span', { className: 'w', textContent: `about ${L_.walkMinutes(i.distance)} min walk` }))));
    }
    if (!results.length && !busy) list.append(el('li', { className: 'empty', textContent: 'Try a wider radius or fewer filters.' }));
    $('more').hidden = results.length <= shown;
    drawMap(fit);
    status();
  }
  function ago(t) {
    const h = (Date.now() - t) / 36e5;
    return h < 1 ? 'within the last hour' : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} day${Math.round(h / 24) > 1 ? 's' : ''} ago`;
  }
  const coverage = () => areas.filter(a => L_.covers(a, origin, radius())).sort((a, b) => b.time - a.time)[0];
  function status() {
    if (!origin) return;
    const c = coverage(), where = c && c.name ? `${origin.gps ? 'You are in' : 'Looking in'} ${c.name}. ` : '';
    const rough = origin.gps && me.accuracy > 200 ? `Your location is only accurate to ${dist(me.accuracy)}. ` : '';
    if (busy) say(rough + 'Getting the latest toilets for this area…');
    else if (c) say(rough + where + (problem ? `No connection, using toilets saved ${ago(c.time)}.` : `Toilets updated ${ago(c.time)}.`));
    else if (problem) say(rough + problem + (items.length ? ' Part of this area is not saved, so some toilets may be missing.' : ' No toilets are saved for this area yet.'));
  }

  // ---------- network ----------
  async function getJson(url, opts = {}, ms = 45000) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
    try {
      const r = await fetch(url, { ...opts, signal: stop.signal });
      if (!r.ok) throw new Error('Server answered ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  // The point sent out is rounded to about 100 m, and the radius widened to make up for it.
  async function download(at, r) {
    const lat = +at.lat.toFixed(3), lon = +at.lon.toFixed(3); let err;
    for (const url of C.overpass) {
      try {
        const json = await getJson(url, { method: 'POST', body: new URLSearchParams({ data: L_.overpassQuery(lat, lon, r + 100) }) });
        return { lat, lon, radius: r, time: Date.now(), items: L_.parseOverpass(json) };
      } catch (e) { err = e; if (!navigator.onLine) break; }
    }
    throw err;
  }
  async function placeName(at) {
    try {
      const j = await getJson(`${C.nominatim}/reverse?format=jsonv2&zoom=12&lat=${at.lat.toFixed(3)}&lon=${at.lon.toFixed(3)}`, {}, 10000);
      const a = j.address || {}, town = a.suburb || a.city_district || a.town || a.village || a.city || a.municipality || a.county, wide = a.city || a.county || a.state;
      return [...new Set([town, wide])].filter(Boolean).join(', ') || j.name || '';
    } catch { return ''; }
  }
  const why = () => navigator.onLine ? 'The map server did not answer.' : 'You are offline.';
  async function ensure(force) {
    if (!origin || busy) return;
    const c = coverage();
    if (!force && c && Date.now() - c.time < FRESH) { problem = ''; return; }
    if (!force && Date.now() - failedAt < 60000) return;
    busy = true; render();
    const at = { ...origin }, r = radius();
    try {
      const a = await download(at, r + Math.max(500, Math.min(r / 2, 2000)));
      a.id = 'auto-' + a.time;
      a.name = await placeName(at);
      problem = ''; failedAt = 0;
      await addArea(a).catch(() => {}); // still usable this visit if the phone refuses to store it
    } catch { failedAt = Date.now(); problem = why(); }
    busy = false; render();
    if (!problem && origin && !coverage()) ensure(); // moved or widened while waiting
  }
  function setOrigin(o, fit = true) {
    origin = o; shown = 40; moved = false; $('hereBtn').hidden = true; failedAt = 0;
    render(fit); ensure();
  }

  // ---------- location ----------
  function gotFix(p) {
    const next = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy };
    const far = !me || L_.distance(me, next) > 10; me = next; store.set('located', true);
    if (firstFix) { firstFix = false; setOrigin({ ...me, gps: true }); }
    else if (origin.gps && far) { origin = { ...me, gps: true }; render(); ensure(); }
    else if (far) drawMap();
    if (current) aim();
  }
  function noFix(e) {
    if (me) return;
    if (e.code === 1) { navigator.geolocation.clearWatch(watching); watching = false; store.set('located', false); }
    const text = e.code === 1 ? 'Location is turned off for this app. On iPhone: Settings, Privacy & Security, Location Services, Safari Websites, While Using. Or pick a place under Offline regions.'
      : 'Your phone cannot find its location yet. Move near a window or outside; it will keep trying.';
    say(text); if (!origin) askButton();
  }
  function start() {
    if (!navigator.geolocation || !isSecureContext) { say('This page must be opened from an https address to use your location.'); return; }
    firstFix = !me; if (me) setOrigin({ ...me, gps: true }); else say('Finding you…');
    if (watching === false) watching = navigator.geolocation.watchPosition(gotFix, noFix, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
  }
  function askButton() { $('nearest').replaceChildren(el('button', { className: 'find', type: 'button', textContent: 'Find the nearest toilet', onclick: start })); }

  // ---------- one toilet ----------
  function aim() {
    const from = me || origin, d = L_.distance(from, current), b = L_.bearing(from, current);
    $('dDist').textContent = dist(d);
    $('dDir').textContent = `${L_.compassPoint(b)}, about ${L_.walkMinutes(d)} min walk`;
    $('arrow').style.transform = `rotate(${heading === null ? b : b - heading}deg)`;
  }
  function showDetail(i) {
    current = i; $('dName').textContent = nameOf(i); aim();
    const t = i.tags, yes = { yes: 'Yes', designated: 'Yes', limited: 'Limited', no: 'No' }, w = t['toilets:wheelchair'] || t.wheelchair;
    const facts = [['Size', sizeText(i)],
      ['Open', (i.open === null ? '' : i.open ? 'Open now. ' : 'Closed now. ') + (t.opening_hours || 'Hours not recorded')],
      ['Cost', t.fee === 'no' ? 'Free' : t.fee ? t.charge || 'There is a charge' : 'Not recorded'],
      ['Wheelchair', yes[w] || 'Not recorded'], ['Baby changing', yes[t.changing_table] || 'Not recorded'],
      ['Who for', i.access === 'customers' ? 'Customers only' : i.venue ? 'Inside a venue, you may need to be a customer' : 'Public'],
      ['Floor', t.level], ['Run by', t.operator], ['Notes', t.description]];
    $('dFacts').replaceChildren(...facts.filter(f => f[1]).map(f => el('div', {}, el('dt', { textContent: f[0] }), el('dd', { textContent: f[1] }))));
    $('apple').href = `https://maps.apple.com/?daddr=${i.lat},${i.lon}&dirflg=w`;
    $('google').href = `https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lon}&travelmode=walking`;
    $('detail').showModal();
  }
  function turn(e) {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null);
    if (h === null || h === undefined || h < 0) return;
    heading = (h + (screen.orientation?.angle || 0)) % 360;
    $('compass').textContent = 'Compass on. Hold your phone flat and follow the arrow.';
    if (current) aim();
  }
  $('compass').onclick = async () => {
    try {
      const D = self.DeviceOrientationEvent;
      if (!D) throw 0;
      if (D.requestPermission && await D.requestPermission() !== 'granted') throw 0;
      addEventListener('ondeviceorientationabsolute' in self ? 'deviceorientationabsolute' : 'deviceorientation', turn);
      setTimeout(() => { if (heading === null) $('compass').textContent = 'No compass here. The arrow assumes the top of your screen is north.'; }, 2500);
    } catch { $('compass').textContent = 'Compass not allowed. The arrow assumes the top of your screen is north.'; }
  };
  $('detail').addEventListener('close', () => { current = null; });

  // ---------- regions ----------
  function drawRegions() {
    $('saveWhere').textContent = origin ? origin.gps ? 'where you are' : origin.name || 'the point you chose' : 'a place (find one first)';
    $('saveBtn').disabled = !origin;
    const pinned = areas.filter(a => a.pinned).sort((a, b) => a.name.localeCompare(b.name));
    $('saved').replaceChildren(...pinned.map(a => el('li', {},
      el('div', { className: 'n' }, a.name, el('small', { textContent: `${a.items.length} toilets within ${dist(a.radius)}, updated ${ago(a.time)}` })),
      el('button', { className: 'link', textContent: 'View', ariaLabel: `View ${a.name}`, onclick: () => { $('regions').close(); setOrigin({ lat: a.lat, lon: a.lon, name: a.name }); } }),
      el('button', { className: 'link', textContent: 'Update', ariaLabel: `Update ${a.name}`, onclick: () => save(a, a.radius, a) }),
      el('button', { className: 'link', textContent: 'Delete', ariaLabel: `Delete ${a.name}`, onclick: async () => {
        areas = areas.filter(o => o !== a); remerge(); drawRegions(); render();
        await tx('readwrite', s => { s.delete(a.id); }).catch(() => {});
      } }))));
    if (!pinned.length) $('saved').append(el('li', { className: 'empty', textContent: 'No regions saved yet.' }));
  }
  async function save(at, r, old) {
    $('saveBtn').disabled = true; $('saveMsg').textContent = 'Downloading toilets. A big city can take up to a minute…';
    try {
      const a = await download(at, r);
      Object.assign(a, { pinned: true, id: old ? old.id : 'region-' + a.time, name: old ? old.name : origin.name || await placeName(at) || `${a.lat}, ${a.lon}` });
      await addArea(a);
      const kept = await navigator.storage?.persist?.().catch(() => false);
      $('saveMsg').textContent = `Saved ${a.items.length} toilets around ${a.name}.` + (kept || navigator.standalone ? '' : ' Add this app to your Home Screen so iPhone does not clear it.');
      problem = '';
    } catch (e) { $('saveMsg').textContent = e && e.name === 'QuotaExceededError' ? 'Your phone is out of storage for this app. Delete a region and try again.' : `${why()} The region was not saved. Try again, or choose a smaller distance.`; }
    drawRegions(); render();
  }
  $('regionsBtn').onclick = () => { $('saveMsg').textContent = ''; drawRegions(); $('regions').showModal(); };
  $('saveBtn').onclick = () => save({ ...origin }, +$('saveRadius').value);
  $('placeForm').onsubmit = async e => {
    e.preventDefault(); const q = $('place').value.trim(); if (!q) return;
    const out = $('placeResults'); out.replaceChildren(el('li', { textContent: 'Searching…' }));
    try {
      const r = await getJson(`${C.nominatim}/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, {}, 15000);
      out.replaceChildren(...r.map(p => el('li', {}, el('button', { type: 'button', textContent: p.display_name, onclick: () => {
        out.replaceChildren(); setOrigin({ lat: +p.lat, lon: +p.lon, name: p.name || p.display_name.split(',')[0] }); drawRegions();
      } }))));
      if (!r.length) out.append(el('li', { textContent: 'No place found with that name.' }));
    } catch { out.replaceChildren(el('li', { textContent: `${why()} You can still view saved regions below.` })); }
  };

  // ---------- controls ----------
  const form = $('filters');
  function showControls() {
    $('radius').value = filters.step; $('radiusOut').textContent = dist(radius());
    $('radius').setAttribute('aria-valuetext', dist(radius()));
    $('units').textContent = miles ? 'Use kilometres' : 'Use miles';
    for (const n of ['open', 'wheelchair', 'free', 'baby', 'venues', 'unknown']) form.elements[n].checked = filters[n];
    form.elements.size.value = filters.size;
  }
  form.onsubmit = e => e.preventDefault();
  $('radius').oninput = () => { filters.step = +$('radius').value; showControls(); render(true); };
  form.onchange = e => {
    if (e.target.name === 'size') filters.size = e.target.value; else if (e.target.name) filters[e.target.name] = e.target.checked;
    store.set('filters', filters); shown = 40; render(); if (e.target.id === 'radius') ensure();
  };
  $('units').onclick = () => { miles = !miles; store.set('miles', miles); showControls(); render(); };
  $('more').onclick = () => { shown += 40; render(); };
  $('locate').onclick = start;
  $('hereBtn').onclick = () => { const c = map.getCenter().wrap(); setOrigin({ lat: c.lat, lon: c.lng }); };
  for (const d of document.querySelectorAll('dialog')) {
    d.querySelector('.close').onclick = () => d.close();
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
  }
  addEventListener('online', () => { failedAt = 0; problem = ''; ensure(); render(); });
  addEventListener('offline', () => { problem = why(); render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && origin) { render(); ensure(); } });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  showControls(); askButton();
  tx('readonly', s => s.getAll()).then(a => { areas = a || []; remerge(); }).catch(() => {}).then(() => { if (store.get('located', false)) start(); });
})();
