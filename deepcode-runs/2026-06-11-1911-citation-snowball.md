# Deepcode Task: Citation snowballing — discover, screen, and ingest new studies

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-11-1911-citation-snowball

## Objective (one sentence)
Discover thousands of new candidate papers by following the references and
citers of the 1,819-study corpus via OpenAlex, screen them for screen-time ×
children relevance, ingest the top `SNOWBALL_LIMIT` through the existing
full-text + extraction pipeline, and write keepers to a NEW sidecar
`src/data/snowballed.json` — the live `src/data/realStudies.json` stays untouched.

## Context deepcode needs (it starts cold)
- Corpus: `src/data/realStudies.json` — 1,819 `Study` objects, `id` =
  `https://openalex.org/W…`.
- **Model the whole stage-3 flow on `scripts/readmitDiscarded.ts`** — it is the
  proven template: metadata → full-text fetch → extraction → keep-filter →
  checkpoint → sidecar + report. Reuse its patterns exactly (checkpoint shape,
  keep rule at ~line 209: keep iff ≥1 finding with `variance !== null` OR a
  non-null primary; Study build via `pickPrimary`; `citationsToConfidence`).
- Shared libs (import, do not duplicate):
  - `scripts/lib/extraction.ts` — `extractFindings`, `pickPrimary`, validators.
  - `scripts/lib/fulltext.ts` — `resolveFullText(meta)`; cache files
    `data/fulltext/<shortId>.md` (skip ids already cached).
  - `scripts/lib/openalexMeta.ts` — `resolveMetadata(ids)` (doi/pmid/pmcid/
    oaPdfUrl/publicationYear, 50 ids/batch).
  - `scripts/lib/pipeline.ts` — `mapPool`, `withRetry`, `sleep`, `shortId`,
    `citationsToConfidence`, `createDeepseekClient`.
- OpenAlex endpoints (both verified working, no key; ~10 req/s max — use
  `sleep(120)` between requests and `withRetry`):
  - References (batch, 50 ids/request):
    `https://api.openalex.org/works?filter=openalex_id:W1|W2|…&select=id,referenced_works&per-page=50`
  - Citers (one request per corpus study, take first page only):
    `https://api.openalex.org/works?filter=cites:W…&select=id,title,cited_by_count,publication_year&per-page=200&sort=cited_by_count:desc`
  - Candidate metadata screen (batch, 50 ids/request):
    `https://api.openalex.org/works?filter=openalex_id:W1|…&select=id,title,cited_by_count,publication_year,abstract_inverted_index&per-page=50`
    (`reconstructAbstract` for the abstract text is exported from `scripts/lib/pipeline.ts`.)
- Env: `DEEPSEEK_API_KEY` (stage 3 only), `CONCURRENCY` (default 5, max 8),
  `SNOWBALL_LIMIT` (default 1000), `SNOWBALL_STAGE` (optional: `discover` |
  `screen` | `ingest` | unset = all stages in sequence).
- Verify: `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` stay green
  (app untouched). Scripts type-check via the temp-tsconfig pattern in Task 5.

## Tasks (do in order)
1. **`scripts/snowball.ts` — stage 1: discover.**
   - Load corpus ids. Batch-fetch `referenced_works` for all 1,819 (≈37
     requests). Then fetch citers one request per corpus study (first page,
     per-page 200, sorted by citations desc; ≈1,819 requests — log progress
     every 100).
   - Union all discovered ids; EXCLUDE ids already in the corpus and ids with an
     existing `data/fulltext/<shortId>.md` cache entry that was already ingested
     (i.e. exclude corpus ids; cached-but-not-in-corpus ids stay candidates).
   - Save raw id list + per-source counts to `data/snowball-raw.json`
     (`{ generatedAt, fromRefs, fromCiters, uniqueNew, ids: [...] }`). Stage is
     resumable: if `data/snowball-raw.json` exists, skip stage 1.
