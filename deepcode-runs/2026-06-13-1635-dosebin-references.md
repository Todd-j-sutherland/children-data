# Deepcode Task: Capture dose-bin REFERENCE categories (fix the cross-cell artifact)

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-13-1635-dosebin-references

## Objective (one sentence)
Re-extract, for each full-text study that reports a screen-time dose-category
table, the REFERENCE category each effect was measured against (refLowH/refHighH)
— so dose-bin effects can be anchored to a common baseline and the age×hours
chart stops showing a false "recovery" at 4h+. Output to a sidecar; do NOT touch
the main findings.

## Why (it starts cold — this is the bug being fixed)
Dose-bins currently store `{lowH, highH, effectType, effectValue, …}` but NOT
what the effect was compared against. A bin is "this category vs that paper's
reference group," and the reference differs across studies (one paper's
"4h+ vs 2h", another's "2–4h vs <1h"). Pooling them on a shared 0h axis is
invalid: a within-study test (110 monotonic vs 17 recovery out of 658 pairs)
proved the dose-response is monotonic WITHIN studies, so the cross-cell
"recovery" is a composition artifact of mismatched reference baselines. Capturing
the reference lets us keep only common-baseline bins and compare honestly.

## Context deepcode needs
- Live corpus `src/data/realStudies.json` (4,286 studies). **653 full-text
  studies** (`fullTextSource !== 'abstract'`) carry usable dose-bins
  (`lowH !== highH`, not `lowH<=0 && highH>=90`) — these are the re-extraction
  targets. Full text is cached at `data/fulltext/<shortId>.md` (front-matter then
  body). `shortId` from `scripts/lib/pipeline.ts`.
- Shared extraction lib `scripts/lib/extraction.ts`: `LLMDoseBin` interface
  (L26), the DOSE BINS prompt block (L251), `createDeepseekClient`,
  `validateEffectType`, `validateEffectDir`, `numOrNull` (or equivalent). Reuse
  these. `mapPool`, `withRetry`, `sleep` from pipeline.
- `src/lib/effectSize.ts` `effectToImpact` for the verification/anchoring math.
- Env: `DEEPSEEK_API_KEY` (in .env), `CONCURRENCY` (≤8), `DOSEREF_LIMIT`
  (default all 653). Verify: temp-tsconfig type-check (pattern as in prior
  briefs) + `npx tsc -p tsconfig.app.json --noEmit` + `npm run build`.

## Tasks (do in order)
1. **Schema (backward compatible).** In `src/types/research.ts` `DoseBin` (L14),
   add optional `refLowH?: number; refHighH?: number;` (the reference category's
   hour bounds; e.g. reference "<1h" → refLowH 0, refHighH 1). Add the same to
   `LLMDoseBin` in `scripts/lib/extraction.ts` (as `number | null`).
2. **`scripts/extractDoseBinRefs.ts` (new).** For each target study (full-text,
   has usable dose-bins), send its cached full text to DeepSeek with a FOCUSED
   prompt: "This paper reports an outcome across discrete screen-time categories.
   Return JSON `{ bins: [ { lowH, highH, refLowH, refHighH, effectType,
   effectValue, effectDirection, ciLow, ciHigh, sampleSize, outcome } ] }` — one
   row per NON-reference category. `refLowH/refHighH` = the hour bounds of the
   reference/comparison group the effect is measured against (the baseline,
   usually the lowest category; use 0/1 for '<1h', 0/2 for '<2h', etc.). Report
   ONLY categories actually tabulated; do NOT invent. If the paper gives no
   category table, return `{ bins: [] }`." Temperature 0, `response_format
   json_object`. Concurrency via `mapPool`, `withRetry` on the call.
   - **Value-verify** (mandatory, same gate as the corpus): keep a returned bin
     only if `String(effectValue)` / `.toFixed(2)` / `.toFixed(1)` appears in the
     cached full text (normalize Unicode minus). Drop unverifiable bins.
   - Validate enums; coerce numbers; `refLowH/refHighH` null if not stated.
   - Checkpoint to `data/doseref-checkpoint.json` (resumable).
   - Output sidecar **`data/doseBinRefs.json`**:
     `{ [studyId]: DoseBinWithRef[] }`. Do NOT write into realStudies.json.
   - Report: studies processed, bins extracted, bins value-verified vs purged,
     and **how many have a non-null reference** (the key payoff metric).
3. **Sample-first.** `DOSEREF_LIMIT=40 CONCURRENCY=8` run; put the report in the
   status file (especially the reference-capture rate). Then full
   (`DOSEREF_LIMIT=all`).
4. **Analysis (no merge).** Add to the status file a quick computed check:
   among bins whose reference is the lowest category (refHighH ≤ 2), recompute
   the Behavioral and Physical age×hours medians (2–4h vs 4h+ cells) and report
   whether the "recovery" disappears once anchored to a common low baseline.
   (Use `effectToImpact` for conversion.) This validates the fix before any
   merge — do the merge in a SEPARATE reviewed step, not here.

## Guardrails (DO NOT cross)
- Do NOT modify `src/data/realStudies.json`, the main `extractFullText.ts`
  findings logic, `aggregate.ts`, `doseGrid.ts`, or `App.tsx`. Only: add
  optional fields to `research.ts`/`extraction.ts` types, and the new script.
- Sidecar only (`data/doseBinRefs.json` + checkpoint). The reviewed merge of
  references onto live dose-bins is a separate later step.
- Value-verification is mandatory — no bin without its effect value present in
  the source text. No invented references.
- Reuse shared lib functions; no new deps; `effectToImpact` for all conversion.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-13-1635-dosebin-references-status.md
with this exact structure:

  # Deepcode Run Status — dosebin-references
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build results.
  - Studies processed, bins extracted, value-verified vs purged, % with a
    non-null reference category.
  - The anchored-baseline recovery check (Behavioral/Physical 2–4h vs 4h+
    before vs after anchoring to refHighH ≤ 2).

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
