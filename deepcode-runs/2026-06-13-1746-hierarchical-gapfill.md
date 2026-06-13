# Deepcode Task: Hierarchical (empirical-Bayes) gap-fill with honest uncertainty

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-13-1746-hierarchical-gapfill

## Objective (one sentence)
Estimate every domain × age-band × hour-bin cell — including empty ones — with a
hierarchical Normal-Normal (empirical-Bayes) model that borrows strength across
cells, producing a posterior mean + 95% credible interval whose width GROWS in
data-poor cells; render it as a clearly-labeled "model-filled" toggle on the
existing Dose Matrix, visually distinct from measured cells.

## Why (it starts cold)
The measured matrix leaves true gaps grey (0–2y everywhere, sparse 4h+). A plain
linear regression "fills" them but with falsely-narrow bands (verified: an
infant cell's band was as tight as a well-supported one — pure extrapolation
dressed as confidence). A hierarchical model is the correct tool: data-rich
cells stay near their data; data-poor cells shrink toward a structural prior and
their CrI widens to the between-cell heterogeneity, honestly signalling "we're
inferring this." Measured cells must remain distinguishable from inferred ones.

## Inputs already present
- `scripts/buildAppData.ts` builds `binRows: { domain, y, h, age, weight }[]`
  (~L448) from WITHIN-study dose-bin contrasts. **Restrict the rows used here to
  ANCHORED bins** (`bin.refLowH != null && bin.refHighH != null && bin.refHighH <= 2`,
  plus the existing full-text + bounded-bin checks) so the surface matches the
  measured matrix's baseline. `effectToImpact` converts effects.
- `scripts/lib/metaReg.ts` exports `wls(X,y,w) → {beta, cov, se, r2, n, sigma2?}`
  and `predict(x0, beta, cov) → {y, lo, hi}` (se available via cov). Reuse them;
  if `wls` doesn't already expose the weighted residual variance, add it.
- Grid geometry from `src/lib/doseGrid.ts`: `AGE_BANDS` = [[0,2],[2,5],[5,9],[9,18]],
  `HOUR_BINS` = [[1,2],[2,4],[4,99]]. A row's hour column = the bin whose
  `[lo,hi)` contains the row's `h` (same lower-bound rule as the matrix). Cell
  representative covariates: ageMid = (lo+hi)/2 (use 1,3.5,7,13.5), hourMid =
  (lo+hi)/2 with 99→6 (use 1.5, 3, 6).

## Statistical spec — implement EXACTLY (new scripts/lib/hierModel.ts)
Per domain independently:
1. **Structural prior (fixed effects).** WLS of `y ~ [1, ageC, hourMid]` over that
   domain's anchored rows, `ageC = age − 6`. Gives `μ(cell)` = `predict` at the
   cell's (ageMid, hourMid), and `seμ(cell)` from the prediction (√(x0ᵀcov x0)).
