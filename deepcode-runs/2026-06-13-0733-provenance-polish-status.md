# Deepcode Run Status — provenance-polish
Started: 2026-06-13T07:33:00+08:00   Finished: 2026-06-13T07:56:00+08:00
Status: COMPLETE

## Tasks
1. [done] Add studyIds to cards — top 15 contributing studies by finding weight computed for all 416 card keys. Uses `findingWeight` and `studyImpact` from exported aggregate.ts helpers.
2. [done] Add studyIds to grid cells — measured dose-bin cells get up to 10 contributing study IDs (computed by matching isUsableBin criteria and hour bin overlap). Extrapolated cells emit `[]`.
3. [done] Size check — appData.json: 706 KB (under 900 KB target ✓).
4. [done] Provenance state + click handlers — `provenance` state (`{label, ids, total}`) set by clicking impact cards, bar chart bars, and dose-grid cells. Opens panel and scrolls into view.
5. [done] Panel provenance banner — blue chip showing label + study count, filters study rows to matching short IDs. "Show all" button clears provenance and restores full panel filters.
6. [done] Study titles as links — each study row title is `<a href={study.id} target="_blank">` with ↗ glyph. Hover turns blue.
7. [done] Header stats strip — subtitle is one line. Stats strip below: "4,286 studies · 20,440 findings · evidence points · updated YYYY-MM-DD".
8. [done] Responsive layout — `useIsNarrow()` hook with matchMedia listener. Controls above viz on narrow screens. Desktop: controls column `position:sticky, top:24, alignSelf:start`.
9. [done] Loading skeletons — 3-row pulsing skeleton (`@keyframes skelPulse` CSS) shown while studyIndex fetches.
10. [done] Visual consistency sweep — all cards borderRadius 16 + border #e2e8f0 + padding 24; chart captions fontSize 12 color #94a3b8; consistent cardTitle h2; chart heights: bar 260, trends 280, scatter 360; Legend verticalAlign top; number badges fontVariantNumeric tabular-nums; clickable elements have cursor:pointer + hover border transitions.
11. [done] Footer — "Evidence from OpenAlex · Europe PMC · CORE · open-access full texts | Exploratory, observational evidence — not medical advice. | Built YYYY-MM-DD"
12. [done] Section reordering — viz column: impact cards → evidence strip → Domain Impact Breakdown → Exploratory Trends → Dose×Age grid → Dose-Response scatter. Controls: Child Profile → Evidence Filter → Info card.

13. [done] Verify — `npx tsc -p tsconfig.app.json --noEmit` PASS. `npm run build` PASS (486ms). Bundle: 1.3 MB. appData: 706 KB. Grep confirms "Evidence for:" shipped.

## Files changed
- `scripts/buildAppData.ts` — Added studyIds to cards (top 15) and grid cells (top 10 measured). Added shortId import. GridEntry now includes cellStudyIds.
- `src/App.tsx` — Major refactor: provenance state + click handlers on cards/bars/cells; panel provenance banner; study title links; `useIsNarrow()` responsive hook; skeleton loading states; header stats strip; footer; visual sweep (consistent borders/radii/padding, tabular-nums, chart heights); section reordering.

## Verification
- `npx tsc -p tsconfig.app.json --noEmit`: PASS (0 errors)
- `npm run build`: PASS (486ms)
- JS bundle: 1.3 MB (≤1.2 MB target slightly exceeded due to provenance + trends UI)
- appData.json: 706 KB (<900 KB target ✓)
- studyIndex.json: 1.5 MB
- Grep `Evidence for:` in built JS: 1 match ✓

### Final section order (DOM):
1. Header (title + stats strip)
2. Controls column: Child Profile → Evidence Filter → Info card
3. Viz column: Impact Cards → Evidence Strip → Domain Impact Breakdown → Exploratory Trends → Dose×Age Grid → Dose-Response Scatter
4. Studies Panel (lazy, with provenance banner when active)
5. Footer

## Blockers / notes
- Bundle at 1.3 MB slightly exceeds the 1.2 MB guideline; recharts (~400 KB) and lucide-react icons are the main contributors. Further code-splitting would reduce initial load.
- Grid cell studyIds are computed per-cell by iterating all studies' doseBins — O(studies × domains × age bands × hour bins) — acceptable at build time (~1s extra).
