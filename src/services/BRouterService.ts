import { fetchWithResilience } from './net';

export interface RouteStats {
  distance: number; // in meters
  elevationGain: number; // in meters
  elevationLoss: number; // in meters
  duration: number; // in seconds
}

export interface ElevationPoint {
  distance: number; // cumulative distance in meters
  elevation: number; // meters
  lat: number;
  lon: number;
}

export interface SurfaceStat {
  type: string;
  distance: number; // in meters
  percentage: number;
  color: string;
}

export interface WayTypeStat {
  type: string;
  distance: number; // in meters
  percentage: number;
  color: string;
}

export interface RouteData {
  geojson: any;
  stats: RouteStats;
  elevationProfile: ElevationPoint[];
  surfaceStats: SurfaceStat[];
  wayTypeStats: WayTypeStat[];
}

export type BikeProfile = 'trekking' | 'gravel' | 'mtb' | 'road';

export interface RoutePreferences {
  profile: BikeProfile;
  allowedSurfaces: {
    asphalt: boolean;
    pavingStones: boolean;
    cobblestone: boolean;
    gravel: boolean;
    unpaved: boolean;
    unknown: boolean;
  };
  allowedWays: {
    ownCycleway: boolean;
    cycleLane: boolean;
    street: boolean;
    trackOrPath: boolean;
    other: boolean;
  };
}

const SURFACE_COLORS: Record<string, string> = {
  'Asphalt': '#0066cc', // Electric Blue
  'Asphalt (vermutet)': '#3385ff', // Light Blue
  'Schotter': '#ff9900', // Orange
  'Pflaster': '#999999', // Gray
  'Kopfsteinpflaster': '#666666', // Dark Gray
  'Unbefestigt': '#8b5a2b', // Brown
  'Unbefestigt (vermutet)': '#a0522d', // Sienna
  'Unbekannt': '#dddddd' // Light Gray
};

const WAY_TYPE_COLORS: Record<string, string> = {
  'Eigener Radweg': '#2ecc71', // Emerald Green
  'Radstreifen (Straße)': '#1abc9c', // Turquoise
  'Straße (ohne Radweg)': '#e74c3c', // Red
  'Wald- & Feldweg': '#d35400', // Pumpkin Orange
  'Sonstiges': '#95a5a6' // Gray
};

// Global memory cache for calculated route segments
const routeCache = new Map<string, RouteData>();



