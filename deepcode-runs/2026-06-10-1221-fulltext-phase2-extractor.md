# Deepcode Task: Phase 2 — full-text extractor (multiple precise findings per paper)

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-10-1221-fulltext-phase2-extractor

## Objective (one sentence)
Re-extract the corpus from the **full-text cache** (Phase 1) instead of
abstracts, producing per study (a) a richer, more accurate set of top-line
fields and (b) a new `findings[]` array of every distinct quantitative result
in the paper — written to a NEW file `src/data/realStudies.enriched.json`
(never overwriting the live `realStudies.json`).

## Context deepcode needs (it starts cold)
- Phase 1 built `data/fulltext/<shortId>.md` cache files. Front-matter shape:
  `---\nid: https://openalex.org/W..\ndoi: 10..\nsource: europepmc|core|pubmed|oa-pdf|abstract\ndownloadedFrom: ..\n---\n<body text, with `## SectionTitle` markers for europepmc>`.
  In the Phase-1 sample, ~42% are real full text (`source != abstract`); the rest
  fell back to the abstract. The cache may not yet cover the whole corpus — see
  Task 0.
- `src/data/realStudies.json` = array of 1,500 `Study` (the set to preserve). The
  `Study` interface is in `src/types/research.ts`; key fields: `id`, `title`,
  `meanAge`, `dailyHours`, `domain` ('Cognitive'|'Behavioral'|'Sleep'|'Physical'),
  `variance: number|null`, `effectType`, `effectValue`, `effectDirection`,
  `sampleSize`, `studyDesign`, `significance`, `ciLow`, `ciHigh`, `contentType`,
  `ageMin`, `ageMax`, `publicationYear`, `citationScore`, `evaluationConfidence`.
- `src/lib/effectSize.ts` exports `effectToImpact(rawEffect)` and the types
  `EffectType` ('percent'|'oddsRatio'|'cohensD'|'correlation'|'none') and
  `EffectDirection` ('worse'|'better'|'none'). Use these to compute `variance`
  from each finding — DO NOT invent a new conversion.
- `scripts/extractDoseResponse.ts` already has a strong DeepSeek extraction
  prompt (domain/effectType/effectValue/effectDirection/sampleSize/studyDesign/
  significance/ciLow/ciHigh/contentType/ageMin/ageMax + per-hour slope) and the
  validators (`validateDomain`, `validateEffectType`, etc.). Reuse this prompt and
  those validators as the starting point — extend it to (a) operate on full text
  and (b) return an ARRAY of findings.
- Shared helpers in `scripts/lib/pipeline.ts`: `mapPool`, `withRetry`, `sleep`,
  `shortId`, `createDeepseekClient`. `scripts/ingestLocalDump.ts` shows the
  DeepSeek call pattern (`response_format: { type: 'json_object' }, temperature: 0`).
- Env: `DEEPSEEK_API_KEY` (required to run), `CONCURRENCY` (default 5),
  `CORE_API_KEY` (optional, Phase-1 coverage booster).

