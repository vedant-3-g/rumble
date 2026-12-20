const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter'
];

export default async function handler(req, res) {
  const lat = parseFloat(req.query.lat ?? '18.5204');
  const lng = parseFloat(req.query.lng ?? '73.8567');
  const radius = Math.min(15000, Math.max(500, parseInt(req.query.radius ?? '5000', 10) || 5000));

  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    return res.status(400).json({ error: 'Invalid lat/lng' });
  }

  const query = `[out:json][timeout:10];(node["amenity"="hospital"](around:${radius},${lat},${lng});way["amenity"="hospital"](around:${radius},${lat},${lng}););out center 25;`;

  for (const mirror of OVERPASS_MIRRORS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`${mirror}?data=${encodeURIComponent(query)}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'RumbleAid/1.0' }
      });
      clearTimeout(timer);
      if (!response.ok) continue;

      const data = await response.json();
      const seen = new Set();
      const hospitals = [];

      for (const el of data.elements || []) {
        const name = el.tags?.name?.trim();
        const hLat = el.lat ?? el.center?.lat;
        const hLng = el.lon ?? el.center?.lon;
        if (!name || !hLat || !hLng) continue;

        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        hospitals.push({
          id: `osm-${el.id}`,
          name,
          lat: hLat,
          lng: hLng,
          cardiac_beds: 4,
          trauma_beds: 4,
          maternity_beds: 3
        });
      }

      res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
      return res.status(200).json({ hospitals });
    } catch (_) {
      clearTimeout(timer);
    }
  }

  return res.status(504).json({ error: 'All Overpass mirrors timed out', hospitals: [] });
}