// Parse BRouter GeoJSON response into a rich RouteData object
const parseRouteData = (geojson: any): RouteData => {
  if (!geojson.features || geojson.features.length === 0) {
    throw new Error('No route returned by BRouter');
  }

  const routeFeature = geojson.features[0];
  const properties = routeFeature.properties;

  const distance = parseFloat(properties['track-length'] || '0');
  const elevationGain = parseFloat(properties['filtered ascend'] || '0');
  const duration = parseFloat(properties['total-time'] || '0');
  
  const messages: string[][] = properties.messages || [];
  if (messages.length < 2) {
    throw new Error('Missing route details in BRouter response');
  }

  const headers = messages[0];
  const lonIdx = headers.indexOf('Longitude');
  const latIdx = headers.indexOf('Latitude');
  const elevIdx = headers.indexOf('Elevation');
  const distIdx = headers.indexOf('Distance');
  const tagsIdx = headers.indexOf('WayTags');

  const elevationProfile: ElevationPoint[] = [];
  const surfaceDistances: Record<string, number> = {};
  const wayTypeDistances: Record<string, number> = {};
  let totalTrackDistance = 0;

  for (let i = 1; i < messages.length; i++) {
    const row = messages[i];
    if (row.length < headers.length) continue;

    const lon = parseFloat(row[lonIdx]) / 1e6;
    const lat = parseFloat(row[latIdx]) / 1e6;
    const elev = parseFloat(row[elevIdx]);
    const dist = parseFloat(row[distIdx]);
    const tagsStr = row[tagsIdx];

    totalTrackDistance += dist;

    elevationProfile.push({
      distance: totalTrackDistance,
      elevation: elev,
      lat,
      lon
    });

    const tags: Record<string, string> = {};
    tagsStr.split(' ').forEach(pair => {
      const [k, v] = pair.split('=');
      if (k && v) tags[k] = v;
    });

    const surface = tags['surface'];
    const highway = tags['highway'];

    let surfaceType = 'Unbekannt';
    if (surface) {
      if (['asphalt', 'concrete', 'paved'].includes(surface)) {
        surfaceType = 'Asphalt';
      } else if (['gravel', 'fine_gravel', 'compacted', 'pebblestone'].includes(surface)) {
        surfaceType = 'Schotter';
      } else if (['paving_stones', 'sett'].includes(surface)) {
        surfaceType = 'Pflaster';
      } else if (['cobblestone'].includes(surface)) {
        surfaceType = 'Kopfsteinpflaster';
      } else if (['dirt', 'earth', 'ground', 'grass', 'mud', 'sand'].includes(surface)) {
        surfaceType = 'Unbefestigt';
      } else {
        surfaceType = surface;
      }
    } else if (highway) {
      if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'unclassified', 'living_street'].includes(highway)) {
        surfaceType = 'Asphalt (vermutet)';
      } else if (['track', 'path', 'footway', 'bridleway'].includes(highway)) {
        surfaceType = 'Unbefestigt (vermutet)';
      } else if (highway === 'cycleway') {
        surfaceType = 'Asphalt (vermutet)';
      }
    }

    surfaceDistances[surfaceType] = (surfaceDistances[surfaceType] || 0) + dist;

    // Detect way type (especially cycleways)
    const isCyclewayTag = (val: string) => val && val !== 'no' && val !== 'none';
    const hasCyclewayLane = isCyclewayTag(tags['cycleway']) || 
                            isCyclewayTag(tags['cycleway:left']) || 
                            isCyclewayTag(tags['cycleway:right']) || 
                            isCyclewayTag(tags['cycleway:both']);

    const bicycleDesignated = ['designated', 'official', 'yes'].includes(tags['bicycle']);

    let wayType = 'Sonstiges';
    if (highway === 'cycleway') {
      wayType = 'Eigener Radweg';
    } else if ((highway === 'path' || highway === 'footway') && bicycleDesignated) {
      wayType = 'Eigener Radweg';
    } else if (hasCyclewayLane) {
      wayType = 'Radstreifen (Straße)';
    } else if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'unclassified', 'living_street'].includes(highway)) {
      wayType = 'Straße (ohne Radweg)';
    } else if (['track', 'path', 'footway', 'bridleway'].includes(highway)) {
      wayType = 'Wald- & Feldweg';
    }

    wayTypeDistances[wayType] = (wayTypeDistances[wayType] || 0) + dist;
  }

  // Calculate raw gain and loss to scale filtered descend
  let rawGain = 0;
  let rawLoss = 0;
  for (let i = 1; i < elevationProfile.length; i++) {
    const diff = elevationProfile[i].elevation - elevationProfile[i - 1].elevation;
    if (diff > 0) {
      rawGain += diff;
    } else {
      rawLoss += Math.abs(diff);
    }
  }
  const elevationLoss = rawGain > 0 ? Math.round((elevationGain / rawGain) * rawLoss) : Math.round(rawLoss);

  const totalCalcDist = Object.values(surfaceDistances).reduce((a, b) => a + b, 0);
  const surfaceStats: SurfaceStat[] = Object.entries(surfaceDistances).map(([type, dist]) => ({
    type,
    distance: dist,
    percentage: totalCalcDist > 0 ? (dist / totalCalcDist) * 100 : 0,
    color: SURFACE_COLORS[type] || '#dddddd'
  })).sort((a, b) => b.distance - a.distance);

  const wayTypeStats: WayTypeStat[] = Object.entries(wayTypeDistances).map(([type, dist]) => ({
    type,
    distance: dist,
    percentage: totalCalcDist > 0 ? (dist / totalCalcDist) * 100 : 0,
    color: WAY_TYPE_COLORS[type] || '#dddddd'
  })).sort((a, b) => b.distance - a.distance);

  return {
    geojson,
    stats: {
      distance,
      elevationGain,
      elevationLoss,
      duration
    },
    elevationProfile,
    surfaceStats,
    wayTypeStats
  };
};

// BRouter endpoints with fallback support
export const BROUTER_ENDPOINTS = [
  'https://brouter.de'
];

