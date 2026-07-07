import { fetchWithResilience } from './net';

export interface GeocodeResult {
  place_id: number;
  licence: string;
  osm_type: string;
  osm_id: number;
  boundingbox: string[];
  lat: string;
  lon: string;
  display_name: string;
  class: string;
  type: string;
  importance: number;
}

export const searchAddress = async (query: string): Promise<GeocodeResult[]> => {
  if (!query || query.trim().length < 3) return [];
  
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5`;
  
  try {
    const response = await fetchWithResilience(url, {
      headers: {
        'Accept-Language': 'de,en;q=0.9',
      }
    });
    if (!response.ok) {
      throw new Error(`Geocoding error: ${response.statusText}`);
    }
    return await response.json();
  } catch (error) {
    console.error('Error fetching geocoding search:', error);
    return [];
  }
};

export const reverseGeocode = async (lat: number, lon: number): Promise<string> => {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`;
  
  try {
    const response = await fetchWithResilience(url, {
      headers: {
        'Accept-Language': 'de,en;q=0.9',
      }
    });
    if (!response.ok) {
      throw new Error(`Reverse geocoding error: ${response.statusText}`);
    }
    const data = await response.json();
    return data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  } catch (error) {
    console.error('Error fetching reverse geocoding:', error);
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }
};
