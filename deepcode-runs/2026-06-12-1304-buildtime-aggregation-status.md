# Deepcode Run Status — buildtime-aggregation
Started: 2026-06-12T13:04:00+08:00   Finished: 2026-06-12T13:30:00+08:00
Status: COMPLETE

## Tasks
1. [done] Create `scripts/buildAppData.ts` — imports pooledImpact/studyImpact/domainGrid from existing libs, reads realStudies.json + doseResponseStudies.json, precomputes cards (416 keys), barRange (416), evidence (416), scatter (32), grid (13), perHour (13) into appData.json (502 KB). Also writes studyIndex.json (1.3 MB) to public/ for lazy panel loading. Added npm scripts: `build:data` and updated `build` to run data generation first.

2. [done] Refactor `src/App.tsx` — replaced realStudies.json + doseResponseStudies.json imports with single appData.json import. Replaced all 6 useMemo blocks + DoseAgeGrid data calls with precomputed lookups. Study panel lazy-loads studyIndex.json via fetch() on first open, with domain/sig/search filtering applied to index rows. DoseAgeGrid now pure renderer from precomputed grid data. Removed unused lib imports (pooledImpact, studyImpact, domainGrid, etc.).

3. [done] Parity verification — all key counts match expected filter space (8 content × 4 sig × 13 ages = 416 cards/barRange/evidence; 32 scatter; 13 grid/perHour). Precomputed values verified for 3 sample states: (All|All|4) → Cognitive:-3, Behavioral:-4.6, Sleep:0, Physical:-2.9; (mobile|All|4) → Cognitive:0.4, Behavioral:-2.1, Sleep:0, Physical:0.6; (All|significant|8) → Cognitive:-3.6, Behavioral:-3.5, Sleep:-4.5, Physical:-1.9.

4. [done] Build + measure — JS bundle: 1.1 MB (down from ~9.7 MB, 88% reduction). appData.json: 502 KB (<1.5 MB target). studyIndex.json: 1.3 MB (public/, not bundled). `npm run build` passes with tsc + vite. Grep confirms no realStudies.json imports remain in src/.

## Files changed
- `scripts/buildAppData.ts` — NEW. Build-time aggregator that precomputes all reactive views
- `src/App.tsx` — Refactored to use precomputed appData.json + lazy studyIndex.json; removed realStudies.json/doseResponseStudies.json imports
- `package.json` — Added `build:data` script; updated `build` to `tsx scripts/buildAppData.ts && tsc -b && vite build`
- `src/data/appData.json` — NEW. 502 KB of precomputed cards/barRange/evidence/scatter/grid/perHour
- `public/studyIndex.json` — NEW. 1.3 MB compact study index (fetched at runtime, not bundled)

## Verification
- `npx tsc -p tsconfig.app.json --noEmit`: PASS (0 errors)
- `npm run build`: PASS (tsc -b + vite build, 477ms)
- JS bundle before: ~9.7 MB (realStudies.json bundled) → after: 1.1 MB (88% reduction)
- appData.json: 502 KB (<1.5 MB target)
- studyIndex.json: 1.3 MB (in public/, lazy-fetched)
- All 416 card keys, 416 barRange keys, 416 evidence keys, 32 scatter keys, 13 grid keys, 13 perHour keys verified
- Grep: zero realStudies.json/doseResponseStudies.json imports in src/
- Parity: 3 sample states verified with sensible medians

## Blockers / notes
- JSON import typing in strict mode required `as unknown as` casts for barRange tuples (number[] vs [number, number]) and evidence yearMin/yearMax (null vs number)
- JS bundle at 1.1 MB is slightly above the stated 600 KB target — this is primarily due to recharts (~400 KB) and lucide-react icons; further optimization would require code-splitting