// Calculate a specific route segment using a custom profile ID on a specific endpoint
export const calculateRouteWithProfile = async (
  coordinates: Array<[number, number]>,
  profileId: string,
  endpoint: string
): Promise<RouteData> => {
  const cacheKey = `${profileId}:${coordinates.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('|')}`;
  if (routeCache.has(cacheKey)) {
    return routeCache.get(cacheKey)!;
  }

  const lonlats = coordinates.map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join('|');
  const routeParams = {
    lonlats,
    profile: profileId,
    format: 'geojson'
  };
  const routeUrl = `${endpoint}/brouter?${new URLSearchParams(routeParams).toString()}`;
  
  const routeResponse = await fetchWithResilience(routeUrl);
  if (!routeResponse.ok) {
    throw new Error(`Route calculation failed on ${endpoint}: ${routeResponse.statusText}`);
  }

  const geojson = await routeResponse.json();
  const routeData = parseRouteData(geojson);
  routeCache.set(cacheKey, routeData);
  return routeData;
};

// Custom profile generator and uploader on a specific endpoint
export const uploadCustomProfile = async (prefs: RoutePreferences, endpoint: string): Promise<string> => {
  const baseProfileName = (prefs.profile === 'gravel' || prefs.profile === 'mtb') ? 'gravel' : 'trekking';
  const profileResponse = await fetch(`/profiles/${baseProfileName}.brf`);
  if (!profileResponse.ok) {
    throw new Error(`Failed to fetch base profile ${baseProfileName}: ${profileResponse.statusText}`);
  }
  let profileContent = await profileResponse.text();

  const globalSwitches = [
    `assign avoid_surface_asphalt = ${!prefs.allowedSurfaces.asphalt ? 'true' : 'false'}`,
    `assign avoid_surface_gravel = ${!prefs.allowedSurfaces.gravel ? 'true' : 'false'}`,
    `assign avoid_surface_paving_stones = ${!prefs.allowedSurfaces.pavingStones ? 'true' : 'false'}`,
    `assign avoid_surface_cobblestone = ${!prefs.allowedSurfaces.cobblestone ? 'true' : 'false'}`,
    `assign avoid_surface_unpaved = ${!prefs.allowedSurfaces.unpaved ? 'true' : 'false'}`,
    `assign avoid_surface_unknown = ${!prefs.allowedSurfaces.unknown ? 'true' : 'false'}`,
    
    `assign avoid_way_own_cycleway = ${!prefs.allowedWays.ownCycleway ? 'true' : 'false'}`,
    `assign avoid_way_cycle_lane = ${!prefs.allowedWays.cycleLane ? 'true' : 'false'}`,
    `assign avoid_way_street = ${!prefs.allowedWays.street ? 'true' : 'false'}`,
    `assign avoid_way_track_or_path = ${!prefs.allowedWays.trackOrPath ? 'true' : 'false'}`,
    `assign avoid_way_other = ${!prefs.allowedWays.other ? 'true' : 'false'}`
  ].join('\n');

  profileContent = profileContent.replace(
    '---context:global',
    `---context:global\n\n# Custom variables inserted by Trip Planner\n${globalSwitches}\n`
  );

  const customWayLogic = `

---context:way

# =========================================================================
# Custom routing modifiers appended by Trip Planner
# =========================================================================

# 1. Classify surface types
assign is_asphalt_surface =
  if surface=asphalt|concrete|paved then true
  else if and surface= highway=motorway|trunk|primary|secondary|tertiary|residential|service|unclassified|living_street|cycleway then true
  else false

assign is_gravel_surface =
  if surface=gravel|fine_gravel|compacted|pebblestone then true
  else false

assign is_paving_stones_surface =
  if surface=paving_stones|sett then true
  else false

assign is_cobblestone_surface =
  if surface=cobblestone then true
  else false

assign is_unpaved_surface =
  if surface=dirt|earth|ground|grass|mud|sand then true
  else if and surface= highway=track|path|footway|bridleway then true
  else false

assign is_unknown_surface =
  if not or is_asphalt_surface or is_gravel_surface or is_paving_stones_surface or is_cobblestone_surface is_unpaved_surface
  then true
  else false

# 2. Classify way types

# Detect roadside cycleways / lanes
assign is_roadside_cycleway =
  if or cycleway:both=lane|track|shared_lane|share_busway
     or cycleway:right=lane|track|shared_lane|share_busway
        cycleway:left=lane|track|shared_lane|share_busway
  then true
  else false

# Eigener Radweg: highway=cycleway or (highway=path|footway and bicycle=designated|yes|permissive)
assign is_own_cycleway =
  if highway=cycleway then true
  else if and highway=path|footway bicycle=designated|yes|permissive then true
  else false

# Radstreifen (Straße): roadside cycleway lanes and NOT own cycleway
assign is_cycle_lane =
  if and is_roadside_cycleway not is_own_cycleway then true
  else false

# Straße (ohne Radweg): normal roads and NOT roadside cycleway lanes and NOT own cycleway
assign is_street =
  if and highway=motorway|trunk|primary|secondary|tertiary|residential|service|unclassified|living_street
         not or is_own_cycleway is_roadside_cycleway
  then true
  else false

# Wald- & Feldweg: track, path, footway, bridleway and NOT own cycleway
assign is_track_or_path =
  if and highway=track|path|footway|bridleway not is_own_cycleway then true
  else false

# Sonstiges (Other): anything else
assign is_other_way =
  if not or is_own_cycleway or is_cycle_lane or is_street is_track_or_path
  then true
  else false
# 3. Apply avoid-penalties (costfactor multiplier of 20.0)
assign costfactor =
  if and avoid_surface_asphalt is_asphalt_surface then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_surface_gravel is_gravel_surface then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_surface_paving_stones is_paving_stones_surface then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_surface_cobblestone is_cobblestone_surface then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_surface_unpaved is_unpaved_surface then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_surface_unknown is_unknown_surface then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_way_own_cycleway is_own_cycleway then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_way_cycle_lane is_cycle_lane then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_way_street is_street then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_way_track_or_path is_track_or_path then multiply costfactor 20.0
  else costfactor

assign costfactor =
  if and avoid_way_other is_other_way then multiply costfactor 20.0
  else costfactor
`;
  profileContent += customWayLogic;

  const uploadUrl = `${endpoint}/brouter/profile`;
  const uploadResponse = await fetchWithResilience(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8'
    },
    body: profileContent
  });

  if (!uploadResponse.ok) {
    throw new Error(`Profile upload failed on ${endpoint}: ${uploadResponse.statusText}`);
  }

  const uploadResult = await uploadResponse.json();
  const profileId = uploadResult.profileid;
  if (!profileId || uploadResult.error) {
    throw new Error(`Profile compile error on ${endpoint}: ${uploadResult.error}`);
  }

  return profileId;
};

