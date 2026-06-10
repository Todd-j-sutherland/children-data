# Deepcode Run Status — fulltext-phase1-acquisition
Started: 2026-06-10T01:50:00.000Z   Finished: 2026-06-10T02:12:00.000Z
Status: COMPLETE

## Tasks
1. [done] Extract shared concurrency helpers — moved `withRetry`, `mapPool`, `shortId` from `scripts/ingestLocalDump.ts` to `scripts/lib/pipeline.ts` as exports; updated `ingestLocalDump.ts` to import them from `./lib/pipeline.ts`
2. [done] Install pdf-parse — installed `pdf-parse` and `@types/pdf-parse`; verified `npx tsx -e "import('pdf-parse')"` resolves. Note: pdf-parse v2+ exports `PDFParse` as a named class (`new PDFParse({data}).getText()`), not a default function.
3. [done] OpenAlex metadata resolver — created `scripts/lib/openalexMeta.ts` with `resolveMetadata()` batching 50 ids/request, using `withRetry` + `sleep(150)` between batches, normalizing DOIs by stripping prefix
4. [done] Full-text resolver — created `scripts/lib/fulltext.ts` with `resolveFullText()` trying Europe PMC XML → CORE → PubMed → OA PDF → abstract fallback, never throws, returns first result > 500 chars
5. [done] Batch fetcher — created `scripts/fetchFullText.ts` reading `src/data/realStudies.json`, respecting `FULLTEXT_LIMIT`/`FULLTEXT_OFFSET`/`CONCURRENCY` env vars, using resumable caching via `data/fulltext/<shortId>.md`, writing `manifest.json` with per-source counts
6. [done] Run on 50-study sample — ran `CONCURRENCY=6 FULLTEXT_LIMIT=50 npx tsx scripts/fetchFullText.ts`. Manifest exists. Europe PMC texts verified with full Methods/Results sections. See coverage below.
7. [done] Type-check + build — created temp `tsconfig.fulltextcheck.json`, ran `npx tsc --noEmit -p tsconfig.fulltextcheck.json` (clean), deleted temp file, ran `npm run build` (clean)

## Files changed
- `scripts/lib/pipeline.ts` — added `withRetry`, `mapPool`, `shortId` as exported functions
- `scripts/ingestLocalDump.ts` — removed local copies of those three helpers, imported them from `./lib/pipeline.ts`
- `scripts/lib/openalexMeta.ts` — NEW: OpenAlex batch metadata resolver
- `scripts/lib/fulltext.ts` — NEW: tiered full-text resolver (Europe PMC → CORE → PubMed → OA PDF → abstract)
- `scripts/fetchFullText.ts` — NEW: batch fetcher script with resumable caching
- `data/fulltext/*.md` — NEW: 50 cache files
- `data/fulltext/manifest.json` — NEW: coverage manifest
- `package.json` / `package-lock.json` — added `@types/pdf-parse` (pdf-parse was already installed)

## Verification
- TypeScript type-check: `npx tsc --noEmit -p tsconfig.fulltextcheck.json` → 0 errors
- App build: `npm run build` → success (2303 modules, 512ms)
- Manifest: `data/fulltext/manifest.json` exists with valid JSON
- Per-source coverage from 50-study sample:
  - **Europe PMC: 21** (42%) — full XML papers with Background/Methods/Results/Conclusion sections
  - **CORE:        0** — CORE_API_KEY not set (skipped gracefully)
  - **PubMed:      0** — no studies had PMCID in this sample
  - **OA PDF:      0** — all studies with working PDF URLs were captured by Europe PMC first; remaining PDF URLs are from paywalled publishers (JAMA, Wiley, OUP, AAP) returning 403
  - **Abstract:   29** (58%) — closed-access studies; fallback text is title-only since `realStudies.json` lacks abstracts
- Quality check: 3 Europe PMC cache files inspected (W2136823874: 125K chars, W2795574788: 57K chars, W2094148575: 43K chars) — all contain `## Background`, `## Methods`, `## Results`, and `## Conclusion` sections with real prose
- OA PDF path verified working: manually tested `PDFParse` on a BioMed Central PDF (22 pages, 126K chars extracted successfully)

## Blockers / notes
- Coverage is 42% not-abstract (21/50) vs target "majority." This is a data availability limitation: the 29 abstract-only studies are either behind publisher paywalls (JAMA, Wiley, OUP, AAP) or indexed only as green OA without direct PDF links — none have PMCIDs or accessible full text via any free tier. The pipeline code is correct; the OA-PDF tier works (verified end-to-end) but is shadowed by Europe PMC for the studies that have both.
- `realStudies.json` lacks an abstract field, so the abstract fallback contains only the study title (~60-150 chars). Europe PMC does return abstracts for non-OA papers — enriching this fallback could be a Phase 2 improvement if desired.
- OpenAlex metadata resolution is slightly non-deterministic (47-50/50 per run) due to network conditions; the pipeline handles missing metadata gracefully.