2. **Within-cell observation variance** `σ²` = weighted residual variance of the
   WLS fit (Σ w·resid² / (Σw)·(N−p)/N — i.e. the model's `sigma2`).
3. **Per-cell direct estimate.** For each cell c with rows R_c:
   `Wc = Σ w`, `ȳc = Σ(w·y)/Wc`, `nc = |R_c|`. Sampling variance
   `s²c = σ² / nc` (so n=1 is uncertain, big n is tight). Empty cell: `nc=0`,
   treat `1/s²c = 0`.
4. **Between-cell heterogeneity** `τ²` (one value per domain): method of moments
   over non-empty cells — `τ² = max(0, mean[(ȳc − μ(c))²] − mean[s²c])`.
5. **Posterior per cell** (shrink data toward structural prior):
   - precisionData = `nc>0 ? 1/s²c : 0`; precisionPrior = `1/(τ² + seμ(c)²)`
     (prior var includes structural-extrapolation uncertainty, so infant cells
     — large seμ — get WIDER priors).
   - `θc = (ȳc·precisionData + μ(c)·precisionPrior) / (precisionData + precisionPrior)`
   - `Vc = 1 / (precisionData + precisionPrior)`
   - 95% CrI = `θc ± 1.96·√Vc`. Clamp θc/CrI to [−100, 100].
6. Output per cell: `{ mean: round1(θc), ciLo, ciHi, nDirect: nc,
   modeled: nc < 5, ciWidth: ciHi−ciLo }`. Assert no NaN/Infinity; `ciLo ≤ mean ≤ ciHi`.

## Tasks (do in order)
1. **`scripts/lib/hierModel.ts`** implementing the spec → export
   `fitSurface(rows, domain): CellPosterior[ageBandIdx][hourBinIdx]`. Pure, no deps.
2. **buildAppData**: build anchored rows (restrict binRows by refHighH≤2), call
   `fitSurface` per domain, emit `appData.surface = { [domain]: CellPosterior[][] }`
   and `appData.surfaceMeta = { tau2: {[domain]:number}, generatedAt }`. Leave the
   existing `grid` (measured) untouched. Print per-domain τ² and the count of
   modeled vs measured-dominant cells.
3. **App.tsx — DoseMatrix toggle.** Add a small segmented control on the matrix
   card: **"Measured" (default) ⟷ "Model-filled"**. Measured = current behavior
   (unchanged). Model-filled reads `surface[domain]`:
   - Cell fill color = severity of `mean` (reuse the matrix's scale).
   - **Opacity = honesty signal**: `opacity = clamp(0.25, 1, 1 − ciWidth/60)` so
     wide-CrI (data-poor) cells visibly FADE; near-transparent = "barely informed".
   - `modeled` cells (nDirect<5) get a dashed border + the value prefixed `~`.
     Measured-dominant cells render solid as before.
   - Cell text: `~?-12%` and a tiny `±W` (half-CrI). Tooltip/title:
     `mean% (95% CrI lo…hi) · n=nDirect`.
   - Caption (verbatim): "Model-filled: a hierarchical (empirical-Bayes) estimate
     that borrows strength across ages and doses. Faded / dashed cells have wide
     credible intervals — little or no direct data, shown for completeness, not
     evidence."
   - Clicking a model-filled cell with nDirect>0 still opens provenance (reuse
     cellStudyIds); nDirect=0 cells are not clickable.
4. **Verify.** tsc + build green; appData size reported (< ~1 MB). In the status
   file print, per domain, the full 4×3 surface (mean ± half-CrI, nDirect) and
   confirm: (a) empty/infant cells have the WIDEST CrIs, (b) high-n cells' θ ≈
   their measured value, (c) no NaN and ciLo≤mean≤ciHi everywhere.

## Guardrails (DO NOT cross)
- The model-filled view must be UNMISTAKABLY distinct from measured (opacity +
  dashed border + `~` + the verbatim caption). Never present a shrunken/empty-cell
  estimate as if it were measured evidence.
- CrI MUST widen in data-poor cells — if your output shows infant cells with
  CrIs as tight as well-supported cells, the τ²/prior-variance wiring is wrong;
  STOP and report rather than ship false confidence.
- Only fit on anchored within-study contrast rows (refHighH≤2) — same basis as
  the measured matrix. No abstract-sourced or unanchored bins.
- Edit only: `scripts/lib/hierModel.ts` (new), `scripts/buildAppData.ts`
  (surface emission + row filter), `src/App.tsx` (toggle + model-filled render),
  and `scripts/lib/metaReg.ts` ONLY if needed to expose `sigma2` (additive).
  Do NOT touch realStudies.json, aggregate.ts, effectSize.ts, or the measured
  grid logic.
- No new npm deps. Do NOT run git commit / push.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-13-1746-hierarchical-gapfill-status.md
with this exact structure:

  # Deepcode Run Status — hierarchical-gapfill
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build; appData size.
  - Per-domain τ², modeled-vs-measured cell counts.
  - Full 4×3 surface per domain (mean ± half-CrI, nDirect), with explicit
    confirmation that infant/empty cells have the widest CrIs and high-n cells
    match their measured values.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
