import type { RouteData, ElevationPoint, SurfaceStat, WayTypeStat } from './BRouterService';

export interface CityResult {
  id: number;
  name: string;
  lat: number;
  lon: number;
  type: 'city' | 'town' | 'village' | 'other';
}

export interface LogicalStop {
  targetDistance: number; // target distance in meters (e.g., 200000)
  actualRouteDistance: number; // closest distance on the route in meters
  detourDistance: number; // straight-line distance from route to city in meters
  city: CityResult;
  score: number;
}

export interface SimpleGeometryPoint {
  lat: number;
  lon: number;
  distance: number; // cumulative distance in meters
}

// Haversine formula to compute distance between two lat/lon coordinates in meters
export const getHaversineDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371000; // Earth radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) *
    Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
};

// Fetch quick rough route from OSRM (returns coordinates as [lat, lon])
export const fetchOSRMRoute = async (
  start: [number, number],
  end: [number, number]
): Promise<[number, number][]> => {
  const url = `https://router.project-osrm.org/route/v1/driving/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson`;
  
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`OSRM API error: ${response.statusText}`);
  }
  const data = await response.json();
  if (!data.routes || data.routes.length === 0) {
    throw new Error('No route returned by OSRM');
  }
  
  return data.routes[0].geometry.coordinates.map(([lon, lat]: [number, number]) => [lat, lon] as [number, number]);
};

// Converts list of coordinates into SimpleGeometryPoint list with cumulative distances
export const getGeometryPointsWithDistance = (coords: [number, number][]): SimpleGeometryPoint[] => {
  const points: SimpleGeometryPoint[] = [];
  let totalDist = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) {
      totalDist += getHaversineDistance(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    }
    points.push({
      lat: coords[i][0],
      lon: coords[i][1],
      distance: totalDist
    });
  }
  return points;
};

// Samples coordinates along a route geometry at regular distance intervals (e.g. every 20-30 km)
export const sampleCoordinatesAlongRoute = (
  geometryPoints: SimpleGeometryPoint[],
  intervalMeters: number
): [number, number][] => {
  if (geometryPoints.length < 2) return [];

  const sampled: [number, number][] = [];
  let lastDistance = 0;

  // Skip the first and last points since we handle start/end separately
  for (let i = 1; i < geometryPoints.length - 1; i++) {
    const point = geometryPoints[i];
    if (point.distance - lastDistance >= intervalMeters) {
      sampled.push([point.lat, point.lon]);
      lastDistance = point.distance;
    }
  }

  return sampled;
};

// Overpass API fallback endpoints
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

// Simple in-memory cache for nearby cities
const nearbyCitiesCache = new Map<string, CityResult[]>();

// Helper to execute Overpass queries with fallback endpoint support
const executeOverpassQuery = async (query: string): Promise<any> => {
  let lastError: any = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(`${endpoint}?data=${encodeURIComponent(query)}`);
      if (response.status === 429) {
        console.warn(`Overpass endpoint ${endpoint} rate limited (429). Trying fallback...`);
        continue;
      }
      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
      }
      return await response.json();
    } catch (err) {
      console.warn(`Failed to query Overpass endpoint ${endpoint}:`, err);
      lastError = err;
    }
  }
  throw lastError || new Error('All Overpass API endpoints failed');
};

