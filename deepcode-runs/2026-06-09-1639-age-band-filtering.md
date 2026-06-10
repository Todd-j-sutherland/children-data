# Deepcode Task: Age-band filtering — make the Age slider drive the domain medians (accurately)

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-09-1639-age-band-filtering

## Objective (one sentence)
The **Age** slider in Child Profile should narrow the domain effect cards + the
Domain Impact Breakdown bar chart to the real median effect among studies of
children that age (a true subgroup median — NOT a fabricated dose-response),
while the **screen-time** slider keeps driving ONLY the guideline risk readout.

## Context deepcode needs (it starts cold)
- Vite + React 19 + TypeScript app. `src/App.tsx` is the whole UI. Build:
  `npm run build`. Type-check: `npx tsc -p tsconfig.app.json --noEmit`.
- `src/lib/aggregate.ts`:
  - `pooledImpact(studies: Study[], domain: HealthDomain): PooledResult` at
    **line 119**. It currently pools ALL studies in the domain (domain-wide),
    mapping each via `studyImpact` (drop nulls), weighting via `studyWeight`
    (sample-size × design tier), and summarizing with `weightedQuantile` into
    `{ median, p25, p75, n, scope }` where `scope: 'ok' | 'insufficient'`.
  - `const MIN_STUDIES = 3;` at **line 37**; the insufficient guard is at
    **line 126** (`if (pool.length < MIN_STUDIES) return …'insufficient'`).
- `src/lib/effectSize.ts`: `studyImpact(study) -> number | null`.
- `src/types/research.ts`: `Study.meanAge: number` (0 = age not reported).
- `src/App.tsx`:
  - `impactData = useMemo(() => DOMAINS.map(d => pooledImpact(analysisStudies, d)), [analysisStudies])`
    starts at **line 185**; the `pooledImpact(analysisStudies, domain)` call is at **line 188**.
  - `analysisStudies` = `allStudies` filtered by the global content/significance
    Evidence Filter (NOT by age/screen time).
  - `evidenceBase = useMemo(...)` loops `for (const st of analysisStudies)` at
    **line 226**, counting usable studies (where `studyImpact(st) !== null`),
    the design mix, and year range. Its deps are `[analysisStudies]`.
  - `barRange` (bar-chart y-axis) derives from `impactData` — leave it as-is; it
    follows automatically.
  - `age` and `screenTime` are `useState` numbers; they currently feed ONLY
    `guidelineStatus(age, screenTime)` (the risk readout).
  - Child Profile hint `<p style={s.cardHint}>Sets the screen-time exposure below ↓</p>` at **line 317**.
  - Subtitle text at **line 291** ("…Use the Evidence Filter to narrow the studies in view.").
  - Bar-chart caption at **line 486** ("Pooled median effect per domain across the studies in view…").

## Tasks (do in order)
1. **Add an optional age band to `pooledImpact`** — `src/lib/aggregate.ts`
   line 119. New signature: `pooledImpact(studies: Study[], domain: HealthDomain, age?: number): PooledResult`.
   - When `age` is `undefined`: keep the current domain-wide behavior exactly.
   - When `age` is a number: after filtering to the domain and dropping null
     `studyImpact`, ALSO keep only studies with `s.meanAge > 0 && Math.abs(s.meanAge - age) <= 3`
     (i.e. exclude unknown-age `meanAge === 0` from age-specific pools).
   - Insufficient threshold: keep `MIN_STUDIES = 3` for the domain-wide path,
     but require at least **5** studies for the age-specific path before
     returning `'ok'` (define `const MIN_STUDIES_AGE = 5;` near line 37 and use
     it only when `age` is provided). Below threshold → return the existing
     `'insufficient'` shape.
   - Success check: `npx tsc -p tsconfig.app.json --noEmit` passes.

2. **Pass the age slider into the cards** — `src/App.tsx` line 188: change to
   `pooledImpact(analysisStudies, domain, age)`. Add `age` to the `impactData`
   useMemo dependency array (line ~185 region; it becomes `[analysisStudies, age]`).
   - Do NOT pass `screenTime` anywhere near the medians. `screenTime` must keep
     feeding ONLY `guidelineStatus`. Verify by grep: `screenTime` appears only
     in the `guidelineStatus(age, screenTime)` call and the slider's value/onChange.

3. **Keep the evidence strip consistent with the age-banded cards** — in the
   `evidenceBase` useMemo (line 226), apply the SAME age filter as task 1 inside
   the loop: skip a study unless `st.meanAge > 0 && Math.abs(st.meanAge - age) <= 3`
   (in addition to the existing `studyImpact(st) === null` skip). Add `age` to
   that useMemo's deps (`[analysisStudies, age]`). This makes the "813 studies
   with a usable effect" line and the "N studies in view" count reflect the
   age-banded set — expect that number to drop a lot when an age is selected;
   that is correct.

4. **Update the copy** to match the new behavior:
   - Child Profile hint (line 317): change to
     `Age narrows to studies of that age; screen time sets the exposure level ↓`.
   - Subtitle (line 291): change "Use the Evidence Filter to narrow the studies
     in view." to "Pooled by health domain and weighted by study quality; the
     Age slider narrows to studies of that age."
   - Bar caption (line 486): change "across the studies in view" to
     "among studies of the selected age, in view".

5. **Build + type-check.** Run `npx tsc -p tsconfig.app.json --noEmit` then
   `npm run build`. Both must succeed with no errors (a pre-existing
   chunk-size warning from vite is fine). Spot-check the logic with this node
   one-liner and confirm the age-banded median differs from the domain-wide one
   and that thin ages report few studies:
   `node -e "const d=require('./src/data/realStudies.json'); const band=(age)=>d.filter(s=>s.domain==='Physical'&&s.variance!=null&&s.meanAge>0&&Math.abs(s.meanAge-age)<=3); console.log('Physical age2 n=',band(2).length,'age10 n=',band(10).length,'age0(all-domainwide) n=',d.filter(s=>s.domain==='Physical'&&s.variance!=null).length)"`

## Guardrails (DO NOT cross)
- Do NOT make `screenTime` affect the domain medians, cards, or bar chart. The
  corpus has no dose-response (effect vs screen-time r≈0); screen time drives
  ONLY `guidelineStatus`.
- Do NOT fabricate, scale, or extrapolate any value. The age-band medians must
  be the real `weightedQuantile` of the matching studies — accept that they are
  noisy / non-monotonic across ages (age↔effect r≈0) and that thin ages render
  `'insufficient'` (the card shows "—"). That honesty is intended; do not smooth,
  widen the band beyond ±3, or backfill.
- Do NOT change `studyImpact`/`effectToImpact` (the effect-size conversion), the
  Evidence Filter (content/significance) logic, the scatter chart
  (`DoseResponseChart`), or anything in `scripts/`.
- Do NOT alter `studyWeight`, `weightedQuantile`, or `summarize` — only add the
  age filter + threshold to `pooledImpact`.
- Do NOT run `git commit` or `git push` — leave changes staged for review.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-09-1639-age-band-filtering-status.md
with this exact structure:

  # Deepcode Run Status — age-band-filtering
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <the command you ran / value you checked to confirm each task>

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
