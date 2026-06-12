# Deepcode Task: Provenance + professional UI polish (run AFTER meta-regression brief)

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-13-0733-provenance-polish

## Objective (one sentence)
Make every headline number clickable to the actual studies behind it, make each
study row link to its source, and raise the whole UI to professional quality
(clean layout, responsive, loading states, consistent visual system) — centered
on the age × hours × devices story.

## PREREQUISITE
Run AFTER `2026-06-13-0731-meta-regression` is complete (its `trends` card must
exist so this brief can place it in the final layout). If it is not present,
STOP and report.

## Context deepcode needs (it starts cold)
- App: `src/App.tsx` (single file, inline styles in const `s` at bottom). Build
  pipeline: `scripts/buildAppData.ts` precomputes `src/data/appData.json`
  (bundled lookups keyed `${content}|${sig}|${age}`) and `public/studyIndex.json`
  (lazy-fetched on panel open; row shape:
  `{id (OpenAlex URL), title, domain, meanAge, dailyHours, citationScore,
  publicationYear, studyDesign, contentType, significance, impact}` — 4,286 rows).
- Panel state: `panelOpen` (L306), lazy fetch effect (L317–325), toggle button
  (L372), panel render (L638), rows capped `.slice(0, 200)` (L683). Main layout
  `s.grid` = `'1fr 2fr'` columns (L385 usage).
- The study `id` is a resolvable URL (https://openalex.org/W…) — that IS the
  provenance link target (opens the paper's OpenAlex page with DOI).
- Verify: `npx tsc -p tsconfig.app.json --noEmit` + `npm run build`; appData must
  stay < 900 KB, bundle ≤ ~1.2 MB.

## Tasks (do in order)

### A. Provenance data (scripts/buildAppData.ts)
1. For every `cards[key]` domain entry, add `studyIds: string[]` — the short ids
   (`W…`) of the TOP 15 contributing studies by weight (use the same
   study/finding weights as pooling; reuse exported helpers from
   `src/lib/aggregate.ts`) plus keep `pooled.studyCount` as the true total.
2. For every dose-grid cell with `source !== 'insufficient'`, add
   `studyIds: string[]` (cap 10) of contributing studies (doseBin studies for
   measured cells; per-hour studies' OpenAlex ids are NOT in studyIndex — for
   extrapolated cells emit `[]`).
3. Size check: print appData.json size; if > 900 KB, reduce caps (15→10, 10→6)
   and reprint.

### B. Provenance UX (src/App.tsx)
4. New state `provenance: { label: string; ids: string[] } | null`. Clicking an
   impact card, a bar in the Domain Impact chart, or a dose-grid cell with data
   sets it (label e.g. `Behavioral · age 4 · Mobile filter` /
   `Sleep · 2–5y × 1–2h`) AND opens the panel (`setPanelOpen(true)`), scrolling
   it into view (`ref.scrollIntoView({behavior:'smooth'})`).
5. When `provenance` is set, the panel shows a banner chip:
   `Evidence for: {label} — {ids.length} of {total} studies shown · [Show all]`
   and filters rows to `ids` (matched by short id). `[Show all]` clears
   provenance. Cursor `pointer` + subtle hover (e.g. border color shift) on
   every clickable card/cell so affordance is obvious.
6. Every study row: title becomes an `<a href={study.id} target="_blank"
   rel="noopener noreferrer">` with the title text and a small ↗ glyph;
   row meta keeps year/design/content chips; effect badge unchanged.

### C. Professional polish (src/App.tsx — literal spec, no redesign drift)
7. Header: keep title; subtitle becomes one line; add a stats strip under it:
   `4,286 studies · 23,789 findings · 1,688 with confidence intervals ·
   updated {meta.generatedAt date}` (read from appData.meta; format YYYY-MM-DD).
8. Layout/responsive: extract the page into sections with consistent 24px gaps.
   Add a `useIsNarrow()` hook (`window.matchMedia('(max-width: 920px)')` +
   listener); when narrow, `s.grid` becomes single column and the controls
   column renders ABOVE the viz column. Desktop: controls column gets
   `position:'sticky', top:24, alignSelf:'start'`.
9. Loading/empty states: panel fetch shows a 3-row skeleton (gray pulsing bars,
   CSS keyframes injected via a single `<style>` tag — the only `<style>` tag
   allowed); scatter/trends sections render nothing-to-show text if their data
   key is missing rather than crashing.
10. Visual consistency sweep (do EXACTLY these, nothing else): all cards
    borderRadius 16 + border '#e2e8f0' + padding 24 (audit existing `s` entries
    and align); all chart captions fontSize 12 color '#94a3b8'; all section
    `h2` cardTitle style; chart heights: bar 260, trends 280, scatter 360;
    Legend always `verticalAlign="top"`; number badges tabular-nums
    (`fontVariantNumeric:'tabular-nums'`).
11. Footer: small centered block — `Evidence from OpenAlex · Europe PMC · CORE ·
    open-access full texts | Exploratory, observational evidence — not medical
    advice. | Built {date}`.
12. Section order (top→bottom in viz column): impact cards → evidence strip →
    Domain Impact Breakdown → Exploratory Trends (meta-regression) → Dose × Age
    grid → Dose-Response scatter. Controls column: Child Profile (with risk
    readout + per-hour panel) → Evidence Filter → info card.

### D. Verify
13. `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` green; report
    appData/bundle sizes. `npm run dev` then fetch
    `http://localhost:5173/` (curl 200) — and grep the built JS for
    `Evidence for:` to confirm the provenance UI shipped. List every section in
    the final DOM order in the status file.

## Guardrails (DO NOT cross)
- NUMBERS MUST NOT CHANGE: no edits to `src/lib/*` logic (only buildAppData
  additions), no changes to pooling/grid/trends math, no data file changes.
- Single-file UI stays in `src/App.tsx` (no component-library/deps, no Tailwind,
  no new npm packages). One injected `<style>` tag max (skeleton keyframes).
- Keep ALL existing functionality: filters, sliders, risk readout, per-hour
  panel, panel search/pills, lazy fetch.
- Provenance ids are a UI convenience — the `studyCount` totals shown must stay
  the true pooled counts, never the capped list length.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-13-0733-provenance-polish-status.md
with this exact structure:

  # Deepcode Run Status — provenance-polish
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build results; appData + bundle sizes; curl 200 check; grep check.
  - Final section order as rendered.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
