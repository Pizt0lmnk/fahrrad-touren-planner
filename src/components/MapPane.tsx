import React, { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Polyline, CircleMarker, Popup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { RouteData, ElevationPoint } from '../services/BRouterService';
import { reverseGeocode } from '../services/GeocodingService';
import type { LogicalStop } from '../services/StopFinderService';

interface MapPaneProps {
  startCoords: [number, number] | null;
  setStartCoords: (coords: [number, number] | null) => void;
  setStartAddress: (addr: string) => void;
  
  endCoords: [number, number] | null;
  setEndCoords: (coords: [number, number] | null) => void;
  setEndAddress: (addr: string) => void;
  
  routeData: RouteData | null;
  hoveredPoint: ElevationPoint | null;
  initialCenter: [number, number];

  logicalStops: LogicalStop[];
  stopsEnabled: boolean;
}

// Custom Leaflet Icons using DivIcon to avoid Vite asset loading bugs
const createCustomIcon = (type: 'start' | 'end') => {
  return L.divIcon({
    className: 'custom-div-icon',
    html: `<div class="marker-pin ${type === 'start' ? 'start-pin' : 'end-pin'}"></div>`,
    iconSize: [30, 42],
    iconAnchor: [15, 42]
  });
};

const startIcon = createCustomIcon('start');
const endIcon = createCustomIcon('end');

const createStopIcon = (num: number) => {
  return L.divIcon({
    className: 'custom-div-icon',
    html: `<div class="marker-pin stop-pin"><span>${num}</span></div>`,
    iconSize: [30, 42],
    iconAnchor: [15, 42]
  });
};

// Component to handle map click events
const MapEventsHandler: React.FC<{
  startCoords: [number, number] | null;
  setStartCoords: (coords: [number, number] | null) => void;
  setStartAddress: (addr: string) => void;
  setEndCoords: (coords: [number, number] | null) => void;
  setEndAddress: (addr: string) => void;
}> = ({
  startCoords,
  setStartCoords,
  setStartAddress,
  setEndCoords,
  setEndAddress
}) => {
  useMapEvents({
    click: async (e) => {
      const lat = e.latlng.lat;
      const lon = e.latlng.lng;
      
      if (!startCoords) {
        setStartCoords([lat, lon]);
        setStartAddress("Lädt Adresse...");
        const address = await reverseGeocode(lat, lon);
        setStartAddress(address);
      } else {
        setEndCoords([lat, lon]);
        setEndAddress("Lädt Adresse...");
        const address = await reverseGeocode(lat, lon);
        setEndAddress(address);
      }
    }
  });
  return null;
};

// Component to auto-fit map view to route bounds or points
const MapViewAdjuster: React.FC<{
  startCoords: [number, number] | null;
  endCoords: [number, number] | null;
  routeData: RouteData | null;
  initialCenter: [number, number];
}> = ({ startCoords, endCoords, routeData, initialCenter }) => {
  const map = useMap();
  const routeDataRef = useRef<RouteData | null>(null);
  const initialCenterRef = useRef<[number, number]>(initialCenter);

  useEffect(() => {
    // Invalidate map size on mount and observe resizes (like devtools opening or flexbox layout changes)
    map.invalidateSize();
    
    const container = map.getContainer();
    if (!container) return;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });

    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
    };
  }, [map]);

  useEffect(() => {
    // Pan to initialCenter if it changes and no coordinates have been set
    if (
      !startCoords && 
      !endCoords && 
      (initialCenter[0] !== initialCenterRef.current[0] || initialCenter[1] !== initialCenterRef.current[1])
    ) {
      initialCenterRef.current = initialCenter;
      map.setView(initialCenter, 13);
    }
  }, [initialCenter, startCoords, endCoords, map]);

  useEffect(() => {
    // Fit bounds to route geometry if calculated
    if (routeData && routeData !== routeDataRef.current) {
      routeDataRef.current = routeData;
      const coordinates: [number, number][] = routeData.geojson.features[0].geometry.coordinates.map(
        ([lon, lat]: [number, number]) => [lat, lon]
      );
      if (coordinates.length > 0) {
        const bounds = L.latLngBounds(coordinates);
        map.fitBounds(bounds, { padding: [50, 50] });
      }
    } else if (startCoords && !endCoords) {
      // Pan to start coords
      map.setView(startCoords, 13);
    }
  }, [startCoords, endCoords, routeData, map]);

  return null;
};

