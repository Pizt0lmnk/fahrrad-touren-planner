import React, { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { MapPane } from './components/MapPane';
import { calculateRoute, BROUTER_ENDPOINTS, uploadCustomProfile, calculateRouteWithProfile } from './services/BRouterService';
import type { RoutePreferences, RouteData, ElevationPoint } from './services/BRouterService';
import { pLimit } from './services/net';
import { 
  findLogicalStopsFromGeometry, 
  fetchOSRMRoute, 
  getGeometryPointsWithDistance, 
  mergeRouteSegments 
} from './services/StopFinderService';
import type { LogicalStop } from './services/StopFinderService';

export const App: React.FC = () => {
  const [startAddress, setStartAddress] = useState('');
  const [startCoords, setStartCoords] = useState<[number, number] | null>(null);
  
  const [endAddress, setEndAddress] = useState('');
  const [endCoords, setEndCoords] = useState<[number, number] | null>(null);
  
  const [prefs, setPrefs] = useState<RoutePreferences>({
    profile: 'trekking',
    allowedSurfaces: {
      asphalt: true,
      pavingStones: true,
      cobblestone: true,
      gravel: true,
      unpaved: true,
      unknown: true
    },
    allowedWays: {
      ownCycleway: true,
      cycleLane: true,
      street: true,
      trackOrPath: true,
      other: true
    }
  });
  
  const [routeData, setRouteData] = useState<RouteData | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hoveredPoint, setHoveredPoint] = useState<ElevationPoint | null>(null);
  const [initialCenter, setInitialCenter] = useState<[number, number]>([50.110922, 8.682127]); // Default Frankfurt
  
  const [stopsEnabled, setStopsEnabled] = useState(false);
  const [stopInterval, setStopInterval] = useState(200); // In km
  const [logicalStops, setLogicalStops] = useState<LogicalStop[]>([]);

  useEffect(() => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude;
          const lon = position.coords.longitude;
          setInitialCenter([lat, lon]);
        },
        (error) => {
          console.log("Initial geolocation prompt rejected or unavailable:", error);
        }
      );
    }
  }, []);

  const [lastCalculatedParams, setLastCalculatedParams] = useState<{
    startCoords: [number, number] | null;
    endCoords: [number, number] | null;
    prefs: RoutePreferences;
    stopsEnabled: boolean;
    stopInterval: number;
  } | null>(null);

  // Clear route when start or end coords are cleared
  useEffect(() => {
    if (!startCoords || !endCoords) {
      setRouteData(null);
      setRouteError(null);
      setLastCalculatedParams(null);
    }
  }, [startCoords, endCoords]);

  const handleCalculateRoute = async () => {
    if (!startCoords || !endCoords) return;
    setIsLoading(true);
    setRouteError(null);
    try {
      if (stopsEnabled) {
        // Step 1: Try to get OSRM route for fast overview
        let geometryCoords: [number, number][] = [];

        try {
          geometryCoords = await fetchOSRMRoute(startCoords, endCoords);
        } catch (osrmError) {
          console.warn("OSRM routing failed, falling back to full BRouter query:", osrmError);
          // Fallback: calculate the single large BRouter route
          const rawFullRoute = await calculateRoute([startCoords, endCoords], prefs);
          if (rawFullRoute && rawFullRoute.elevationProfile) {
            geometryCoords = rawFullRoute.elevationProfile.map(p => [p.lat, p.lon]);
          } else {
            throw new Error("BRouter fallback failed: No route found.");
          }
        }

        // Step 2: Convert coordinates to SimpleGeometryPoints with distance
        const geometryPoints = getGeometryPointsWithDistance(geometryCoords);
        const totalDistance = geometryPoints[geometryPoints.length - 1]?.distance || 0;

        // Step 3: Find logical stops using Overpass API
        const stops = await findLogicalStopsFromGeometry(
          geometryPoints,
          totalDistance,
          stopInterval * 1000 // Convert km to meters
        );

        setLogicalStops(stops);

        // Step 4: Calculate segments parallelly
        if (stops.length > 0) {
          const segmentCoordinatesList: Array<[number, number][]> = [];
          
          // First segment: Start -> Stop 1
          segmentCoordinatesList.push([startCoords, [stops[0].city.lat, stops[0].city.lon]]);
          
          // Intermediate segments: Stop i -> Stop i+1
          for (let i = 0; i < stops.length - 1; i++) {
            segmentCoordinatesList.push([
              [stops[i].city.lat, stops[i].city.lon],
              [stops[i + 1].city.lat, stops[i + 1].city.lon]
            ]);
          }

          // Last segment: Stop last -> End
          segmentCoordinatesList.push([
            [stops[stops.length - 1].city.lat, stops[stops.length - 1].city.lon],
            endCoords
          ]);

          // Upload custom profile once to a working endpoint
          let endpoint = BROUTER_ENDPOINTS[0];
          let profileId = '';
          let lastUploadError: any = null;

          for (const ep of BROUTER_ENDPOINTS) {
            try {
              profileId = await uploadCustomProfile(prefs, ep);
              endpoint = ep;
              break;
            } catch (err) {
              console.warn(`Profile upload failed on ${ep}:`, err);
              lastUploadError = err;
            }
          }

          if (!profileId) {
            throw lastUploadError || new Error('All BRouter endpoints failed profile upload.');
          }

          // Fetch all segments up to 2 concurrently
          const limit = pLimit(2);
          const segmentPromises = segmentCoordinatesList.map(coords => 
            limit(async () => {
              try {
                return await calculateRouteWithProfile(coords, profileId, endpoint);
              } catch (err) {
                console.error('Segment calculation failed:', err);
                return null;
              }
            })
          );
          const segmentResults = await Promise.all(segmentPromises);

          // Check if any segment failed
          const validSegments = segmentResults.filter((s): s is RouteData => s !== null);
          if (validSegments.length > 0) {
            // Merge all valid segments into a single RouteData
            const mergedRoute = mergeRouteSegments(validSegments);
            setRouteData(mergedRoute);
            
            if (validSegments.length < segmentResults.length) {
              setRouteError('Warnung: Einige Teilstrecken konnten nicht berechnet werden. Es wird eine unvollständige Route angezeigt.');
            } else {
              setRouteError(null);
            }
          } else {
            setRouteData(null);
            setRouteError('Einige Teilstrecken konnten nicht berechnet werden. Bitte passe deine Wegpunkte an.');
          }
        } else {
          // If no stops were found/needed, calculate the direct route
          const data = await calculateRoute([startCoords, endCoords], prefs);
          if (data) {
            setRouteData(data);
          } else {
            setRouteData(null);
            setRouteError('Keine Route gefunden.');
          }
        }
      } else {
        // Standard path calculation
        setLogicalStops([]);
        const data = await calculateRoute([startCoords, endCoords], prefs);
        if (data) {
          setRouteData(data);
          setRouteError(null);
        } else {
          setRouteData(null);
          setRouteError('Keine Route gefunden. Bitte überprüfe die Wegpunkte.');
        }
      }
      
      setLastCalculatedParams({
        startCoords,
        endCoords,
        prefs: { ...prefs },
        stopsEnabled,
        stopInterval
      });
    } catch (err) {
      console.error(err);
      setRouteData(null);
      setRouteError('Fehler bei der Routenberechnung. Bitte überprüfe die Wegpunkte und die Internetverbindung.');
      setLastCalculatedParams({
        startCoords,
        endCoords,
        prefs: { ...prefs },
        stopsEnabled,
        stopInterval
      });
    } finally {
      setIsLoading(false);
    }
  };

  const isOutdated = !lastCalculatedParams || 
    lastCalculatedParams.startCoords?.[0] !== startCoords?.[0] ||
    lastCalculatedParams.startCoords?.[1] !== startCoords?.[1] ||
    lastCalculatedParams.endCoords?.[0] !== endCoords?.[0] ||
    lastCalculatedParams.endCoords?.[1] !== endCoords?.[1] ||
    lastCalculatedParams.stopsEnabled !== stopsEnabled ||
    (stopsEnabled && lastCalculatedParams.stopInterval !== stopInterval) ||
    lastCalculatedParams.prefs.profile !== prefs.profile ||
    lastCalculatedParams.prefs.allowedSurfaces.asphalt !== prefs.allowedSurfaces.asphalt ||
    lastCalculatedParams.prefs.allowedSurfaces.pavingStones !== prefs.allowedSurfaces.pavingStones ||
    lastCalculatedParams.prefs.allowedSurfaces.cobblestone !== prefs.allowedSurfaces.cobblestone ||
    lastCalculatedParams.prefs.allowedSurfaces.gravel !== prefs.allowedSurfaces.gravel ||
    lastCalculatedParams.prefs.allowedSurfaces.unpaved !== prefs.allowedSurfaces.unpaved ||
    lastCalculatedParams.prefs.allowedSurfaces.unknown !== prefs.allowedSurfaces.unknown ||
    lastCalculatedParams.prefs.allowedWays.ownCycleway !== prefs.allowedWays.ownCycleway ||
    lastCalculatedParams.prefs.allowedWays.cycleLane !== prefs.allowedWays.cycleLane ||
    lastCalculatedParams.prefs.allowedWays.street !== prefs.allowedWays.street ||
    lastCalculatedParams.prefs.allowedWays.trackOrPath !== prefs.allowedWays.trackOrPath ||
    lastCalculatedParams.prefs.allowedWays.other !== prefs.allowedWays.other;

  return (
    <div className="app-container">
      <Sidebar 
        startAddress={startAddress}
        setStartAddress={setStartAddress}
        startCoords={startCoords}
        setStartCoords={setStartCoords}
        endAddress={endAddress}
        setEndAddress={setEndAddress}
        endCoords={endCoords}
        setEndCoords={setEndCoords}
        prefs={prefs}
        setPrefs={setPrefs}
        routeData={routeData}
        isLoading={isLoading}
        onHoverPoint={setHoveredPoint}
        hoveredPoint={hoveredPoint}
        onCalculateRoute={handleCalculateRoute}
        isOutdated={isOutdated}
        routeError={routeError}
        stopsEnabled={stopsEnabled}
        setStopsEnabled={setStopsEnabled}
        stopInterval={stopInterval}
        setStopInterval={setStopInterval}
        logicalStops={logicalStops}
      />
      
      <MapPane 
        startCoords={startCoords}
        setStartCoords={setStartCoords}
        setStartAddress={setStartAddress}
        endCoords={endCoords}
        setEndCoords={setEndCoords}
        setEndAddress={setEndAddress}
        routeData={routeData}
        hoveredPoint={hoveredPoint}
        initialCenter={initialCenter}
        logicalStops={logicalStops}
        stopsEnabled={stopsEnabled}
      />
    </div>
  );
};

export default App;