// Central function called by the App (with fallback endpoints support)
export const calculateRoute = async (
  coordinates: [number, number][],
  prefs: RoutePreferences
): Promise<RouteData | null> => {
  if (coordinates.length < 2) return null;

  let lastError: any = null;
  for (const endpoint of BROUTER_ENDPOINTS) {
    try {
      // Upload custom profile and calculate route on the same active endpoint
      const profileId = await uploadCustomProfile(prefs, endpoint);
      return await calculateRouteWithProfile(coordinates, profileId, endpoint);
    } catch (error) {
      console.warn(`BRouter calculation failed on ${endpoint}:`, error);
      lastError = error;
    }
  }

  console.error('BRouter calculation failed:', lastError);
  return null;
};

export const exportToGPX = (routeData: RouteData): string => {
  const geojson = routeData.geojson;
  const coordinates: [number, number, number][] = geojson.features[0].geometry.coordinates; // [lon, lat, elev]
  
  let gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Bicycle Trip Planner" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Geplante Fahrradtour</name>
    <desc>Erstellt mit dem Fahrrad-Routenplaner</desc>
  </metadata>
  <trk>
    <name>Fahrradroute</name>
    <trkseg>
`;

  coordinates.forEach(([lon, lat, elev]) => {
    gpx += `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">
        <ele>${(elev || 0).toFixed(1)}</ele>
      </trkpt>\n`;
  });

  gpx += `    </trkseg>
  </trk>
</gpx>`;

  return gpx;
};
