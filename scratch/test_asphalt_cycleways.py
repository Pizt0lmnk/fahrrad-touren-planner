import urllib.request
import urllib.parse
import json

profile_path = "/Users/aaron.schroeder/.gemini/antigravity/brain/5499cf97-0288-40cc-9708-7050e3701385/scratch/trekking.brf"

with open(profile_path, 'r', encoding='utf-8') as f:
    base_content = f.read()

def test_profile_addition(avoid_cycleways, prefer_asphalt):
    global_switches = f"\nassign avoid_roadside_cycleways = {'true' if avoid_cycleways else 'false'}\nassign prefer_asphalt = {'true' if prefer_asphalt else 'false'}\nassign prefer_gravel = false\nassign prefer_rough = false\n"
    modified = base_content.replace('---context:global', '---context:global' + global_switches)
    
    logic = """
---context:way

# Detect roadside cycleways / lanes
assign is_roadside_cycleway =
  if or cycleway:both=lane|track|shared_lane|share_busway
     or cycleway:right=lane|track|shared_lane|share_busway
        cycleway:left=lane|track|shared_lane|share_busway
  then true
  else false

# Detect sidepaths next to roads (separate cycleways or designated paths)
assign is_sidepath_cycleway =
  if or highway=cycleway
        and highway=path|footway ( or bicycle=designated bicycle=yes )
  then true
  else false

# Apply roadside cycleway penalty if enabled
assign costfactor =
  if and avoid_roadside_cycleways ( or is_roadside_cycleway is_sidepath_cycleway )
  then multiply costfactor 2.2
  else costfactor

# Surface Preferences:
# 1. Prefer Asphalt (Rennrad / Comfort)
assign costfactor =
  if prefer_asphalt
  then (
    if isunpaved then multiply costfactor 2.5
    else if surface=paving_stones|sett|cobblestone then multiply costfactor 1.8
    else costfactor
  )
  else costfactor
"""
    modified += logic
    
    url = "https://brouter.de/brouter/profile"
    post_data = modified.encode('utf-8')
    req = urllib.request.Request(url, data=post_data, method='POST')
    req.add_header('Content-Type', 'text/plain; charset=utf-8')
    
    try:
        with urllib.request.urlopen(req) as response:
            body = response.read().decode('utf-8')
            res = json.loads(body)
            if 'error' in res:
                return False, res['error']
            else:
                pid = res['profileid']
                route_params = {
                    "lonlats": "9.421714,54.778841|9.043513,54.484252", # Flensburg to Husum
                    "profile": pid,
                    "format": "geojson"
                }
                route_url = f"https://brouter.de/brouter?{urllib.parse.urlencode(route_params)}"
                try:
                    with urllib.request.urlopen(route_url) as route_res:
                        route_body = route_res.read().decode('utf-8')
                        geojson = json.loads(route_body)
                        return True, geojson['features'][0]['properties']['track-length']
                except Exception as route_err:
                    return False, str(route_err)
    except Exception as e:
        return False, str(e)

print("Test 1: avoid_cycleways=True, prefer_asphalt=False")
ok1, res1 = test_profile_addition(True, False)
print(f"Result: {ok1}, track-length: {res1}")

print("Test 2: avoid_cycleways=True, prefer_asphalt=True")
ok2, res2 = test_profile_addition(True, True)
print(f"Result: {ok2}, track-length: {res2}")
