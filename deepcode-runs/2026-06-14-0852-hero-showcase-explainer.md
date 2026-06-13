# Deepcode Task: Award-winning intro + plain-language % explainer + curated study showcase

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-14-0852-hero-showcase-explainer

## Objective (one sentence)
Add three things to the single-file React app: (1) a grand, polished hero +
guided walkthrough that opens the experience, (2) a plain-language explainer of
what the effect % means in real-life terms, and (3) a curated "Notable studies"
showcase of the strongest real studies behind the numbers — all honest,
responsive, and visually first-class.

## Context (it starts cold)
- `src/App.tsx` is the whole UI (inline styles in const `s`, plus `src/index.css`).
  Header/h1 at ~L218. Data comes from precomputed `src/data/appData.json`
  (keys: cards, barRange, evidence, scatter, grid, perHour, trends, surface,
  surfaceMeta, dosePoints, meta) and lazy `public/studyIndex.json`. Build:
  `npm run build` (runs `tsx scripts/buildAppData.ts` first). Verify with
  `npx tsc -p tsconfig.app.json --noEmit` + `npm run build`.
- `scripts/buildAppData.ts` reads `src/data/realStudies.json` (4,286 studies;
  Study has `findings[]` with {domain, variance (signed %, null=unusable),
  ciLow/ciHigh, sampleSize, outcome}, plus `title, publicationYear, studyDesign,
  fullTextSource, citationScore, id` (id = openalex URL)).
- The effect % scale: each study effect was normalized to Cohen's d then ×25
  (d=1 → 25%). So |%|: <5 negligible, 5–12 small, 12–20 moderate, >20 large
  (Cohen bands). This is the basis for the explainer copy below — use it verbatim.

## Tasks (do in order)

### A. Curated "Notable studies" data (scripts/buildAppData.ts)
1. Compute `appData.notableStudies: Record<HealthDomain, NotableStudy[]>` (top 4
   per domain). A finding qualifies ONLY if ALL: `variance != null` and
   `|variance| < 100` (drop rail-pinned); `fullTextSource && !== 'abstract'`;
   `ciLow != null`; study title matches
   `/screen|televis|\btv\b|video ?gam|smartphone|mobile|tablet|internet|social media|digital|media/i`;
   `studyDesign !== 'other'`; sample size `n = f.sampleSize || s.sampleSize`,
   `200 ≤ n ≤ 500000`. Rank by `citationScore` desc, then `n` desc; dedupe by
   study id (one finding per study — its largest-|effect| qualifying finding).
   `NotableStudy = { id, title, year, design, n, effect: variance, outcome,
   ciLow, ciHigh, source: fullTextSource }`. (This filter is validated — it
   yields e.g. ADHD/media n=155k, academic-performance n=106k, screen/obesity
   n=105k. Raw sample-size sorting yields garbage — do NOT use it.)

### B. Plain-language effect explainer (src/App.tsx)
2. Add an `<EffectExplainer>` card (collapsible "What does this % mean?" — open by
   default on first load). Content VERBATIM (keep the structure; render the bands
   as a small labeled scale):
   - Heading: "What the % means"
   - "Each number is a **standardized effect size** — how far the average outcome
     shifts, in pooled standard-deviation units, not a probability. Negative =
     worse outcomes associated with more screen time."
   - A horizontal band scale: `<5% negligible · 5–12% small · 12–20% moderate ·
     >20% large` (color each band with the matrix severity colors).
   - "A real-life way to picture it: a **small** effect (~−8%) is roughly nudging
     a child from the middle of the pack (50th percentile) to about the 42nd on
     that outcome; a **moderate** effect (~−15%) to about the 30th. Group
     averages — not any one child's destiny."
   - Caveat line (muted): "These are **associations** pooled across observational
     studies — they don't prove screen time *causes* the outcome, and individual
     children vary widely."
3. Wire any place that shows a domain % (impact cards) to include a one-word band
   label (negligible/small/moderate/large) under the number, from a shared
   `effectBand(pct)` helper.

