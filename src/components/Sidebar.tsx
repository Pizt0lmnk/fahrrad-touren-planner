import React, { useState, useEffect, useRef } from 'react';
import { exportToGPX } from '../services/BRouterService';
import type { BikeProfile, RoutePreferences, RouteData, ElevationPoint } from '../services/BRouterService';
import { searchAddress, reverseGeocode } from '../services/GeocodingService';
import type { GeocodeResult } from '../services/GeocodingService';
import type { LogicalStop } from '../services/StopFinderService';

interface SidebarProps {
  startAddress: string;
  setStartAddress: (val: string) => void;
  startCoords: [number, number] | null;
  setStartCoords: (coords: [number, number] | null) => void;
  
  endAddress: string;
  setEndAddress: (val: string) => void;
  endCoords: [number, number] | null;
  setEndCoords: (coords: [number, number] | null) => void;
  
  prefs: RoutePreferences;
  setPrefs: React.Dispatch<React.SetStateAction<RoutePreferences>>;
  
  routeData: RouteData | null;
  isLoading: boolean;
  
  onHoverPoint: (point: ElevationPoint | null) => void;
  hoveredPoint: ElevationPoint | null;
  onCalculateRoute: () => void;
  isOutdated: boolean;
  routeError: string | null;

  stopsEnabled: boolean;
  setStopsEnabled: (val: boolean) => void;
  stopInterval: number;
  setStopInterval: (val: number) => void;
  logicalStops: LogicalStop[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  startAddress,
  setStartAddress,
  startCoords,
  setStartCoords,
  endAddress,
  setEndAddress,
  endCoords,
  setEndCoords,
  prefs,
  setPrefs,
  routeData,
  isLoading,
  onHoverPoint,
  hoveredPoint,
  onCalculateRoute,
  isOutdated,
  routeError,
  stopsEnabled,
  setStopsEnabled,
  stopInterval,
  setStopInterval,
  logicalStops
}) => {
  const [startQuery, setStartQuery] = useState(startAddress);
  const [endQuery, setEndQuery] = useState(endAddress);
  const [isLocating, setIsLocating] = useState(false);

  const handleLocateUser = () => {
    if (!navigator.geolocation) {
      alert("Geolokalisation wird von diesem Browser nicht unterstützt.");
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setStartCoords([lat, lon]);
        setStartAddress("Lädt Adresse...");
        setStartQuery("Lädt Adresse...");
        try {
          const address = await reverseGeocode(lat, lon);
          setStartAddress(address);
          setStartQuery(address);
        } catch (err) {
          const coordsStr = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
          setStartAddress(coordsStr);
          setStartQuery(coordsStr);
        }
        setIsLocating(false);
      },
      (error) => {
        console.error(error);
        setIsLocating(false);
        alert("Standort konnte nicht ermittelt werden. Bitte überprüfe deine Berechtigungen.");
      }
    );
  };
  
  const [startSuggestions, setStartSuggestions] = useState<GeocodeResult[]>([]);
  const [endSuggestions, setEndSuggestions] = useState<GeocodeResult[]>([]);
  
  const [showStartDrop, setShowStartDrop] = useState(false);
  const [showEndDrop, setShowEndDrop] = useState(false);
  
  const startTimer = useRef<any | null>(null);
  const endTimer = useRef<any | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Sync state if addresses are updated from Map clicks
  useEffect(() => {
    setStartQuery(startAddress);
  }, [startAddress]);

  useEffect(() => {
    setEndQuery(endAddress);
  }, [endAddress]);

  // Debounced search for Start point
  const handleStartChange = (val: string) => {
    setStartQuery(val);
    setStartAddress(val);
    if (val.trim().length < 3) {
      setStartSuggestions([]);
      return;
    }
    
    if (startTimer.current) clearTimeout(startTimer.current);
    startTimer.current = setTimeout(async () => {
      const res = await searchAddress(val);
      setStartSuggestions(res);
      setShowStartDrop(true);
    }, 600);
  };

  // Debounced search for End point
  const handleEndChange = (val: string) => {
    setEndQuery(val);
    setEndAddress(val);
    if (val.trim().length < 3) {
      setEndSuggestions([]);
      return;
    }
    
    if (endTimer.current) clearTimeout(endTimer.current);
    endTimer.current = setTimeout(async () => {
      const res = await searchAddress(val);
      setEndSuggestions(res);
      setShowEndDrop(true);
    }, 600);
  };

  const handleSelectStart = (item: GeocodeResult) => {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    setStartCoords([lat, lon]);
    setStartAddress(item.display_name);
    setStartQuery(item.display_name);
    setStartSuggestions([]);
    setShowStartDrop(false);
  };

  const handleSelectEnd = (item: GeocodeResult) => {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    setEndCoords([lat, lon]);
    setEndAddress(item.display_name);
    setEndQuery(item.display_name);
    setEndSuggestions([]);
    setShowEndDrop(false);
  };

  // Format duration in seconds to hours and minutes
  const formatDuration = (seconds: number) => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.round((seconds % 3600) / 60);
    if (hrs > 0) {
      return `${hrs} Std. ${mins} Min.`;
    }
    return `${mins} Min.`;
  };

  // Trigger GPX Download
  const handleDownloadGPX = () => {
    if (!routeData) return;
    const gpxText = exportToGPX(routeData);
    const blob = new Blob([gpxText], { type: 'application/gpx+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fahrradroute_${prefs.profile}_custom.gpx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Handle Mouse Move on SVG Elevation Chart to emit Hover Coordinates
  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement, MouseEvent>) => {
    if (!routeData || routeData.elevationProfile.length === 0 || !svgRef.current) return;
    
    const svgRect = svgRef.current.getBoundingClientRect();
    const hoverX = e.clientX - svgRect.left;
    const hoverPercent = Math.max(0, Math.min(1, hoverX / svgRect.width));
    
    const profile = routeData.elevationProfile;
    const totalDist = profile[profile.length - 1].distance;
    const targetDist = hoverPercent * totalDist;
    
    // Find closest point by binary search or direct iteration
    let closestPoint = profile[0];
    let minDiff = Math.abs(profile[0].distance - targetDist);
    
    for (let i = 1; i < profile.length; i++) {
      const diff = Math.abs(profile[i].distance - targetDist);
      if (diff < minDiff) {
        minDiff = diff;
        closestPoint = profile[i];
      }
    }
    
    onHoverPoint(closestPoint);
  };

  const handleSvgMouseLeave = () => {
    onHoverPoint(null);
  };

  // Elevation Chart drawing calculations
  let svgPath = '';
  let svgAreaPath = '';
  let minElev = 0;
  let maxElev = 100;
  let hoverX = 0;
  let hoverY = 0;

  if (routeData && routeData.elevationProfile.length > 1) {
    const profile = routeData.elevationProfile;
    const elevations = profile.map(p => p.elevation);
    minElev = Math.min(...elevations) - 10;
    maxElev = Math.max(...elevations) + 10;
    if (minElev < 0) minElev = 0;

    const elevRange = maxElev - minElev || 1;
    const totalDist = profile[profile.length - 1].distance || 1;

    // Build line path
    const points = profile.map(p => {
      const x = (p.distance / totalDist) * 100; // SVG coordinates (percentage 0-100)
      const y = 100 - ((p.elevation - minElev) / elevRange) * 100;
      return { x, y };
    });

    svgPath = `M ${points[0].x} ${points[0].y} ` + points.slice(1).map(p => `L ${p.x} ${p.y}`).join(' ');
    svgAreaPath = `${svgPath} L 100 100 L 0 100 Z`;

    // Calculate hover dot coordinates inside SVG viewport (viewBox: 0 0 100 100)
    if (hoveredPoint) {
      hoverX = (hoveredPoint.distance / totalDist) * 100;
      hoverY = 100 - ((hoveredPoint.elevation - minElev) / elevRange) * 100;
    }
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="sidebar-logo">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="5.5" cy="17.5" r="3.5" />
            <circle cx="18.5" cy="17.5" r="3.5" />
            <path d="M15 12.5V17" />
            <path d="M12 17H5.5" />
            <path d="M12 12.5H18.5" />
            <path d="M12 12.5L15 6h3" />
            <path d="M12 17l-3-4.5" />
            <path d="M9 12.5h3" />
          </svg>
        </div>
        <h1>Fahrrad-Tourenplaner</h1>
      </div>
      
      <div className="sidebar-content">
        {/* Destination Inputs */}
        <div className="form-group">
          <label className="form-label">Startpunkt</label>
          <div className="input-container">
            <span className="input-icon">🟢</span>
            <input 
              type="text" 
              className="form-input" 
              placeholder="Adresse eingeben..." 
              value={startQuery}
              onChange={(e) => handleStartChange(e.target.value)}
              onFocus={() => setShowStartDrop(true)}
              onBlur={() => setTimeout(() => setShowStartDrop(false), 200)}
            />
            <button
              type="button"
              className="locate-btn"
              onClick={handleLocateUser}
              disabled={isLocating}
              title="Aktuellen Standort verwenden"
            >
              {isLocating ? (
                <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <circle cx="12" cy="12" r="10" strokeDasharray="32" strokeDashoffset="8" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <circle cx="12" cy="12" r="3" />
                  <line x1="12" y1="1" x2="12" y2="4" />
                  <line x1="12" y1="20" x2="12" y2="23" />
                  <line x1="1" y1="12" x2="4" y2="12" />
                  <line x1="20" y1="12" x2="23" y2="12" />
                </svg>
              )}
            </button>
          </div>
          {showStartDrop && startSuggestions.length > 0 && (
            <ul className="geocoder-dropdown">
              {startSuggestions.map((item) => (
                <li 
                  key={item.place_id} 
                  className="geocoder-item"
                  onMouseDown={() => handleSelectStart(item)}
                >
                  {item.display_name}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="form-group">
          <label className="form-label">Zielpunkt</label>
          <div className="input-container">
            <span className="input-icon">🔴</span>
            <input 
              type="text" 
              className="form-input" 
              placeholder="Ziel eingeben..." 
              value={endQuery}
              onChange={(e) => handleEndChange(e.target.value)}
              onFocus={() => setShowEndDrop(true)}
              onBlur={() => setTimeout(() => setShowEndDrop(false), 200)}
            />
          </div>
          {showEndDrop && endSuggestions.length > 0 && (
            <ul className="geocoder-dropdown">
              {endSuggestions.map((item) => (
                <li 
                  key={item.place_id} 
                  className="geocoder-item"
                  onMouseDown={() => handleSelectEnd(item)}
                >
                  {item.display_name}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Preferences Section */}
        <div className="prefs-section">
          {/* Mehrtägige Tour Section */}
          <div className="filter-group" style={{ borderTop: 'none', paddingTop: 0, marginBottom: '16px' }}>
            <span className="filter-group-title font-bold">Routen-Modus</span>
            <label className="filter-checkbox-item" style={{ justifyContent: 'space-between', width: '100%', cursor: 'pointer' }}>
              <span>Mehrtägige Tour planen</span>
              <input 
                type="checkbox" 
                checked={stopsEnabled}
                onChange={(e) => setStopsEnabled(e.target.checked)}
                className="toggle-switch"
              />
            </label>
            
            {stopsEnabled && (
              <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: 'var(--text-secondary)' }}>
                  <span>Tagesetappen:</span>
                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{stopInterval} km</span>
                </div>
                <input 
                  type="range" 
                  min="50" 
                  max="500" 
                  step="10" 
                  value={stopInterval}
                  onChange={(e) => setStopInterval(parseInt(e.target.value))}
                  style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent-color)' }}
                />
              </div>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">Fahrradtyp</label>
            <div className="select-wrapper">
              <select 
                className="form-select"
                value={prefs.profile}
                onChange={(e) => setPrefs(prev => ({ ...prev, profile: e.target.value as BikeProfile }))}
              >
                <option value="trekking">Trekkingrad</option>
                <option value="gravel">Gravel-Bike</option>
                <option value="road">Rennrad</option>
                <option value="mtb">Mountainbike (MTB)</option>
              </select>
            </div>
          </div>

          <div className="filter-group">
            <span className="filter-group-title">Erlaubte Untergründe</span>
            <div className="filter-checkbox-list">
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedSurfaces.asphalt}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedSurfaces: { ...prev.allowedSurfaces, asphalt: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#0066cc' }} />
                <span>Asphalt</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedSurfaces.pavingStones}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedSurfaces: { ...prev.allowedSurfaces, pavingStones: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#999999' }} />
                <span>Pflaster</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedSurfaces.cobblestone}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedSurfaces: { ...prev.allowedSurfaces, cobblestone: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#666666' }} />
                <span>Kopfsteinpflaster</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedSurfaces.gravel}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedSurfaces: { ...prev.allowedSurfaces, gravel: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#ff9900' }} />
                <span>Schotter</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedSurfaces.unpaved}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedSurfaces: { ...prev.allowedSurfaces, unpaved: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#8b5a2b' }} />
                <span>Unbefestigt</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedSurfaces.unknown}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedSurfaces: { ...prev.allowedSurfaces, unknown: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#dddddd' }} />
                <span>Unbekannt</span>
              </label>
            </div>
          </div>

          <div className="filter-group">
            <span className="filter-group-title">Erlaubte Wegtypen</span>
            <div className="filter-checkbox-list">
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedWays.ownCycleway}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedWays: { ...prev.allowedWays, ownCycleway: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#2ecc71' }} />
                <span>Eigener Radweg</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedWays.cycleLane}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedWays: { ...prev.allowedWays, cycleLane: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#1abc9c' }} />
                <span>Radstreifen (Straße)</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedWays.street}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedWays: { ...prev.allowedWays, street: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#e74c3c' }} />
                <span>Straße (ohne Radweg)</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedWays.trackOrPath}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedWays: { ...prev.allowedWays, trackOrPath: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#d35400' }} />
                <span>Wald- & Feldweg</span>
              </label>
              <label className="filter-checkbox-item">
                <input 
                  type="checkbox" 
                  checked={prefs.allowedWays.other}
                  onChange={(e) => setPrefs(prev => ({
                    ...prev,
                    allowedWays: { ...prev.allowedWays, other: e.target.checked }
                  }))}
                />
                <span className="filter-color-indicator" style={{ backgroundColor: '#95a5a6' }} />
                <span>Sonstiges</span>
              </label>
            </div>
          </div>
        </div>

        {/* Calculate / Update Route Button */}
        {startCoords && endCoords && (
          <button 
            className={`btn ${isOutdated ? 'btn-primary' : 'btn-secondary'}`}
            onClick={onCalculateRoute}
            disabled={isLoading || !isOutdated}
            style={{ width: '100%', padding: '14px', fontSize: '15px', fontWeight: 600 }}
          >
            {isLoading ? 'Berechne Route...' : isOutdated ? (routeData ? 'Route aktualisieren' : 'Route berechnen') : 'Route ist aktuell'}
          </button>
        )}

        {/* Route Stats Dashboard */}
        {isLoading && (
          <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-secondary)' }}>
            Routenberechnung läuft...
          </div>
        )}

        {!isLoading && routeData && (
          <>
            <div className="stats-grid">
              <div className="stat-card">
                <span className="stat-val">{(routeData.stats.distance / 1000).toFixed(1)} km</span>
                <span className="stat-lbl">Distanz</span>
              </div>
              <div className="stat-card">
                <span className="stat-val">{formatDuration(routeData.stats.duration)}</span>
                <span className="stat-lbl">Fahrzeit</span>
              </div>
              <div className="stat-card" style={{ gridColumn: 'span 2' }}>
                <span className="stat-val">⛰️ +{routeData.stats.elevationGain}m / -{routeData.stats.elevationLoss}m</span>
                <span className="stat-lbl">Höhenmeter</span>
              </div>
            </div>

            {/* Overnight Stops List */}
            {stopsEnabled && logicalStops.length > 0 && (
              <div className="chart-container">
                <span className="chart-header">Etappen & Übernachtungen</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                  {logicalStops.map((stop, idx) => {
                    const prevDist = idx === 0 ? 0 : logicalStops[idx - 1].actualRouteDistance;
                    const segmentDist = stop.actualRouteDistance - prevDist;
                    return (
                      <div key={stop.city.id} className="legend-item" style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        padding: '10px 12px',
                        backgroundColor: 'var(--bg-secondary)',
                        borderRadius: 'var(--radius-md)',
                        borderLeft: '4px solid var(--warning-color)',
                        fontSize: '13px',
                        margin: 0
                      }}>
                        <div style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          backgroundColor: 'var(--warning-color)',
                          color: 'white',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontWeight: 700,
                          fontSize: '11px',
                          flexShrink: 0
                        }}>
                          {idx + 1}
                        </div>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{stop.city.name}</span>
                          <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                            Kategorie: {stop.city.type === 'city' ? 'Großstadt' : stop.city.type === 'town' ? 'Stadt' : 'Dorf'}
                          </span>
                        </div>
                        <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{(segmentDist / 1000).toFixed(0)} km</span>
                          <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                            Gesamt: {(stop.actualRouteDistance / 1000).toFixed(0)} km
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  <div className="legend-item" style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '10px 12px',
                    backgroundColor: 'var(--bg-secondary)',
                    borderRadius: 'var(--radius-md)',
                    borderLeft: '4px solid var(--danger-color)',
                    fontSize: '13px',
                    margin: 0
                  }}>
                    <div style={{
                      width: '24px',
                      height: '24px',
                      borderRadius: '50%',
                      backgroundColor: 'var(--danger-color)',
                      color: 'white',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                      fontSize: '12px',
                      flexShrink: 0
                    }}>
                      🏁
                    </div>
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Ziel</span>
                    </div>
                    <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {((routeData.stats.distance - (logicalStops[logicalStops.length - 1]?.actualRouteDistance || 0)) / 1000).toFixed(0)} km
                      </span>
                      <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                        Gesamt: {(routeData.stats.distance / 1000).toFixed(0)} km
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Surface Stats Chart */}
            <div className="chart-container">
              <span className="chart-header">Untergrund-Zusammensetzung</span>
              <div className="surface-bar-stacked">
                {routeData.surfaceStats.map((stat) => (
                  <div 
                    key={stat.type} 
                    className="surface-bar-segment"
                    style={{ 
                      width: `${stat.percentage}%`, 
                      backgroundColor: stat.color 
                    }}
                    title={`${stat.type}: ${stat.percentage.toFixed(0)}% (${(stat.distance / 1000).toFixed(1)} km)`}
                  />
                ))}
              </div>
              <div className="surface-legend">
                {routeData.surfaceStats.slice(0, 6).map((stat) => (
                  <div key={stat.type} className="legend-item" title={`${stat.type}: ${(stat.distance / 1000).toFixed(1)} km`}>
                    <span className="legend-dot" style={{ backgroundColor: stat.color }} />
                    <span>{stat.type} ({stat.percentage.toFixed(0)}%)</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Way Type Stats Chart */}
            <div className="chart-container">
              <span className="chart-header">Wegtyp-Zusammensetzung</span>
              <div className="surface-bar-stacked">
                {routeData.wayTypeStats && routeData.wayTypeStats.map((stat) => (
                  <div 
                    key={stat.type} 
                    className="surface-bar-segment"
                    style={{ 
                      width: `${stat.percentage}%`, 
                      backgroundColor: stat.color 
                    }}
                    title={`${stat.type}: ${stat.percentage.toFixed(0)}% (${(stat.distance / 1000).toFixed(1)} km)`}
                  />
                ))}
              </div>
              <div className="surface-legend">
                {routeData.wayTypeStats && routeData.wayTypeStats.map((stat) => (
                  <div key={stat.type} className="legend-item" title={`${stat.type}: ${(stat.distance / 1000).toFixed(1)} km`}>
                    <span className="legend-dot" style={{ backgroundColor: stat.color }} />
                    <span>{stat.type} ({stat.percentage.toFixed(0)}%)</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Elevation Profile Chart */}
            <div className="chart-container">
              <span className="chart-header">Höhenprofil (Interaktiv)</span>
              <div className="elevation-svg-container">
                <svg 
                  ref={svgRef}
                  viewBox="0 0 100 100" 
                  preserveAspectRatio="none"
                  onMouseMove={handleSvgMouseMove}
                  onMouseLeave={handleSvgMouseLeave}
                >
                  {/* Fill Area under curve */}
                  <path d={svgAreaPath} fill="var(--accent-light)" opacity="0.6" />
                  
                  {/* Line curve */}
                  <path d={svgPath} fill="none" stroke="var(--accent-color)" strokeWidth="2" />
                  
                  {/* Hover vertical indicator */}
                  {hoveredPoint && (
                    <>
                      <line 
                        x1={hoverX} 
                        y1="0" 
                        x2={hoverX} 
                        y2="100" 
                        className="elevation-hover-line" 
                      />
                      <circle 
                        cx={hoverX} 
                        cy={hoverY} 
                        r="4" 
                        className="elevation-hover-dot" 
                      />
                    </>
                  )}
                </svg>
                {hoveredPoint && (
                  <div style={{
                    position: 'absolute',
                    top: '8px',
                    left: '8px',
                    backgroundColor: 'rgba(255,255,255,0.9)',
                    padding: '4px 8px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '11px',
                    border: '1px solid var(--border-color)',
                    fontWeight: 600
                  }}>
                    Distanz: {(hoveredPoint.distance / 1000).toFixed(1)} km | Höhe: {hoveredPoint.elevation} m
                  </div>
                )}
              </div>
            </div>

            {/* GPX Export Button */}
            <button className="btn btn-primary" onClick={handleDownloadGPX}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Route GPX exportieren
            </button>
          </>
        )}

        {!isLoading && routeError && !isOutdated && (
          <div style={{ textAlign: 'center', padding: '16px', color: 'var(--danger-color)', fontWeight: 500 }}>
            {routeError}
          </div>
        )}

        {!routeData && (!startCoords || !endCoords) && (
          <div style={{ 
            flex: 1, 
            display: 'flex', 
            flexDirection: 'column', 
            alignItems: 'center', 
            justifyContent: 'center',
            color: 'var(--text-secondary)',
            textAlign: 'center',
            gap: 12
          }}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            <p style={{ fontSize: '13px', maxWidth: '240px' }}>
              Klicke auf die Karte oder gib Adressen ein, um Start- und Zielpunkt festzulegen.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
};
