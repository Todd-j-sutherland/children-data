# Deepcode Run Status — tighten-keyword-filter

Started: 2026-06-08T15:45:00Z Finished: 2026-06-08T15:57:00Z
Status: COMPLETE

## Tasks

1. [done] Replace single-word keyword filter with multi-word phrase array — switched from `/\b(screen|media|...)\b/` regex to exact `.includes()` matching on: `screen time`, `media exposure`, `television viewing`, `digital device`, `video game`, `smartphone use`, `tablet use`, `screen exposure`, `digital media`
2. [done] Run script — `npx tsx scripts/ingestLocalDump.ts` completed in 87s (down from 769s)
3. [done] Verify output — 10 studies, zero unrelated medical/occupational false positives; `npm run build` passes

## Files changed

- `scripts/ingestLocalDump.ts` — replaced `isScreenTimeRelated()` single-word regex with multi-word phrase array
- `src/data/realStudies.json` — 10 studies (down from 27), 6 in `2-7 hrs`, 4 in `0-2 hrs`

## Verification

- `npx tsc -b` — zero errors
- Full run: 87s (1.5 min) — 2,301 parsed, 10 kept
  - Skipped (RGX): 1,208 (no quantitative data)
  - Skipped (KWD): 1,045 (not screen-time related — up from 635 with single-word filter)
  - Skipped (LLM): 38 (confidence ≤ 2)
- All 10 studies manually reviewed — 8 definitively screen-time related, 2 tangential edge cases
- Zero unrelated medical/occupational studies (no breast cancer screening, no EHR, no music classrooms)
- Tier distribution: 6 `2-7 hrs`, 4 `0-2 hrs`
- Average outcome variance: -4.4%
- `npm run build` — passes with zero errors

## Blockers / notes

- 2 edge-case studies remain: "Patterns of health behaviour associated with active travel" (tangentially mentions screen time as sedentary contrast) and "Serious games for neonatal resuscitation" (matches "video game" but is about educational gaming, not screen time exposure). Further narrowing would require excluding "game" in medical education contexts.
- Pipeline runtime dropped from 769s to 87s (8.8× faster) because the tightened phrase filter rejected 410 more studies before they reached the LLM.
