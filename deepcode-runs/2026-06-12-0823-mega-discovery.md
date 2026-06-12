# Deepcode Task: Mega-discovery — scale the corpus toward 10–15k studies

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-12-0823-mega-discovery

## Objective (one sentence)
Build the discovery layer that surfaces the full screen-media × child/adolescent
literature (target: 8–15k screened candidates) from three sources — broad
OpenAlex queries, an abstract-level re-screen of the 49,524 already-discovered
ids, and snowball round 2 — and upgrade the ingest stage with the audit-mandated
**value-verification keep rule**, writing keepers to the sidecar
`src/data/snowballed.json` (live `realStudies.json` untouched).

## Context deepcode needs (it starts cold)
- Live corpus: `src/data/realStudies.json` (2,663 studies; ids
  `https://openalex.org/W…`). `data/snowball-raw.json` holds 49,524 previously
  discovered ids; `data/snowball-checkpoint.json` records every id already
  ingested (kept or dropped) — both must be respected for dedupe.
- `scripts/snowball.ts` is the working 3-stage pipeline (discover → screen →
  ingest). Key paths at lines 47–50 (`OUTPUT_PATH`, `CANDIDATES_PATH`,
  `CHECKPOINT_PATH`). Its stage 3 is the proven ingest: resolveMetadata →
  resolveFullText (cache `data/fulltext/<shortId>.md`) → extractFindings →
  keep-rule → checkpoint → sidecar. Shared libs in `scripts/lib/`
  (`extraction.ts`, `fulltext.ts`, `openalexMeta.ts`, `pipeline.ts` —
  `mapPool`, `withRetry`, `sleep`, `shortId`, `reconstructAbstract`,
  `citationsToConfidence`).
- **Audit finding that drives this brief**: ~23–30% of findings extracted from
  ABSTRACT-sourced studies claimed effect values that do not appear in the
  abstract (LLM fabrication). The fix is mechanical: a finding from an
  abstract-sourced study is only kept if its `effectValue` appears verbatim in
  the cached text (also accept `toFixed(1)`/`toFixed(2)` renderings and
  Unicode-minus → hyphen normalization); unverifiable CI bounds are nulled;
  studies with nothing verifiable are dropped.
- OpenAlex (no key, `sleep(120)` + `withRetry`, verified counts): concept
  C2781253360 "screen time" = 8,748 works; relevant search pools are far larger.
  Cursor paging: `&cursor=*` then `meta.next_cursor` (per-page 200) — required
  for >10k result sets; do NOT use `page=` beyond 10k.
- Env: `DEEPSEEK_API_KEY` (in `.env`, auto-loads), `CONCURRENCY` (≤8),
  `MEGA_LIMIT` (ingest cap per run, default 2000), `MEGA_STAGE`
  (`discover`|`screen`|`ingest`|unset=all).
- Verify: temp-tsconfig type-check (Task 6) + `npx tsc -p tsconfig.app.json
  --noEmit` + `npm run build` (app untouched).

## Tasks (do in order)
1. **Generalize `scripts/snowball.ts` paths.** Allow env overrides:
   `CANDIDATES_PATH`, `CHECKPOINT_PATH` (keep current defaults). No other
   behavior change. Success: running it with no env behaves exactly as before.

2. **Upgrade the ingest keep-rule with value-verification** (in
   `scripts/snowball.ts` stage 3, where findings are filtered before the keep
   decision): after `extractFindings`, when the resolved full-text `source` is
   `'abstract'`, apply exactly:
   - normalize cached text Unicode minus (`−`) to `-`;
   - keep a quantitative finding (`effectType !== 'none' && variance !== null`)
     only if `String(effectValue)` OR `effectValue.toFixed(2)` OR
     `effectValue.toFixed(1)` appears in the cached text;
   - for surviving findings claiming a CI, if either bound fails the same test,
     set `ciLow = ciHigh = null`;
   - non-quantitative findings pass through; a candidate is kept only if ≥1
     verified finding with `variance !== null` remains.
   Full-text-sourced candidates keep the existing rule (no value gate — table
   formatting causes false negatives there). Success: a console line per run
   reporting `valueVerified / valuePurged` counts.

