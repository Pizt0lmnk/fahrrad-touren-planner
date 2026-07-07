import fs from 'fs';
import path from 'path';

const OVERPASS_ENDPOINTS = [
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass-api.de/api/interpreter'
];

async function build() {
  console.log('Querying Overpass for cities and towns inside Germany and surroundings...');
  const query = `
    [out:json][timeout:120];
    (
      node(47.0,5.5,55.5,15.5)["place"="city"];
      node(47.0,5.5,55.5,15.5)["place"="town"];
    );
    out body;
  `;
  
  let success = false;
  let data: any = null;

  for (const url of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Trying Overpass endpoint: ${url}...`);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'BicycleTripPlannerBuilder/1.0',
          'Accept': 'application/json'
        },
        body: `data=${encodeURIComponent(query)}`
      });
      
      if (!response.ok) {
        console.warn(`Endpoint ${url} returned HTTP ${response.status}`);
        continue;
      }
      
      const text = await response.text();
      data = JSON.parse(text);
      if (data.remark && data.remark.includes('timeout')) {
        console.warn(`Endpoint ${url} timed out: ${data.remark}`);
        continue;
      }

      success = true;
      console.log(`Successfully fetched from ${url}`);
      break;
    } catch (err: any) {
      console.warn(`Failed to fetch from ${url}:`, err.message || err);
    }
  }

  if (!success || !data) {
    console.error('All Overpass API endpoints failed or timed out.');
    process.exit(1);
  }
  
  const elements = data.elements || [];
  console.log(`Received ${elements.length} raw elements.`);
  
  const places = elements.map((el: any) => {
    let type: 'city' | 'town' | 'village' | 'other' = 'other';
    if (el.tags?.place === 'city') type = 'city';
    else if (el.tags?.place === 'town') type = 'town';
    
    return {
      id: el.id,
      name: el.tags?.name || el.tags?.name_de || 'Unbenannter Ort',
      lat: el.lat,
      lon: el.lon,
      type
    };
  }).filter((p: any) => p.type !== 'other' && p.name !== 'Unbenannter Ort');
  
  console.log(`Filtered to ${places.length} places.`);
  
  const outDir = path.resolve('public/data');
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  
  fs.writeFileSync(
    path.join(outDir, 'places.json'),
    JSON.stringify(places)
  );
  console.log('Successfully wrote public/data/places.json!');
}

build();