## Tasks (do in order)
0. **(Pre-req, document don't necessarily run) Ensure cache coverage.** The
   extractor reads `data/fulltext/<shortId>.md`. If a study's cache file is
   missing, the extractor MUST fall back to that study's existing abstract-derived
   fields rather than failing. In the status file, note the command to populate
   the full cache first: `CONCURRENCY=8 FULLTEXT_LIMIT=all [CORE_API_KEY=...] npx tsx scripts/fetchFullText.ts`.

1. **Extend the Study schema (optional fields).** In `src/types/research.ts`, add
   to `Study`: `fullTextSource?: 'europepmc'|'core'|'pubmed'|'oa-pdf'|'abstract'`
   and `findings?: Finding[]`, and export a new
   `interface Finding { domain: HealthDomain; effectType: EffectType; effectValue: number; effectDirection: EffectDirection; variance: number | null; ciLow: number | null; ciHigh: number | null; sampleSize: number; ageMin: number; ageMax: number; contentType: ContentType; significance: Significance; outcome: string }`
   where `outcome` is a short phrase (e.g. "BMI z-score", "vocabulary"). All new
   fields OPTIONAL — the app must still type-check unchanged. Verify:
   `npx tsc -p tsconfig.app.json --noEmit` and `npm run build` stay green.

2. **Build `scripts/extractFullText.ts`.**
   - Read `src/data/realStudies.json` (preserve every study).
   - For each study: load `data/fulltext/<shortId>.md` if present; parse the
     front-matter `source` and the body. If `source === 'abstract'` or no cache,
     use the body/abstract as-is. For real full text, TRUNCATE the body to the
     Methods + Results + table sections (and a slice of the abstract) to fit
     within ~24k tokens — prefer keeping any `## Results`/`## ...regression...`/
     `## ...95%CI...` sections.
   - DeepSeek prompt: instruct it to return `{ "findings": [ ... ] }` — an array
     of EVERY distinct quantitative association between screen media and a child
     outcome in the text, each with the Finding fields above (native-scale
     effect, its CI, the sub-sample n, age range, content type, significance,
     short `outcome` phrase). Command it NOT to fabricate and to return
     `findings: []` when the text has no usable quantitative result.
   - Validate each finding with the existing validators; compute
     `finding.variance = effectToImpact({effectType, effectValue, effectDirection})`.
   - Choose a PRIMARY finding (rule: the finding with the largest `sampleSize`;
     tie-break by having a non-null CI, then by `significance==='significant'`).
     Build the enriched study = original study's identity fields
     (id/title/citationScore/publicationYear/meanAge if better) with the top-line
     `domain/effectType/effectValue/effectDirection/variance/ciLow/ciHigh/
     sampleSize/ageMin/ageMax/contentType/significance/studyDesign` taken from the
     primary finding, PLUS `findings` (the full array) and `fullTextSource`.
     If `findings` is empty, KEEP the study's existing fields unchanged (no
     regression) and set `fullTextSource` from the cache.
   - Concurrency via `mapPool` (CONCURRENCY), `withRetry` around the API call.
     Resumable: checkpoint to `data/extract-checkpoint.json` (id → enriched
     study) and skip ids already present; reload on start.
   - Output: write the full enriched array to **`src/data/realStudies.enriched.json`**
     and print stats: total, #with full text, #findings total, mean findings per
     full-text study, CI coverage before vs after.

3. **Verify, do not swap.** Run on a 50-study slice first
   (`EXTRACT_LIMIT=50 npx tsx scripts/extractFullText.ts` — add an `EXTRACT_LIMIT`
   env, default all). Confirm: enriched file written; for ≥3 studies whose
   `fullTextSource==='europepmc'`, `findings.length >= 2` and at least one finding
   has a non-null `ciLow/ciHigh` that matches a "(…95%CI…)" value in the cache
   file. Report CI-coverage lift. Do NOT modify `src/data/realStudies.json` — the
   swap to live is a separate reviewed step.

## Guardrails (DO NOT cross)
- NEVER overwrite, delete, or truncate `src/data/realStudies.json`. All output
  goes to `src/data/realStudies.enriched.json` + `data/extract-checkpoint.json`.
- Do NOT touch `src/App.tsx`, `src/lib/aggregate.ts`, or `src/lib/effectSize.ts`
  (you may only READ effectSize and ADD optional fields to `src/types/research.ts`).
- Do NOT change Phase-1 files (`scripts/lib/fulltext.ts`, `openalexMeta.ts`,
  `fetchFullText.ts`) or `scripts/ingestLocalDump.ts`.
- Reuse `effectToImpact` for the variance conversion — do NOT add a second
  conversion. Reuse the existing validators from `extractDoseResponse.ts`
  (import or copy them, but keep one source of truth where practical).
- GROBID is OUT OF SCOPE (Phase-1 showed OA PDFs were all already in Europe PMC;
  GROBID is deferred). Do NOT add a Docker/GROBID dependency.
- Respect DeepSeek rate limits (CONCURRENCY default 5, `withRetry`).
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-10-1221-fulltext-phase2-extractor-status.md
with this exact structure:

  # Deepcode Run Status — fulltext-phase2-extractor
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <commands/values: total studies, #full-text, total findings, mean findings
    per full-text study, CI coverage before vs after, a sample finding with its
    matching 95%CI from the cache>

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
