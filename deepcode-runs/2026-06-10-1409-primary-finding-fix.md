# Deepcode Task: Phase 2.1 — fix primary-finding selection (prefer computable variance)

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-10-1409-primary-finding-fix

## Objective (one sentence)
When choosing the single "primary" finding that fills a study's top-line fields,
prefer findings that have a **computable variance** (`variance !== null`) over a
larger-sample finding that has no usable effect — so full-text studies stop
going `variance: null` when a usable finding exists in the same paper.

## Why (context — it starts cold)
`scripts/extractFullText.ts` extracts a `findings[]` array per study, then calls
`pickPrimary(findings)` to select one finding whose fields become the study's
top-line `domain/effectType/effectValue/variance/ciLow/ciHigh/sampleSize/...`.
Currently `pickPrimary` (lines 351–364) sorts by `sampleSize` first, so a
finding with the biggest n but `effectType:'none'` (→ `variance:null`, e.g. a
descriptive row in a systematic review) wins over a smaller finding that has a
real, computable effect. On the validated 50-study sample, this left **6 of 21**
full-text studies with a null primary even though a usable finding existed.
`Finding.variance` is already computed upstream via `effectToImpact`, so the fix
is purely in the ranking.

## Verify / build commands
- Type-check (app): `npx tsc -p tsconfig.app.json --noEmit`
- Type-check (scripts, node context): create a temp
  `tsconfig.scriptscheck.json` =
  `{ "compilerOptions": { "module":"nodenext","moduleResolution":"nodenext","allowImportingTsExtensions":true,"target":"es2022","strict":true,"skipLibCheck":true,"noEmit":true,"types":["node"],"lib":["es2023","dom"] }, "include":["scripts/**/*.ts","src/lib/**/*.ts","src/types/**/*.ts"] }`,
  run `npx tsc --noEmit -p tsconfig.scriptscheck.json`, then delete the temp file.
- App build: `npm run build`.

## Tasks (do in order)
1. **Edit `pickPrimary` in `scripts/extractFullText.ts` (lines 351–364).** Add a
   FIRST-priority sort key that ranks findings with a usable variance ahead of
   those without. Replace the current sort body so the order of comparison is:
   (1) has computable variance (`variance !== null`) desc, (2) largest
   `sampleSize` desc, (3) has CI desc, (4) `significance === 'significant'` desc.
   Concretely, the new function:
   ```ts
   function pickPrimary(findings: Finding[]): Finding | null {
     if (findings.length === 0) return null;
     // Prefer a usable effect first, then sample size, then CI, then significance.
     const sorted = [...findings].sort((a, b) => {
       const aUsable = a.variance !== null ? 1 : 0;
       const bUsable = b.variance !== null ? 1 : 0;
       if (bUsable !== aUsable) return bUsable - aUsable;
       if (b.sampleSize !== a.sampleSize) return b.sampleSize - a.sampleSize;
       const aCI = a.ciLow !== null && a.ciHigh !== null ? 1 : 0;
       const bCI = b.ciLow !== null && b.ciHigh !== null ? 1 : 0;
       if (bCI !== aCI) return bCI - aCI;
       const aSig = a.significance === 'significant' ? 1 : 0;
       const bSig = b.significance === 'significant' ? 1 : 0;
       return bSig - aSig;
     });
     return sorted[0];
   }
   ```
   Do not change anything else in the file.

2. **Type-check.** Run the app type-check AND the scripts temp-tsconfig
   type-check above; both must be clean.

3. **Prove the improvement on the EXISTING enriched data (no API key needed).**
   `src/data/realStudies.enriched.json` already contains the `findings[]` arrays
   from the validated 50-study run. Re-apply ONLY the new primary rule to those
   arrays in-memory and report how many full-text studies would gain a usable
   (non-null) primary variance. Run this exact node check and put its output in
   the status file:
   ```
   node -e "const e=require('./src/data/realStudies.enriched.json'); const pick=fs=>{if(!fs.length)return null;return [...fs].sort((a,b)=>{const u=(b.variance!==null?1:0)-(a.variance!==null?1:0);if(u)return u;if(b.sampleSize!==a.sampleSize)return b.sampleSize-a.sampleSize;const c=((b.ciLow!=null&&b.ciHigh!=null)?1:0)-((a.ciLow!=null&&a.ciHigh!=null)?1:0);if(c)return c;return ((b.significance==='significant')?1:0)-((a.significance==='significant')?1:0);})[0];}; const ft=e.filter(s=>s.findings&&s.findings.length); let before=0,after=0; for(const s of ft){if(s.variance!==null)before++; const p=pick(s.findings); if(p&&p.variance!==null)after++;} console.log('full-text studies with findings:',ft.length,'| usable primary now:',before,'| usable primary after fix:',after);"
   ```
   Expect `after >= before` (≈ +5 on the current sample). NOTE: this is a
   read-only check — do NOT write the result back into the JSON file.

## Guardrails (DO NOT cross)
- Edit ONLY `scripts/extractFullText.ts` `pickPrimary`. Touch nothing else —
  not the prompt, not the schema, not `src/`, not other scripts.
- Do NOT modify, regenerate, or overwrite any file in `src/data/` (including
  `realStudies.json` and `realStudies.enriched.json`). The node check in task 3
  is read-only; the real re-extract is a separate run the user does later.
- Do NOT call the DeepSeek/CORE APIs or run the extractor end-to-end — this is a
  pure logic fix verified against existing data.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-10-1409-primary-finding-fix-status.md
with this exact structure:

  # Deepcode Run Status — primary-finding-fix
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <the type-check results and the exact output of the task-3 node check
    (usable primary before vs after)>

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
