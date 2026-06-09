# Deepcode Task: Regenerate study data with new variance schema and wire the app to consume it

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-09-1155-variance-null-app-wiring

## Objective (one sentence)
Re-run the screen-time study ingestion so `src/data/realStudies.json` uses the
new `variance: number | null` shape, then update the app to keep genuine null
findings (variance 0) and drop only un-extractable studies (variance null).

## Context deepcode needs (it starts cold)
- This is a Vite + React 19 + TypeScript app. `src/App.tsx` is the whole UI;
  it imports `src/data/realStudies.json` typed as `Study[]` from
  `src/types/research.ts`.
- The ingestion generator `scripts/ingestLocalDump.ts` was ALREADY updated.
  It reads `study-dump.md`, calls DeepSeek, and now:
  - Has the LLM return a raw effect statistic: `effectType`
    (`percent | oddsRatio | cohensD | correlation | none`), `effectValue`
    (>= 0), `effectDirection` (`worse | better | none`).
  - Converts it deterministically via `effectToVariance()` to a signed
    percentage, returning `null` when `effectType === 'none'`.
  - Writes `Study.variance` as `number | null`: **null = no usable result**
    (should be dropped from charts), **0 = study measured the outcome and found
    ~no effect** (a genuine null finding, should be KEPT and plotted at y=0).
- The generated data and the app still use the OLD shape: `variance: number`,
  and the scatter currently drops `variance === 0`. Your job is to regenerate
  the data and flip the app to the new semantics — these must happen together.
- Run command for the generator (needs the user's key):
  `DEEPSEEK_API_KEY=sk-... npx tsx scripts/ingestLocalDump.ts`
  It rate-limits at ~500ms/study over ~1200 studies, so it takes a while; let
  it finish. It prints a KEEP/SKIP line per study and a summary at the end.
- Build/verify command: `npm run build` (runs `tsc -b` then `vite build`).

## Tasks (do in order)
1. Regenerate the data — run
   `DEEPSEEK_API_KEY=<the key the user gives you> npx tsx scripts/ingestLocalDump.ts`.
   Success check: `src/data/realStudies.json` is rewritten and at least some
   records have `"variance": null` and some have `"variance": 0`. Confirm with:
   `node -e "const d=require('./src/data/realStudies.json'); console.log('null:', d.filter(s=>s.variance===null).length, 'zero:', d.filter(s=>s.variance===0).length, 'total:', d.length)"`
   — all three counts should be > 0. Do NOT hand-edit the JSON.
2. In `src/types/research.ts`, change the `Study.variance` field type from
   `variance: number` to `variance: number | null`. Update its doc comment to
   note null = no usable result, 0 = genuine null finding. Success check:
   `npx tsc -p tsconfig.app.json --noEmit` surfaces the now-required null guards
   in App.tsx (expected — you fix them in task 3).
3. In `src/App.tsx`, make exactly these changes (do not touch anything else):
   a. The `scatterData` builder (around line 174) currently has
      `if (s.dailyHours > 10 || s.variance === 0) continue;`. Change the filter
      so it drops only un-extractable studies and KEEPS genuine nulls:
      `if (s.dailyHours > 10 || s.variance == null) continue;`
      (Note: `== null` to catch both null and undefined; `variance === 0` must
      no longer be excluded — those now plot at y=0.)
   b. The studies-panel row rendering (around lines 393-397) reads
      `study.variance < 0` (for color) and `study.variance.toFixed(1)` (for the
      label). `study.variance` can now be null. Null-guard both: when variance
      is null, render the value as `n/a` in a muted gray (e.g. `#94a3b8`) and do
      not call `.toFixed`. Keep the existing red/green logic for non-null values.
   c. Leave the `ScatterPoint` type and the scatter tooltip (around line 124)
      as-is — by the time data reaches a plotted point, variance is a real
      number (nulls were filtered in 3a), so no guard is needed there.
4. Run `npm run build`. Success check: it completes with no TypeScript errors
   (the chunk-size warning is pre-existing and fine).

## Guardrails (DO NOT cross)
- Do NOT change `calculateImpact`, the impact cards, or the bar chart in
  `src/App.tsx` — only the scatter filter (3a) and the studies-panel rendering
  (3b).
- Do NOT touch the daycare subsystem: `scripts/fetchDaycare.ts`,
  `scripts/fetchOpenAlex.ts`, or `src/data/realDaycare.json`.
- Do NOT rename or repurpose the `citationScore` field — leave it as-is.
- Do NOT edit `scripts/ingestLocalDump.ts` or `scripts/lib/pipeline.ts`; they
  are already correct. You only RUN the generator, you don't change it.
- Do NOT hand-edit `src/data/realStudies.json` — it must come from the generator.
- Do NOT run `git commit` or `git push` — leave all changes staged for review.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-09-1155-variance-null-app-wiring-status.md
with this exact structure:

  # Deepcode Run Status — variance-null-app-wiring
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