// Fetch cities, towns, and villages for multiple coordinates in a single batched request (with caching and fallbacks)
export const fetchNearbyCitiesBatch = async (
  points: { lat: number; lon: number }[],
  radiusMeters: number
): Promise<CityResult[][]> => {
  if (points.length === 0) return [];

  const resultsPerPoint: (CityResult[] | null)[] = new Array(points.length).fill(null);
  const cacheKeys = points.map(p => `${p.lat.toFixed(3)},${p.lon.toFixed(3)},${radiusMeters}`);

  const pointsToQuery: { index: number; lat: number; lon: number }[] = [];

  for (let i = 0; i < points.length; i++) {
    const key = cacheKeys[i];
    if (nearbyCitiesCache.has(key)) {
      resultsPerPoint[i] = nearbyCitiesCache.get(key)!;
    } else {
      pointsToQuery.push({ index: i, lat: points[i].lat, lon: points[i].lon });
    }
  }

  // If all points are cached, return them directly
  if (pointsToQuery.length === 0) {
    return resultsPerPoint as CityResult[][];
  }

  // Build the Union query for all points to query in a single HTTP request
  const aroundClauses = pointsToQuery.map(p => `
    node["place"="city"](around:${radiusMeters},${p.lat},${p.lon});
    node["place"="town"](around:${radiusMeters},${p.lat},${p.lon});
    node["place"="village"](around:${radiusMeters},${p.lat},${p.lon});
  `).join('\n');

  const query = `
    [out:json][timeout:25];
    (
      ${aroundClauses}
    );
    out body;
  `;

  try {
    const data = await executeOverpassQuery(query);
    const elements = data.elements || [];

    const allCities: CityResult[] = elements.map((el: any) => {
      let type: 'city' | 'town' | 'village' | 'other' = 'other';
      if (el.tags?.place === 'city') type = 'city';
      else if (el.tags?.place === 'town') type = 'town';
      else if (el.tags?.place === 'village') type = 'village';

      return {
        id: el.id,
        name: el.tags?.name || el.tags?.name_de || 'Unbenannter Ort',
        lat: el.lat,
        lon: el.lon,
        type,
      };
    });

    // Map the results back to each target point based on distance
    for (const pq of pointsToQuery) {
      const matched = allCities.filter(city => 
        getHaversineDistance(pq.lat, pq.lon, city.lat, city.lon) <= radiusMeters
      );

      // Deduplicate results for this point (since union queries can return unique but also overlapping nodes if they span close areas)
      const uniqueMatchedMap = new Map<number, CityResult>();
      for (const item of matched) {
        uniqueMatchedMap.set(item.id, item);
      }
      const uniqueMatched = Array.from(uniqueMatchedMap.values());

      const key = cacheKeys[pq.index];
      nearbyCitiesCache.set(key, uniqueMatched);
      resultsPerPoint[pq.index] = uniqueMatched;
    }
  } catch (error) {
    console.error('Failed to fetch nearby cities batch from Overpass API:', error);
    // Fill in empty arrays for failed query points
    for (const pq of pointsToQuery) {
      resultsPerPoint[pq.index] = [];
    }
  }

  return resultsPerPoint as CityResult[][];
};

// Fetch cities, towns, and villages near a specific coordinate using the Overpass API (with caching and fallbacks)
export const fetchNearbyCities = async (
  lat: number,
  lon: number,
  radiusMeters: number
): Promise<CityResult[]> => {
  const [results] = await fetchNearbyCitiesBatch([{ lat, lon }], radiusMeters);
  return results || [];
};

/**
 * Finds logical overnight stops along a geometry path.
 */
export const findLogicalStopsFromGeometry = async (
  geometryPoints: SimpleGeometryPoint[],
  totalDistance: number,
  intervalMeters: number,
  maxDeviationMeters: number = 25000
): Promise<LogicalStop[]> => {
  if (geometryPoints.length < 2) return [];

  const numberOfStops = Math.floor(totalDistance / intervalMeters);
  if (numberOfStops === 0) return [];

  const logicalStops: LogicalStop[] = [];

  // Determine all stop coordinates we want to search around
  const targetPoints: { lat: number; lon: number; targetDist: number }[] = [];
  for (let i = 1; i <= numberOfStops; i++) {
    const targetDist = i * intervalMeters;
    
    // Find closest route point to target distance
    let closestRoutePoint = geometryPoints[0];
    let minDiff = Math.abs(geometryPoints[0].distance - targetDist);
    
    for (const point of geometryPoints) {
      const diff = Math.abs(point.distance - targetDist);
      if (diff < minDiff) {
        minDiff = diff;
        closestRoutePoint = point;
      }
    }
    targetPoints.push({ lat: closestRoutePoint.lat, lon: closestRoutePoint.lon, targetDist });
  }

  // Optimize: Query all coordinates in a single batched Overpass request!
  const citiesPerStop = await fetchNearbyCitiesBatch(
    targetPoints.map(p => ({ lat: p.lat, lon: p.lon })),
    maxDeviationMeters
  );

  for (let i = 0; i < targetPoints.length; i++) {
    const { targetDist } = targetPoints[i];
    const candidates = citiesPerStop[i];

    if (candidates.length === 0) {
      continue;
    }

    // Score candidates
    const scoredCandidates = candidates.map(city => {
      let closestPointToCity = geometryPoints[0];
      let minDistanceToCity = getHaversineDistance(city.lat, city.lon, geometryPoints[0].lat, geometryPoints[0].lon);

      for (const point of geometryPoints) {
        const d = getHaversineDistance(city.lat, city.lon, point.lat, point.lon);
        if (d < minDistanceToCity) {
          minDistanceToCity = d;
          closestPointToCity = point;
        }
      }

      const detourDistance = minDistanceToCity;
      const distanceDifference = Math.abs(closestPointToCity.distance - targetDist);

      let typeWeight = 0.2;
      if (city.type === 'city') typeWeight = 1.0;
      else if (city.type === 'town') typeWeight = 0.8;
      else if (city.type === 'village') typeWeight = 0.5;

      const detourPenalty = detourDistance / maxDeviationMeters;
      const targetMismatchPenalty = distanceDifference / (intervalMeters * 0.25);

      const score = typeWeight - detourPenalty * 0.8 - targetMismatchPenalty * 0.4;

      return {
        targetDistance: targetDist,
        actualRouteDistance: closestPointToCity.distance,
        detourDistance,
        city,
        score
      };
    });

    scoredCandidates.sort((a, b) => b.score - a.score);
    logicalStops.push(scoredCandidates[0]);
  }

  return logicalStops;
};