3. **`scripts/megaDiscover.ts` (new) — stage D1: broad discovery.** Gather ids
   from ALL of:
   a. Concept queries (cursor-paged, select `id` only):
      `concepts.id:C2781253360` (screen time) — all 8,748;
      and each of these concept ids crossed with a child/adolescent text filter
      via `default.search=children OR adolescents OR child OR adolescent`:
      internet addiction `C2778407487`, video game `C2780226545`, social media
      `C518677369`, sedentary behavior `C2781054738`, television `C2779338814`.
      (If a concept id 404s, log and skip it — do not guess substitutes.)
   b. Search queries (cursor-paged, filter `type:article|review,has_abstract:true`,
      select `id`), one per line:
      `"screen time" children`, `"screen time" adolescents`,
      `"media use" children outcomes`, `smartphone use adolescents mental health`,
      `"video games" children behavior`, `television viewing children health`,
      `social media adolescents depression anxiety`,
      `"problematic internet use" children adolescents`.
      Cap each query at 20,000 ids (100 cursor pages) — log if capped.
   c. The existing `data/snowball-raw.json` ids (re-screen pool).
   d. Snowball round 2: `referenced_works` (50-id batches) of the ~1,100 corpus
      studies added since the first snowball (those whose ids are NOT in
      `data/snowball-raw.json`'s original source set — simplest correct rule:
      all corpus ids not present as keys in `data/snowball-checkpoint.json`).
      Skip citers this round (refs are the higher-yield half).
   Union → dedupe → EXCLUDE corpus ids and checkpoint-processed ids → write
   `data/mega-raw.json` (`{generatedAt, bySource:{concept,search,prevRaw,snowball2}, ids}`).
   Resumable: skip if file exists. Expect 60–150k raw ids.

4. **Stage D2: abstract-level screen.** Batch-fetch metadata
   (50 ids/request, select `id,title,cited_by_count,publication_year,abstract_inverted_index`)
   for every id in `mega-raw.json`. KEEP iff `abstract_inverted_index` non-null
   AND the **title OR reconstructed abstract** matches BOTH regexes
   (case-insensitive):
   media `/screen|television|\btv\b|video ?gam|smartphone|mobile (phone|device)|tablet|internet|social media|digital media|electronic media|media use/i`
   child `/child|adolescen|toddler|infant|preschool|p(a)?ediatric|youth|teen|school-?age|kindergart|young people/i`
   Sort by `cited_by_count` desc, write `data/mega-candidates.json` (same shape
   as `snowball-candidates.json`, abstract included). Checkpoint metadata
   batches every 200 requests to `data/mega-screen-checkpoint.json` so an
   interrupted screen resumes. Report the funnel. This stage is long
   (~1,500–3,000 requests); log progress every 50 batches.

5. **Stage D3: ingest sample.** Run the generalized ingest with
   `CANDIDATES_PATH=data/mega-candidates.json CHECKPOINT_PATH=data/mega-checkpoint.json MEGA/SNOWBALL_LIMIT=300 CONCURRENCY=8`
   (whichever limit var the script uses). Record funnel, keep-rate, and the new
   valueVerified/valuePurged counts in the status file. DO NOT run the full
   ingest — the user runs subsequent tranches (the checkpoint makes every run
   incremental).

6. **Type-check + build.** Temp tsconfig
   `{ "compilerOptions": { "module":"nodenext","moduleResolution":"nodenext","allowImportingTsExtensions":true,"target":"es2022","strict":true,"skipLibCheck":true,"noEmit":true,"types":["node"],"lib":["es2023","dom"] }, "include":["scripts/**/*.ts","src/lib/**/*.ts","src/types/**/*.ts"] }`
   → `npx tsc --noEmit -p` → delete. Then `npx tsc -p tsconfig.app.json
   --noEmit` and `npm run build` (green).

## Guardrails (DO NOT cross)
- NEVER modify `src/data/realStudies.json` or anything in `src/` other than
  appending to the sidecar `src/data/snowballed.json`. Do NOT touch
  `src/lib/`, `src/App.tsx`, `src/types/research.ts`.
- Do NOT edit `scripts/lib/*` except NOTHING — libs are import-only. The only
  edited script is `scripts/snowball.ts` (Tasks 1–2); the only new file is
  `scripts/megaDiscover.ts`.
- Do NOT delete or rewrite `data/snowball-raw.json`,
  `data/snowball-candidates.json`, or `data/snowball-checkpoint.json` — they
  are dedupe inputs.
- Extraction honesty: the value-verification rule in Task 2 is the core of
  this brief — implement it exactly; no fabricated findings may pass.
- OpenAlex politeness: `sleep(120)` between requests, cursor paging, cap each
  search query at 20k ids; abort a query (log it) after 5 consecutive failures
  rather than hammering.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-12-0823-mega-discovery-status.md
with this exact structure:

  # Deepcode Run Status — mega-discovery
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <type-check/build results>
  - Discovery: ids by source (concept/search/prevRaw/snowball2), unique new.
  - Screen funnel: raw → has-abstract → regex-kept.
  - Ingest sample (300): kept, full-text split, findings, CI count,
    valueVerified vs valuePurged.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