2. **Stage 2: screen + rank.**
   - Batch-fetch metadata for every id in `snowball-raw.json` (50/request,
     `sleep(120)` between batches; log every 50 batches).
   - KEEP a candidate iff BOTH regexes match the title (case-insensitive):
     media: `/screen|television|\btv\b|video ?gam|smartphone|mobile (phone|device)|tablet|internet|social media|digital media|electronic media/i`
     child: `/child|adolescen|toddler|infant|preschool|p(a)?ediatric|youth|teen|school-?age|kindergart/i`
     AND it has an abstract (`abstract_inverted_index` non-null).
   - Sort keepers by `cited_by_count` desc. Write
     `data/snowball-candidates.json`
     (`{ generatedAt, screened, kept, candidates: [{id,title,citations,year,abstract}] }`
     — abstract reconstructed via `reconstructAbstract`). Resumable: skip if the
     file exists. Report the funnel: raw → screened-out → kept.
3. **Stage 3: ingest top candidates** (requires `DEEPSEEK_API_KEY`).
   - Take the first `SNOWBALL_LIMIT` candidates (default 1000).
   - For each (mapPool, CONCURRENCY): resolve metadata → `resolveFullText`
     (pass the candidate's abstract as fallback text; write/reuse the
     `data/fulltext/` cache) → `extractFindings` → apply the readmitDiscarded
     keep rule → build a full `Study` (same field mapping as
     readmitDiscarded.ts: top-line from `pickPrimary`, `meanAge` from primary
     ageMin/ageMax midpoint, `dailyHours = 0`, `citationScore` from citations,
     `publicationYear` from metadata, `evaluationConfidence = 5`,
     `fullTextSource`, `findings`).
   - Checkpoint every result (kept AND dropped) to
     `data/snowball-checkpoint.json`; on restart skip processed ids.
   - Write keepers to **`src/data/snowballed.json`** + print the report:
     processed, full-text by source, kept, findings total, findings w/ CI.
4. **Sample-first run.** Run stages 1–2 fully, then stage 3 with
   `SNOWBALL_LIMIT=150 CONCURRENCY=8`. Record the funnel + keep-rate in the
   status file. THEN run the full `SNOWBALL_LIMIT=1000 CONCURRENCY=8` (the
   checkpoint makes the sample a prefix — no rework).
5. **Type-check + build.** Temp tsconfig
   `{ "compilerOptions": { "module":"nodenext","moduleResolution":"nodenext","allowImportingTsExtensions":true,"target":"es2022","strict":true,"skipLibCheck":true,"noEmit":true,"types":["node"],"lib":["es2023","dom"] }, "include":["scripts/**/*.ts","src/lib/**/*.ts","src/types/**/*.ts"] }`
   → `npx tsc --noEmit -p` → delete it. Then
   `npx tsc -p tsconfig.app.json --noEmit` and `npm run build` (green; the app
   and `src/` are untouched except the sidecar JSON).

## Guardrails (DO NOT cross)
- NEVER modify `src/data/realStudies.json`, `doseResponseStudies.json`,
  `realDaycare.json`, anything in `src/lib/` or `src/App.tsx` or
  `src/types/research.ts`. Output ONLY: `src/data/snowballed.json`,
  `data/snowball-*.json`, `data/fulltext/` cache entries.
- Do NOT edit the shared libs (`scripts/lib/*`) or existing scripts — import
  only. `scripts/snowball.ts` is the single new file.
- Extraction honesty: keep the shared prompt's no-fabrication behavior; drop
  candidates that yield nothing usable. Effect→% conversion only via the shared
  lib (`effectToImpact` inside extraction) — no new conversion math.
- OpenAlex politeness: `sleep(120)` between discovery/screen requests,
  `withRetry` everywhere, no more than 8 concurrent DeepSeek calls.
- If stage 1 or 2 produces > 60,000 raw ids, proceed normally (screening caps
  the work) — do NOT try to fetch citers beyond page 1 per study.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-11-1911-citation-snowball-status.md
with this exact structure:

  # Deepcode Run Status — citation-snowball
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <type-check/build results>
  - Funnel: refs found, citers found, unique new, screened kept, ingested,
    KEPT (with full-text-by-source split), findings + CI totals.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
