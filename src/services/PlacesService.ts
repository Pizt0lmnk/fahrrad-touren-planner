import type { CityResult } from './StopFinderService';
import { getHaversineDistance } from './StopFinderService';

const CELL_SIZE = 0.25; // 0.25 degree cells (~28km lat, ~18km lon)

let placesPromise: Promise<CityResult[]> | null = null;
const gridIndex = new Map<string, CityResult[]>();

const getGridKey = (lat: number, lon: number): string => {
  const latCell = Math.floor(lat / CELL_SIZE);
  const lonCell = Math.floor(lon / CELL_SIZE);
  return `${latCell},${lonCell}`;
};

/**
 * Lazy loads places.json once and builds the spatial grid index.
 */
export const loadPlaces = (): Promise<CityResult[]> => {
  if (!placesPromise) {
    placesPromise = fetch('/data/places.json')
      .then(res => {
        if (!res.ok) {
          throw new Error(`Failed to fetch places.json: ${res.statusText}`);
        }
        return res.json();
      })
      .then((places: CityResult[]) => {
        for (const place of places) {
          const key = getGridKey(place.lat, place.lon);
          if (!gridIndex.has(key)) {
            gridIndex.set(key, []);
          }
          gridIndex.get(key)!.push(place);
        }
        return places;
      })
      .catch(err => {
        console.error('Error loading places dataset:', err);
        placesPromise = null; // Reset to allow retry
        throw err;
      });
  }
  return placesPromise;
};

/**
 * Offline replacement for fetching nearby cities within a radius.
 */
export const getNearbyCities = async (
  lat: number,
  lon: number,
  radiusMeters: number
): Promise<CityResult[]> => {
  await loadPlaces();

  // Bounding box for the radius in degrees
  const latDegreeDelta = radiusMeters / 111111;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const lonDegreeDelta = cosLat > 0 ? radiusMeters / (111111 * cosLat) : 0;

  const minLat = lat - latDegreeDelta;
  const maxLat = lat + latDegreeDelta;
  const minLon = lon - lonDegreeDelta;
  const maxLon = lon + lonDegreeDelta;

  const minLatCell = Math.floor(minLat / CELL_SIZE);
  const maxLatCell = Math.floor(maxLat / CELL_SIZE);
  const minLonCell = Math.floor(minLon / CELL_SIZE);
  const maxLonCell = Math.floor(maxLon / CELL_SIZE);

  const candidates: CityResult[] = [];

  for (let l = minLatCell; l <= maxLatCell; l++) {
    for (let o = minLonCell; o <= maxLonCell; o++) {
      const key = `${l},${o}`;
      const cellPlaces = gridIndex.get(key);
      if (cellPlaces) {
        candidates.push(...cellPlaces);
      }
    }
  }

  // Filter candidates by exact Haversine distance
  return candidates.filter(place => {
    return getHaversineDistance(lat, lon, place.lat, place.lon) <= radiusMeters;
  });
};

/**
 * Offline replacement for fetching nearby cities in a batch.
 */
export const getNearbyCitiesBatch = async (
  points: { lat: number; lon: number }[],
  radiusMeters: number
): Promise<CityResult[][]> => {
  const promises = points.map(p => getNearbyCities(p.lat, p.lon, radiusMeters));
  return Promise.all(promises);
};