export const MapPane: React.FC<MapPaneProps> = ({
  startCoords,
  setStartCoords,
  setStartAddress,
  endCoords,
  setEndCoords,
  setEndAddress,
  routeData,
  hoveredPoint,
  initialCenter,
  logicalStops,
  stopsEnabled
}) => {
  
  // Drag handler for Start Marker
  const handleStartDragEnd = async (e: L.DragEndEvent) => {
    const marker = e.target;
    if (marker) {
      const position = marker.getLatLng();
      const lat = position.lat;
      const lon = position.lng;
      setStartCoords([lat, lon]);
      setStartAddress("Lädt Adresse...");
      const address = await reverseGeocode(lat, lon);
      setStartAddress(address);
    }
  };

  // Drag handler for End Marker
  const handleEndDragEnd = async (e: L.DragEndEvent) => {
    const marker = e.target;
    if (marker) {
      const position = marker.getLatLng();
      const lat = position.lat;
      const lon = position.lng;
      setEndCoords([lat, lon]);
      setEndAddress("Lädt Adresse...");
      const address = await reverseGeocode(lat, lon);
      setEndAddress(address);
    }
  };

  // Parse geometry coordinates from route geojson
  const routePath: [number, number][] = routeData
    ? routeData.geojson.features[0].geometry.coordinates.map(([lon, lat]: [number, number]) => [lat, lon])
    : [];

  return (
    <div className="map-pane">
      {/* Banner instructing user */}
      {!startCoords && (
        <div className="map-instruction-banner">
          <span>🟢 Klicke auf die Karte, um den Startpunkt zu setzen</span>
        </div>
      )}
      {startCoords && !endCoords && (
        <div className="map-instruction-banner">
          <span>🔴 Klicke auf die Karte, um das Ziel zu setzen</span>
        </div>
      )}

      <MapContainer 
        id="map" 
        center={initialCenter}
        zoom={12} 
        zoomControl={false} // Disable to place it cleanly later or keep layout minimalist
        style={{ height: '100%', width: '100%' }}
      >
        {/* Modern CyclOSM Cycleway Map layer */}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, &copy; <a href="https://github.com/cyclosm/cyclosm-cartocss-style/releases">CyclOSM</a>'
          url="https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png"
          maxZoom={18}
        />

        {/* Start Point Marker */}
        {startCoords && (
          <Marker 
            position={startCoords} 
            icon={startIcon}
            draggable={true}
            eventHandlers={{ dragend: handleStartDragEnd }}
          />
        )}

        {/* End Point Marker */}
        {endCoords && (
          <Marker 
            position={endCoords} 
            icon={endIcon}
            draggable={true}
            eventHandlers={{ dragend: handleEndDragEnd }}
          />
        )}

        {/* Overnight Stops Markers */}
        {stopsEnabled && logicalStops.map((stop, index) => (
          <Marker
            key={stop.city.id}
            position={[stop.city.lat, stop.city.lon]}
            icon={createStopIcon(index + 1)}
          >
            <Popup>
              <div style={{ fontSize: '13px', padding: '2px' }}>
                <strong style={{ color: 'var(--text-primary)' }}>Tag {index + 1}: {stop.city.name}</strong>
                <div style={{ marginTop: '4px', color: 'var(--text-secondary)' }}>
                  Erreicht nach: <strong>{(stop.actualRouteDistance / 1000).toFixed(1)} km</strong>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Umweg: {stop.detourDistance.toFixed(0)}m vom Hauptweg
                </div>
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Route Line Overlay */}
        {routePath.length > 0 && (
          <Polyline 
            positions={routePath}
            color="var(--accent-color)"
            weight={5}
            opacity={0.85}
          />
        )}

        {/* Hover Point indicator from Elevation chart */}
        {hoveredPoint && (
          <CircleMarker
            center={[hoveredPoint.lat, hoveredPoint.lon]}
            radius={8}
            fillColor="#ffffff"
            color="var(--accent-color)"
            weight={3}
            fillOpacity={1}
          />
        )}

        {/* Map handlers */}
        <MapEventsHandler 
          startCoords={startCoords}
          setStartCoords={setStartCoords}
          setStartAddress={setStartAddress}
          setEndCoords={setEndCoords}
          setEndAddress={setEndAddress}
        />

        <MapViewAdjuster 
          startCoords={startCoords}
          endCoords={endCoords}
          routeData={routeData}
          initialCenter={initialCenter}
        />
      </MapContainer>
    </div>
  );
};
