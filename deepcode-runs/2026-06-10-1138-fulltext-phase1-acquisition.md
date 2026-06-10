# Deepcode Task: Phase 1 — full-text acquisition library + batch fetcher

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-10-1138-fulltext-phase1-acquisition

## Objective (one sentence)
Build a tiered, resumable pipeline that retrieves the **full text** of as many
studies in `src/data/realStudies.json` as possible (Europe PMC XML → CORE →
PubMed → open-access PDF, abstract as fallback) and caches each to
`data/fulltext/<id>.md`, writing a coverage manifest — WITHOUT touching the
React app or the existing extraction/ingest logic.

## Context deepcode needs (it starts cold)
- Vite + React 19 + TypeScript app. Scripts run with `npx tsx`. Type-check
  scripts (node context) by creating a temp tsconfig — see task 7. Build the app
  with `npm run build` (must stay green; this phase shouldn't affect it).
- `src/data/realStudies.json` is an array of `Study`. Each has
  `id` = an OpenAlex URL like `https://openalex.org/W2139058188`. **It does NOT
  contain a DOI, PMID, or PDF URL** — those must be resolved from OpenAlex.
- OpenAlex batch metadata lookup (public, no key, up to 50 ids/request), verified
  working:
  `https://api.openalex.org/works?filter=openalex_id:W123|W456&select=id,doi,ids,best_oa_location,open_access&per-page=50`
  Each result has `doi` (e.g. `https://doi.org/10.x`), `ids.pmid`, `ids.pmcid`,
  and `best_oa_location.pdf_url` (may be null).
- Europe PMC (verified): search `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:%22<doi>%22&format=json&pageSize=1`
  returns `resultList.result[0]` with `source` (e.g. `MED`/`PMC`), `id`, `pmcid`,
  `inPMC`, `isOpenAccess`. Full text XML for in-PMC items:
  `https://www.ebi.ac.uk/europepmc/webservices/rest/PMC/<pmcid>/fullTextXML`.
- CORE v3: `https://api.core.ac.uk/v3/search/works?q=doi:"<doi>"` with header
  `Authorization: Bearer <CORE_API_KEY>`; results may include a `fullText` string
  and `downloadUrl`. Skip this tier gracefully if `process.env.CORE_API_KEY` is unset.
- Existing reusable helpers in `scripts/lib/pipeline.ts` (exported):
  `sleep`, `reconstructAbstract`, `createDeepseekClient`, `citationsToConfidence`,
  `hasQuantitativeData`.
- `scripts/ingestLocalDump.ts` already contains battle-tested
  `withRetry<T>(fn, tries=4)` (line ~293), `mapPool<T,R>(items, limit, fn)`
  (line ~307), and `shortId(id)` (line ~328), plus `enrichPublicationYears`
  which demonstrates the OpenAlex 50-id batch pattern. These are currently
  LOCAL to that file.
- `pdf-parse` is NOT installed; `openai` is.

## Tasks (do in order)
1. **Extract shared concurrency helpers.** Move `withRetry`, `mapPool`, and
   `shortId` from `scripts/ingestLocalDump.ts` into `scripts/lib/pipeline.ts`
   as `export`s. In `ingestLocalDump.ts`, delete the local copies and import them
   from `./lib/pipeline.ts` instead. Success check: `ingestLocalDump.ts` still
   references the same names and the temp tsconfig type-check (task 7) passes.

2. **Install pdf-parse.** Run `npm install pdf-parse` and `npm install -D @types/pdf-parse`
   (if the types package exists; otherwise add a 1-line `declare module 'pdf-parse'`
   in a new `scripts/lib/pdf-parse.d.ts`). Success check: `npx tsx -e "import('pdf-parse')"`
   resolves without error.

3. **OpenAlex metadata resolver.** New `scripts/lib/openalexMeta.ts`, export
   `async function resolveMetadata(openAlexIds: string[]): Promise<Map<string, PaperMeta>>`
   where `PaperMeta = { doi: string|null; pmid: string|null; pmcid: string|null; oaPdfUrl: string|null }`.
   Batch the ids 50 at a time against the OpenAlex endpoint above (reuse
   `withRetry` + `sleep(150)` between batches), key the map by the short id
   (`shortId`). Normalize `doi` by stripping the `https://doi.org/` prefix.

4. **Full-text resolver.** New `scripts/lib/fulltext.ts`, export
   `async function resolveFullText(meta: { doi: string|null; pmid: string|null; pmcid: string|null; oaPdfUrl: string|null; title: string; abstract: string }): Promise<{ source: 'europepmc'|'core'|'pubmed'|'oa-pdf'|'abstract'; text: string; downloadedFrom: string|null }>`.
   Try tiers in order, returning the first that yields non-trivial text (> 500 chars):
   - **europepmc**: if `pmcid` (or a DOI that Europe PMC search maps to an in-PMC
     item), fetch the `fullTextXML`, strip XML tags to plain text but keep section
     titles (e.g. turn `<title>Results</title>` into `\n\n## Results\n`). 
   - **core**: only if `CORE_API_KEY` is set; query by DOI; use the `fullText` field.
   - **pubmed**: if `pmcid`, NCBI efetch
     `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=<pmcid w/o 'PMC'>&rettype=full&retmode=xml`,
     strip to text.
   - **oa-pdf**: if `oaPdfUrl`, download the PDF (arraybuffer) and run `pdf-parse`
     to get text. Wrap in try/catch; on any failure continue to fallback.
   - **abstract** (fallback): return the passed `abstract` with `source:'abstract'`.
   Use `withRetry` around network calls; never throw out of `resolveFullText`
   (always return at least the abstract fallback).

5. **Batch fetcher.** New `scripts/fetchFullText.ts`:
   - Read `src/data/realStudies.json`. Take ids (respect `FULLTEXT_LIMIT` env,
     default 50; `FULLTEXT_LIMIT=all` for everything) and `FULLTEXT_OFFSET`.
   - `mkdir -p data/fulltext`. For each study, the cache file is
     `data/fulltext/<shortId>.md`. **Skip ids whose cache file already exists**
     (resumable).
   - Batch-resolve metadata via `resolveMetadata`, then run `resolveFullText`
     across studies with `mapPool(studies, CONCURRENCY, …)` (CONCURRENCY env,
     default 5). Pass each study's `title` and (current) abstract — derive the
     abstract from the existing data if present, else empty string.
   - Write each cache file with a small front-matter header
     (`---\nid, doi, source, downloadedFrom\n---`) followed by the text.
   - Write `data/fulltext/manifest.json`: `{ generatedAt, total, bySource:
     { europepmc, core, pubmed, oa-pdf, abstract } , ids: [{id, source, chars}] }`.
   - Print a summary table of the per-source counts at the end.

6. **Run on a 50-study sample.** `CONCURRENCY=6 FULLTEXT_LIMIT=50 npx tsx scripts/fetchFullText.ts`
   (no CORE key needed). Success check: `data/fulltext/manifest.json` exists and
   the majority of the 50 are NOT `abstract` (expect a solid share of
   `europepmc`/`oa-pdf`). Open 3 cache files whose source is `europepmc` or
   `oa-pdf` and confirm they contain a Methods/Results section and real prose
   (not just the abstract).

7. **Type-check + build.** Create a temp `tsconfig.fulltextcheck.json` with
   `{ "compilerOptions": { "module":"nodenext","moduleResolution":"nodenext","allowImportingTsExtensions":true,"target":"es2022","strict":true,"skipLibCheck":true,"noEmit":true,"types":["node"],"lib":["es2023","dom"] }, "include":["scripts/**/*.ts","src/lib/**/*.ts","src/types/**/*.ts"] }`,
   run `npx tsc --noEmit -p tsconfig.fulltextcheck.json`, then delete that temp file.
   Also run `npm run build` and confirm it still succeeds. Both must be clean.

## Guardrails (DO NOT cross)
- Do NOT modify anything under `src/` EXCEPT (a) nothing in this phase should
  need src changes — if a type is needed, add it under `scripts/`. Do NOT touch
  `src/App.tsx`, `src/lib/effectSize.ts`, `src/lib/aggregate.ts`, or
  `src/data/realStudies.json`.
- Do NOT change the extraction prompt, `ingestLocalDump`'s extraction logic, or
  any other `fetch*`/`extract*` script beyond the helper extraction in task 1.
- Do NOT delete or overwrite `src/data/realStudies.json` or any existing
  `study-dump*.md` / `*.json` data file. This phase only WRITES new files under
  `data/fulltext/`.
- Free/legal sources only. Do NOT scrape paywalled publisher sites or bypass
  access controls. If a source fails, fall through to the next tier.
- Respect rate limits: reuse `withRetry` and a small `sleep` between batches.
- GROBID is OUT OF SCOPE for this phase — use `pdf-parse` for PDFs; GROBID
  comes in Phase 2.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-10-1138-fulltext-phase1-acquisition-status.md
with this exact structure:

  # Deepcode Run Status — fulltext-phase1-acquisition
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <the command you ran / value you checked to confirm each task>
  - Include the per-source coverage counts from the 50-study sample manifest.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
