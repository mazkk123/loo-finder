// The free public services the app reads from. If the first address in a list fails, the next is tried.
self.LOO_CONFIG = {
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'],
  nominatim: 'https://nominatim.openstreetmap.org',
  tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
};