### C. Notable-studies showcase (src/App.tsx)
4. Add a `<NotableStudies>` section: for the currently-active domain filter (or
   all four if none selected), render `appData.notableStudies[domain]` as cards:
   bold title (link to `id`, opens new tab, ↗), a meta row (year · design chip ·
   `n=…` formatted with commas · citation chip), and the headline finding as a
   colored effect badge `−X% on {outcome} (95% CI lo–hi)`. Order matches the
   ranking. Caption: "The most-cited, large, full-text studies behind these
   domains — every number above traces back to studies like these."
5. Make each impact card / matrix cell that already opens provenance ALSO feel
   connected: when provenance opens, scroll to and highlight the panel as today
   (no change needed if it already does).

### D. Award-winning hero + guided walkthrough (src/App.tsx + src/index.css)
6. Replace the current plain header with a HERO band (full-width, above the grid):
   - Background: deep gradient `linear-gradient(135deg,#0f172a 0%,#1e293b 55%,#312e81 100%)`
     with a subtle radial glow overlay; rounded 20px; padding 48px (28px on narrow).
   - Eyebrow chip: "EVIDENCE SYNTHESIS · {meta.totalStudies} studies · {findings}
     findings" (compute findings count from cards or pass via meta).
   - H1 (clamp font 32–48px, weight 800, tight letter-spacing, white→slate
     gradient text): "How screen time tracks with child development".
   - Sub (slate-300, max-width 640): one honest sentence — "A living meta-analysis
     of {n} studies — pooled, quality-weighted, and traceable to source. Explore
     by age, screen time, and media type."
   - A row of 3–4 animated stat counters (studies / findings / studies-with-CI /
     years span) that count up on mount (CSS or a tiny requestAnimationFrame
     tween; respect `prefers-reduced-motion`).
   - Primary button "Take the tour" → starts the walkthrough (Task 7); secondary
     "View studies" → opens the panel.
   - Add tasteful CSS in `src/index.css`: the radial glow, a soft fade-in-up
     keyframe for hero children (staggered), and the counter styles. Keep it
     classy/minimal — no gaudy effects.
7. **Guided walkthrough**: a 4–5 step coach-mark overlay (dimmed backdrop + a
   positioned tooltip card with Next/Back/Skip and step dots). Steps point to:
   (1) the impact cards ("what the evidence shows per domain"), (2) the Evidence
   Filter ("slice by media type / significance"), (3) the Child Profile sliders
   ("your child's age & screen time → AAP risk; the medians don't move because
   the science shows no clean dose-response"), (4) the Dose × Age matrix
   ("anchored age × hours detail"), (5) Notable studies / provenance ("every
   number traces to real studies"). Implement with a `tourStep` state, a
   `ref` per target, scroll-into-view, and an overlay; persist "seen" in
   `localStorage` so it auto-opens only once. Honest copy, no hype.

### E. Verify
8. `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` green; report appData
   + bundle sizes (appData < ~1 MB, bundle < ~1.4 MB). `npm run dev` → curl
   localhost:5173 = 200. In the status file, list the notableStudies chosen per
   domain (title + n + effect) so the curation can be audited, and confirm the
   walkthrough persists via localStorage.

## Guardrails (DO NOT cross)
- Honesty: notable studies MUST use the quality filter in Task A — never raw
  sample-size (that surfaces miscoded/off-topic giants). The explainer copy is
  fixed verbatim — do not invent stronger real-life claims or causal language.
- Do NOT change any computed numbers, the pooling/grid/surface/trends math,
  `realStudies.json`, or the Gaming-fix (no runtime dose refits). This is
  presentation + one new precomputed `notableStudies` block.
- Keep ALL existing functionality and sections working (cards, evidence strip,
  bar, trends, dose matrix incl. measured/model-filled toggle, scatter, filters,
  sliders, risk readout, provenance panel).
- Single-file UI (src/App.tsx) + src/index.css only; no new npm packages, no UI
  framework. Respect `prefers-reduced-motion` for all animation.
- Do NOT run git commit / push.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-14-0852-hero-showcase-explainer-status.md
with this exact structure:

  # Deepcode Run Status — hero-showcase-explainer
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build; appData + bundle sizes; curl 200.
  - notableStudies chosen per domain (title · n · effect) for audit.
  - Confirm hero stat counters, walkthrough steps + localStorage persistence,
    explainer present.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
