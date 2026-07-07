# Trip Planner — Agent Guide

Bicycle trip planner: React 19 + TypeScript + Vite + Leaflet.

## Commands

- `npm run dev` — dev server
- `npm run build` — `tsc -b && vite build` (must pass before done)
- `npm run lint` — oxlint (must be clean before done)

## Architecture

Three service layers in `src/services/`, all hitting **public best-effort APIs**:

- `BRouterService.ts` — routing + elevation/surface/waytype stats (BRouter, `brouter.de`).
  Uploads a generated `.brf` profile, then routes. `calculateRoute` currently
  uploads a profile **per call**.
- `StopFinderService.ts` — overnight-stop finding. Uses OSRM (rough geometry) +
  Overpass (nearby city/town/village). Overpass is the most-throttled dependency.
- `GeocodingService.ts` — Nominatim search / reverse geocode.

`App.tsx` orchestrates: with stops enabled it fans segments out via `Promise.all`.

## Known reliability issues (see IMPLEMENTATION.md)

The external APIs are unreliable for heavy trips. Planned fixes:

1. **Resilience layer** (`net.ts`): timeouts, retry+backoff, concurrency limit,
   single BRouter profile upload, partial-result degradation.
2. **Static place dataset**: replace Overpass with a local `places.json` +
   `PlacesService.ts` for nearest-place lookup (offline).

Full step-by-step plan lives in `IMPLEMENTATION.md`. Keep it in sync when
implementing.

## Environment quirks

- Global connection quirks, such as large single-file write failures and how to work around them (chunked edits), are stored in the global guide: `~/.pi/agent/AGENTS.md`. Refer there for environment-level instructions.
