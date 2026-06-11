# Deepcode Task: Corpus expansion — re-admit discarded studies + mine meta-analyses

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-11-1818-corpus-expansion

## Objective (one sentence)
Grow the evidence base using data already on disk: (1) push the 1,545 studies the
original abstract-based ingest discarded through the full-text pipeline and keep
the ones that yield usable findings, and (2) extract the per-primary-study effect
tables (forest-plot rows) from the 15 full-text meta-analyses — both written to
NEW sidecar files for review, never touching the live `src/data/realStudies.json`.

## Context deepcode needs (it starts cold)
- `study-dump.md` holds 3,045 candidate studies (`## N. Title` blocks with
  `- **ID:** https://openalex.org/W…`, `- **Citations:** N`, and an abstract in a
  ``` fence). The live corpus `src/data/realStudies.json` kept only 1,500; the
  other 1,545 were dropped because their ABSTRACT lacked numbers or scored low
  LLM confidence — but many have quantitative FULL TEXT, and a full-text pipeline
  now exists.
- Full-text infra (all working):
  - `scripts/lib/openalexMeta.ts` — `resolveMetadata(ids)` batch-resolves
    `{doi,pmid,pmcid,oaPdfUrl}` from OpenAlex, 50 ids/request.
  - `scripts/lib/fulltext.ts` — `resolveFullText(meta)` tiered fetch
    (Europe PMC XML → CORE → PubMed → OA-PDF → abstract fallback).
  - `data/fulltext/<shortId>.md` cache with front-matter
    (`id`,`doi`,`source`,`downloadedFrom`); idempotent (skip existing files).
  - `scripts/lib/pipeline.ts` — `mapPool`, `withRetry`, `sleep`, `shortId`,
    `citationsToConfidence`, `createDeepseekClient`.
- Extraction: `scripts/extractFullText.ts` has the proven pieces —
  `SYSTEM_PROMPT` (~line 202, findings[] schema incl. doseBins),
  `extractFindings()` (~line 287), `pickPrimary()` (~line 351), validators, and
  `truncateFulltext`. **CAUTION: that script executes `main()` at module load** —
  you cannot import from it. Task 1 moves the shared pieces into a lib.
- `scripts/ingestLocalDump.ts` has `parseStudyDump(filePath)` (~line 126) that
  parses `study-dump.md` into `{id,title,citations,abstract}` — also not
  exported; it ALSO auto-runs main, so move/copy the function rather than import.
- `Study` shape: see `src/types/research.ts` (`Finding`, `DoseBin` included).
  `src/lib/effectSize.ts` exports `effectToImpact` (already used inside the
  extraction lib code being moved).
- Env: `DEEPSEEK_API_KEY` required for extraction; `CORE_API_KEY` already in
  `.env` (auto-loaded via `import 'dotenv/config'`); `CONCURRENCY` default 5.
- Verify with: `npx tsc -p tsconfig.app.json --noEmit` and `npm run build`
  (must stay green; this task adds scripts + sidecar JSON only).

## Tasks (do in order)
1. **Refactor shared extraction into `scripts/lib/extraction.ts`.** MOVE (not
   copy) from `scripts/extractFullText.ts`: the `SYSTEM_PROMPT`, `LLMFinding`/
   `LLMDoseBin` interfaces, all validators, `extractFindings`, `pickPrimary`,
   `truncateFulltext`, and the cache-file parser (`parseCache`). Export them.
   Update `scripts/extractFullText.ts` to import from the new lib so its
   behavior is byte-identical. Also export a `parseStudyDump(filePath)` from a
   new `scripts/lib/dumpParser.ts` (move the function from `ingestLocalDump.ts`
   and import it there). Success: temp-tsconfig type-check (see Task 6) passes
   and `extractFullText.ts` still compiles unchanged in behavior.

2. **`scripts/readmitDiscarded.ts` (new).**
   - Parse `study-dump.md`; drop every id already present in
     `src/data/realStudies.json` → ~1,545 candidates. Respect
     `READMIT_LIMIT` env (default `all`; numeric for samples) + `READMIT_OFFSET`.
   - Resolve metadata (`resolveMetadata`, also reuse the existing 50-id batch
     pattern to get `publication_year` — extend `PaperMeta`+select in
     `openalexMeta.ts` with `publicationYear`).
   - Fetch full text via `resolveFullText` into the SAME `data/fulltext/` cache
     (pass the dump abstract as the fallback text; skip ids already cached).
   - Extract findings with the shared lib (`extractFindings` on the cached
     full text, or the abstract when that's all there is).
   - KEEP a candidate only if it yields ≥1 finding with `variance !== null` OR a
     non-null primary. Build a full `Study` object: id/title from dump;
     `citationScore = citationsToConfidence(citations)`; top-line fields from
     `pickPrimary` (same mapping as extractFullText's enriched-study build);
     `meanAge` = primary ? midpoint of `ageMin/ageMax` (0 if both 0) : 0;
     `dailyHours = 0`; `publicationYear` from metadata (0 if unknown);
     `evaluationConfidence = 5`; `fullTextSource` from the cache; `findings` array.
   - Checkpoint to `data/readmit-checkpoint.json` (resumable, skip processed).
   - Output: **`src/data/readmitted.json`** (array of new Study objects) +
     console report: candidates, fetched-full-text count by source, kept vs
     dropped, findings total, CI count.
3. **Run Task 2 on a 150-candidate sample first** (`READMIT_LIMIT=150`),
   sanity-check the report (expect a meaningful keep-rate from full-text
   candidates; near-zero keeps from abstract-fallback ones is normal), then run
   the full set (`READMIT_LIMIT=all`). Both with `CONCURRENCY=8`.
4. **`scripts/extractMetaAnalyses.ts` (new).** For the live corpus studies with
   `studyDesign === 'review'` AND a non-abstract full-text cache (15 papers):
   - Dedicated DeepSeek prompt: "This is a systematic review / meta-analysis.
     Extract the table of PRIMARY-STUDY results (forest-plot rows): for each
     included primary study report `studyLabel` (first-author + year as printed),
     `domain` (Cognitive|Behavioral|Sleep|Physical), `effectType`
     (percent|oddsRatio|cohensD|correlation), `effectValue` (>=0),
     `effectDirection` (worse|better|none), `ciLow`/`ciHigh` (null if absent),
     `sampleSize` (0 if absent), `outcome` (short phrase). Only rows actually
     printed in the review — do NOT invent. Also report the review's own pooled
     summary effect as a row with studyLabel 'POOLED'."
   - Validate with the shared validators; compute `variance` per row via
     `effectToImpact`.
   - Output: **`src/data/metaFindings.json`** —
     `[{ reviewId, reviewTitle, rows: [...] }]` + console report: reviews
     processed, total rows, rows with CI, and an OVERLAP estimate (count rows
     whose `studyLabel` year appears in a live-corpus title/publicationYear — a
     rough double-count signal; just report it, do not dedupe).
   - Do NOT wire either sidecar into the app or `pooledImpact` — merging is a
     separate reviewed step.
5. **Type-check + build.** Temp tsconfig:
   `{ "compilerOptions": { "module":"nodenext","moduleResolution":"nodenext","allowImportingTsExtensions":true,"target":"es2022","strict":true,"skipLibCheck":true,"noEmit":true,"types":["node"],"lib":["es2023","dom"] }, "include":["scripts/**/*.ts","src/lib/**/*.ts","src/types/**/*.ts"] }`
   → `npx tsc --noEmit -p` it, then delete it. Then
   `npx tsc -p tsconfig.app.json --noEmit` and `npm run build` (both green; the
   app is untouched).

## Guardrails (DO NOT cross)
- NEVER modify, overwrite, or delete `src/data/realStudies.json`,
  `realDaycare.json`, `doseResponseStudies.json`, or anything in `src/App.tsx` /
  `src/lib/` (the `openalexMeta.ts` select extension is the ONLY lib edit; the
  new `scripts/lib/extraction.ts`/`dumpParser.ts` are moves of existing code).
- All new data goes ONLY to `src/data/readmitted.json`,
  `src/data/metaFindings.json`, `data/fulltext/` cache, and checkpoints.
- Extraction honesty: never invent findings/rows; abstract-fallback candidates
  that yield nothing are DROPPED, not padded. Keep the existing prompt's
  "do NOT fabricate" language in any new prompt.
- All effect→% conversion via `effectToImpact` — no new conversion math.
- Respect rate limits (`withRetry`, CONCURRENCY ≤ 8).
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-11-1818-corpus-expansion-status.md
with this exact structure:

  # Deepcode Run Status — corpus-expansion
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <type-check/build results>
  - Readmission: candidates processed, full-text by source, KEPT count,
    findings + CI totals.
  - Meta-mining: reviews processed, rows extracted, rows w/ CI, overlap estimate.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
