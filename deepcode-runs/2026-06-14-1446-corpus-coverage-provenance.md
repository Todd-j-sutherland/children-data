# Deepcode Task: Rebalance corpus coverage + enrich extraction with provenance & confounder flags

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-14-1446-corpus-coverage-provenance

## Objective (one sentence)
Grow the under-represented parts of the corpus (Sleep, Cognitive, ages 0–5, RCTs)
through the existing pipeline, and extend the extractor so every finding can also
carry a verbatim source `quote`, an `adjusted` confounder flag, and a reported
standard error `se` — all backward-compatible — then rebuild and report the new
counts.

## Context deepcode needs (it starts cold)
- **Source of truth:** `src/data/realStudies.json` (4,286 studies). Each study has
  `findings[]` with `{domain, effectType, effectValue, effectDirection, variance,
  sampleSize, studyDesign, significance, ciLow, ciHigh, contentType, ageMin,
  ageMax, outcome, doseBins?}`. The `Finding` type lives in
  `src/types/research.ts`; the LLM-side shape is `LLMFinding` in
  `scripts/lib/extraction.ts` (~line 39).
- **Extractor:** `scripts/lib/extraction.ts` holds `SYSTEM_PROMPT` (~line 208), the
  output JSON schema (~lines 220–253), and the parse+validate+assemble loop
  (~lines 306–330) where each LLM finding is turned into a stored finding. The
  existing integrity guard: `effectValue` is taken as `Math.abs(...)` and
  correlation > 0.99 is dropped; **values must trace to the source**. `extractFullText.ts`
  calls `extractFindings(body)` (line ~145) where `body` is the full text string.
- **Discovery:** `scripts/fetchOpenAlex.ts`, `scripts/fetchDoseResponse.ts`,
  `scripts/fetchSemanticScholar.ts`, `scripts/megaDiscover.ts` each define an array
  of query strings near the top. `scripts/snowball.ts` follows citations.
  `scripts/fetchFullText.ts` caches full text into `data/fulltext/`.
- **Env (.env, already present):** `DEEPSEEK_API_KEY` (extraction), `CORE_API_KEY`,
  `OPENALEX_MAILTO`, `S2_API_KEY`. See `PIPELINE.md` for the full stage order.
- **Build/verify:** `npm run build:data` regenerates `src/data/appData.json`.
  Domain/age/design counts can be printed with a small `node -e` over
  `realStudies.json` (examples in Task C).
- **Current imbalance (the target):** findings by domain — Behavioral 11,629,
  Physical 8,515, Cognitive 2,185, **Sleep 1,460**. ~860 studies lack a usable
  `meanAge`; the 0–2y band is sparse. Designs: 150 rct, 647 cohort, 3,121
  crossSectional.

## Tasks (do in order)

### A. Targeted discovery to rebalance coverage
1. **Back up first.** Copy `src/data/realStudies.json` →
   `src/data/realStudies.precoverage.backup.json` before any merge. Confirm the
   copy exists and has the same study count.
2. In the discovery scripts' query arrays (top of `scripts/fetchDoseResponse.ts`
   and `scripts/fetchOpenAlex.ts`), **add** targeted queries (do not remove
   existing ones). Add, at minimum:
   - **Sleep:** "screen time sleep duration children", "bedtime media use adolescent",
     "screen time insomnia child", "mobile phone sleep quality adolescent",
     "evening screen exposure child sleep".
   - **Cognitive:** "screen time executive function preschool", "media use language
     development toddler", "screen time attention children", "digital media academic
     achievement adolescent", "screen time working memory child".
   - **Ages 0–5:** "screen time infant development", "television exposure preschool
     outcome", "mobile device toddler language", "early childhood media use".
   - **RCT / intervention:** "randomized controlled trial reduce screen time children",
     "screen time reduction intervention child outcome", "media use intervention
     trial adolescent".
3. Run the pipeline on the new candidates, **bounding cost**: discovery → full text
   → extraction, using the existing scripts and their `*_LIMIT` env knobs. Suggested
   bound: target roughly **300–600 new studies total** this run (use the limit envs;
   do not run unbounded). Order: `fetchDoseResponse.ts` / `fetchOpenAlex.ts` →
   `fetchFullText.ts` (FULLTEXT_LIMIT bounded) → `extractFullText.ts`
   (EXTRACT_LIMIT bounded) → optionally `snowball.ts` on the new Sleep/Cognitive
   studies. Merge results into `src/data/realStudies.json` (the scripts already
   write there — keep the merge keyed by the full OpenAlex `id`, never the short id).