/**
 * Merges multiple route segments into a single coherent RouteData object.
 */
export const mergeRouteSegments = (segments: RouteData[]): RouteData => {
  if (segments.length === 0) {
    throw new Error('Cannot merge empty list of segments');
  }
  if (segments.length === 1) {
    return segments[0];
  }

  // Sum stats
  let totalDistance = 0;
  let totalElevationGain = 0;
  let totalElevationLoss = 0;
  let totalDuration = 0;

  for (const segment of segments) {
    totalDistance += segment.stats.distance;
    totalElevationGain += segment.stats.elevationGain;
    totalElevationLoss += segment.stats.elevationLoss;
    totalDuration += segment.stats.duration;
  }

  // Merge elevation profile with distance offsets
  const mergedElevationProfile: ElevationPoint[] = [];
  let accumulatedDistanceOffset = 0;

  for (const segment of segments) {
    for (const point of segment.elevationProfile) {
      mergedElevationProfile.push({
        ...point,
        distance: point.distance + accumulatedDistanceOffset
      });
    }
    accumulatedDistanceOffset += segment.stats.distance;
  }

  // Merge GeoJSON coordinates
  const mergedCoordinates: [number, number, number][] = [];
  for (const segment of segments) {
    const coords = segment.geojson.features[0].geometry.coordinates;
    mergedCoordinates.push(...coords);
  }

  const geojson = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          'track-length': totalDistance.toString(),
          'filtered ascend': totalElevationGain.toString(),
          'total-time': totalDuration.toString(),
        },
        geometry: {
          type: 'LineString',
          coordinates: mergedCoordinates
        }
      }
    ]
  };

  // Merge surface stats
  const surfaceDistances: Record<string, number> = {};
  const surfaceColors: Record<string, string> = {};
  
  for (const segment of segments) {
    for (const stat of segment.surfaceStats) {
      surfaceDistances[stat.type] = (surfaceDistances[stat.type] || 0) + stat.distance;
      surfaceColors[stat.type] = stat.color;
    }
  }

  const totalSurfDist = Object.values(surfaceDistances).reduce((a, b) => a + b, 0);
  const surfaceStats: SurfaceStat[] = Object.entries(surfaceDistances).map(([type, dist]) => ({
    type,
    distance: dist,
    percentage: totalSurfDist > 0 ? (dist / totalSurfDist) * 100 : 0,
    color: surfaceColors[type] || '#dddddd'
  })).sort((a, b) => b.distance - a.distance);

  // Merge way type stats
  const wayTypeDistances: Record<string, number> = {};
  const wayTypeColors: Record<string, string> = {};

  for (const segment of segments) {
    if (!segment.wayTypeStats) continue;
    for (const stat of segment.wayTypeStats) {
      wayTypeDistances[stat.type] = (wayTypeDistances[stat.type] || 0) + stat.distance;
      wayTypeColors[stat.type] = stat.color;
    }
  }

  const totalWayDist = Object.values(wayTypeDistances).reduce((a, b) => a + b, 0);
  const wayTypeStats: WayTypeStat[] = Object.entries(wayTypeDistances).map(([type, dist]) => ({
    type,
    distance: dist,
    percentage: totalWayDist > 0 ? (dist / totalWayDist) * 100 : 0,
    color: wayTypeColors[type] || '#dddddd'
  })).sort((a, b) => b.distance - a.distance);

  return {
    geojson,
    stats: {
      distance: totalDistance,
      elevationGain: totalElevationGain,
      elevationLoss: totalElevationLoss,
      duration: totalDuration
    },
    elevationProfile: mergedElevationProfile,
    surfaceStats,
    wayTypeStats
  };
};
