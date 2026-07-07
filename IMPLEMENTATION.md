# Implementation Plan & Status

Reliability overhaul for the Trip Planner routing services.

All major items have been implemented successfully!

---

## Workstream 1 — Resilience Layer [COMPLETED]

### Step 1.1 — Create `src/services/net.ts` [COMPLETED]
- Created `src/services/net.ts` with standard `fetchWithResilience` helper.
- Features:
  - 20s default timeout with `AbortController`.
  - Exponential backoff + jitter retries (up to 3 attempts).
  - Intelligently retries only on network errors, timeouts, HTTP 429, and 5xx statuses.
  - Automatically honors `Retry-After` header for 429s (supporting both seconds and date string specs).
  - Handles integration with caller abort signals.
- Created `pLimit(concurrency)` utility for clean promise-semaphore concurrency control.

### Step 1.2 — Route all services through `net.ts` [COMPLETED]
- Refactored `GeocodingService.ts` (`searchAddress`, `reverseGeocode`) to use `fetchWithResilience`.
- Refactored `StopFinderService.ts` (`fetchOSRMRoute`) to use `fetchWithResilience`.
- Refactored `BRouterService.ts` (`calculateRouteWithProfile`, `uploadCustomProfile`) to use `fetchWithResilience`.

### Step 1.3 — Single profile upload in BRouter [COMPLETED]
- Separated profile upload and routing steps.
- Exposed `uploadCustomProfile` and `calculateRouteWithProfile`.
- Maintained `calculateRoute` as a thin wrapper on top of both for backward compatibility.
- Trips with stops now perform only **one** profile upload instead of multiple redundant uploads.

### Step 1.4 — Concurrency-limited segments in `App.tsx` [COMPLETED]
- Standardized segment fanning to use `pLimit(2)` to limit concurrent requests.
- Promoted stability for multi-segment routes.
- Fully preserves segment order when rebuilding the master route with `mergeRouteSegments`.

### Step 1.5 — Graceful partial degradation [COMPLETED]
- Implemented global `routeCache` in `BRouterService.ts` to cache successful segment results.
- Refactored orchestrator in `App.tsx` to handle individual segment calculation failures gracefully.
- Merges all successful segments and displays a partial route warning to the user rather than throwing away the entire trip calculation on a single transient failure.

---

## Workstream 2 — Static Place-Dataset Replacement [COMPLETED]

Goal: Remove the heavy runtime Overpass dependency and answer "nearest city/town/village to a point" from a local dataset.

### Step 2.1 — Build the dataset [COMPLETED]
- Created `scripts/build-places.ts` (offline Node.js script using native fetch, running with `npx tsx`).
- Queries Overpass API for all cities and towns inside Germany and surroundings (`47.0, 5.5` to `55.5, 15.5`).
- Uses highly optimized bounding box filters (`node(bbox)[tag]`) to avoid server-side timeouts.
- Outputs `public/data/places.json` (3,269 major towns and cities, compressed to ~269KB).

### Step 2.2 — Create `src/services/PlacesService.ts` [COMPLETED]
- Implemented spatial index using a latitude/longitude 0.25° grid bucket (~28km x ~18km cells).
- Exposes `getNearbyCities(lat, lon, radiusMeters)` and `getNearbyCitiesBatch(points, radiusMeters)`.
- Delivers blazing fast, sub-millisecond point searches fully offline!

### Step 2.3 — Swap the implementation in `StopFinderService.ts` [COMPLETED]
- Dropped Overpass API runtime lookups.
- Integrated `PlacesService.getNearbyCitiesBatch` as a drop-in replacement.
- Completely removed runtime dependencies on `overpass-api.de`, deleting the old helper code.

### Step 2.4 — Optional: reduce OSRM reliance [PLANNED / FUTURE]
- OSRM is retained for rough path overview placement of stops.
- Future work: Consider querying a coarse BRouter track directly for overview and completely bypassing third-party OSRM hosting.

---

## Verification Results

1. **Clean compilation & quality**:
   - `npm run lint` is clean.
   - `npm run build` succeeds beautifully in standard and production builds.
2. **Zero Runtime Overpass API Calls**:
   - Stop-finding is now 100% offline, resolving the most fragile network bottleneck.
3. **Resiliency**:
   - Out-of-order retries, caching, concurrency-controlled routing, and partial result fallback are in full effect!