4. After merge, print the new findings-by-domain and studies-with-`meanAge`-in-0–5
   counts (see Task C) and confirm Sleep and Cognitive both grew.

### B. Enrich the extractor (provenance + confounder flag + SE)
5. In `scripts/lib/extraction.ts`, extend the `LLMFinding` interface (~line 39) and
   the **JSON schema inside `SYSTEM_PROMPT`** (~lines 224–252, the per-finding
   object — and the same fields are NOT required inside `doseBins`) with three new
   OPTIONAL fields:
   - `"quote": "<the single verbatim sentence from the paper text that states this
     effect — copied EXACTLY, or null if you cannot quote it verbatim>"`,
   - `"adjusted": <true if this effect came from a model adjusted for confounders
     (e.g. age, sex, SES, parental education/income), false if crude/unadjusted,
     null if unclear>`,
   - `"se": <the reported standard error of the effect as a number, or null>`.
   Update the prompt instructions (near line 213, which already says "prefer the
   fully adjusted model") to also tell the model to set `adjusted` accordingly and
   to fill `quote` with the exact source sentence.
6. In the parse/validate/assemble loop (~lines 306–330), carry the three fields onto
   the stored finding, with this **integrity guard for `quote`** (mirrors the
   existing value-verification ethos): keep `quote` ONLY if, after trimming and
   collapsing whitespace, it appears as a **verbatim substring** of the `body` text
   passed to `extractFindings` (case-insensitive). If it does not appear verbatim,
   set `quote` to `null`. Never store a quote that isn't in the source. Coerce
   `adjusted` to a strict `true|false|null` and `se` to `number|null`.
7. Add the same three optional fields to the `Finding` interface in
   `src/types/research.ts` so the app types stay valid (all optional — backward
   compatible; existing findings without them remain valid).
8. **Verify on a sample before any full run:** `EXTRACT_LIMIT=30 npx tsx
   scripts/extractFullText.ts`, then print, for those studies, how many findings got
   a non-null `quote`, and assert every non-null `quote` is a verbatim substring of
   its source text (re-load the matching `data/fulltext/` cache entry to check).
   Report the count of `adjusted=true/false/null`.

### C. Rebuild + report
9. `npm run build:data`, then `npx tsc -p tsconfig.app.json --noEmit` and
   `npm run build` — all must be green (the new optional fields must not break the
   build; do NOT change any aggregation math or UI).
10. In the status file, print before/after for:
    ```
    node -e "const s=require('./src/data/realStudies.json');const d={};let q=0,adj=0,age05=0;for(const x of s){const young=(x.meanAge>0&&x.meanAge<=5);if(young)age05++;if(!x.findings)continue;for(const f of x.findings){d[f.domain]=(d[f.domain]||0)+1;if(f.quote)q++;if(f.adjusted===true)adj++;}}console.log('studies',s.length,'findingsByDomain',JSON.stringify(d),'withQuote',q,'adjustedTrue',adj,'studies0to5',age05);"
    ```
    and the design mix (count studies by `studyDesign`).

## Guardrails (DO NOT cross)
- **Never fabricate a `quote`.** If the sentence isn't a verbatim substring of the
  source text, store `null`. Same for any effect number — keep the existing
  verbatim/abs-value/correlation≤0.99 guards; do not loosen them.
- **Full-text-only + title-relevance guards stay.** New studies must pass the same
  relevance screen the pipeline already applies; do not add abstract-only dose bins.
- **Do NOT touch the app UI** (`src/App.tsx`, `src/index.css`) or the **aggregation
  math** (`src/lib/*`, `scripts/buildAppData.ts` logic). This task only (a) grows
  `realStudies.json` and (b) adds optional extraction fields + types. `buildAppData`
  is only *run*, not edited.
- **Bound the cost.** Use the `*_LIMIT` env knobs; do not kick off an unbounded
  full-corpus re-extraction. Re-extract only the newly added studies in this run.
- Back up `realStudies.json` (Task 1) before any merge. Do NOT delete or truncate
  existing studies, the `data/fulltext/` cache, `data/doseBinRefs.json`, or any
  `*.backup.json`.
- Do NOT run `git commit` / `git push` — leave changes for review.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-14-1446-corpus-coverage-provenance-status.md
with this exact structure:

  # Deepcode Run Status — corpus-coverage-provenance
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build green; before/after findings-by-domain, withQuote, adjustedTrue,
    studies0to5, and design mix (the Task 10 node command output).
  - Sample-run check: # findings with verbatim-verified quote, and confirmation
    that no stored quote was absent from its source text.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
