// The free public services the app reads from. If the first address in a list fails, the next is tried.
self.LOO_CONFIG = {
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'],
  nominatim: 'https://nominatim.openstreetmap.org',
  // Real walking and driving routes, and pictures of shops and streets.
  walk: 'https://routing.openstreetmap.de/routed-foot/{service}/v1/foot/',
  drive: 'https://routing.openstreetmap.de/routed-car/{service}/v1/driving/',
  wikidata: 'https://query.wikidata.org/sparql',
  commons: 'https://commons.wikimedia.org',
  tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
};
