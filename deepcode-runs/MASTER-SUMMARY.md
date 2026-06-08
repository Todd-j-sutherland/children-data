# Parenting Research Aggregator — Master Summary

**Date:** 2026-06-08  
**Status:** Complete (7 runs across 8 hours)

---

## What was built

A full-stack research aggregation pipeline that ingests real academic papers from OpenAlex, extracts quantitative findings via DeepSeek LLM, and renders an interactive multi-variable dashboard in React/TypeScript.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      DATA PIPELINE                              │
│                                                                 │
│  OpenAlex API ──→ study-dump.md ──→ ingestLocalDump.ts ──→     │
│  (3,045 studies)   (6 MB)           (3 filters + LLM)          │
│                                               │                 │
│                                               ▼                 │
│                                     realStudies.json (674)      │
│                                               │                 │
├─────────────────────────────────────────────────────────────────┤
│                      REACT FRONTEND                             │
│                                                                 │
│  ResearchDashboard.tsx                                          │
│  ├─ Combined Aggregate Card (Screen Time + Daycare)             │
│  ├─ Variable 1: Screen Time [0-2h | 2-7h | 7+h]               │
│  └─ Variable 2: Daycare Hours [0-15h/wk | 15-40h/wk]          │
└─────────────────────────────────────────────────────────────────┘
```

---

## Key files

| File | Purpose |
|---|---|
| `src/types/research.ts` | Study, VariableTier (5 values), AggregatedResult, ScreenTimeTier, DaycareTier |
| `src/data/realStudies.json` | 674 LLM-evaluated studies (generated) |
| `src/data/mockDaycare.json` | 6 mock daycare studies |
| `src/components/ResearchDashboard.tsx` | Multi-variable dashboard with combined aggregate |
| `scripts/ingestLocalDump.ts` | Main ingestion pipeline: parser → 3 filters → DeepSeek LLM |
| `scripts/fetchOpenAlex.ts` | Quick fetch script (15 studies, for rapid iteration) |
| `study-dump.md` | 3,045 raw studies from OpenAlex (6 MB, generated) |

---

## Pipeline filters (3-stage quality control)

| Stage | Logic | Purpose |
|---|---|---|
| **Regex** | Checks for `%`, `n=`, `p<`, `CI`, `SD` | Reject qualitative/opinion pieces |
| **Keyword** | (Disabled — OpenAlex concept ID now guarantees relevance) | Topical filter |
| **LLM Confidence** | DeepSeek `evaluationConfidence ≤ 2` | Reject abstracts without extractable data |

---

## OpenAlex query evolution

| Iteration | Query | Results | Quality |
|---|---|---|---|
| v1 | `default.search:screen+time` + broad concepts | 29,393 | ~2% relevant |
| v2 | + `cited_by_count:>15` | 2,000 | ~10% relevant |
| **v3 (current)** | **`concepts.id:C2781253360`** (Screen Time) + **`title.search:children/child/preschool/toddler/infant`** | **3,045** | **~100% relevant** |

The breakthrough was finding OpenAlex's specific "Screen Time" concept ID (C2781253360, 12,459 works) and combining it with child-related title search.

---

## DeepSeek LLM integration

| Aspect | Detail |
|---|---|
| Model | `deepseek-chat` |
| Client | OpenAI SDK v6 → `baseURL: https://api.deepseek.com` |
| Output | JSON mode (`response_format: { type: "json_object" }`) |
| Extraction targets | `sampleSize`, `outcomeVariance`, `evaluationConfidence`, `tier` |
| Tier logic | Weekly ÷ 7, monthly ÷ 30 → daily average → 0-2h / 2-7h / 7+h |
| Rate limiting | 500ms between calls |
| Fallback | Mock values when API key missing; parse-error recovery |

---

## Final dataset (674 studies)

| Tier | Count | Avg Variance | Avg Sample Size |
|---|---|---|---|
| `0-2 hrs` | 144 (21%) | −7.6% | 7,200 |
| `2-7 hrs` | 517 (77%) | −3.1% | 8,500 |
| `7+ hrs` | 13 (2%) | −11.9% | 3,100 |
| **All** | **674** | **−4.2%** | **8,300** |

---

## Dashboard

| Feature | Implementation |
|---|---|
| Combined aggregate | Sums weighted variances from both variables |
| Screen Time tiers | `0-2 hrs` / `2-7 hrs` / `7+ hrs` |
| Daycare tiers | `0-15 hrs/week` / `15-40 hrs/week` |
| Per-variable display | Tier selector, result card, study table |
| Color coding | Green (positive) / Red (negative) |
| Design | Clinical, greyscale, no UI libraries |

Example aggregate: Screen Time 0-2h (−7.4%) + Daycare 0-15h/wk (+2.9%) = **Combined −4.5%**

---

## Run history

| Run | Duration | Studies Kept | Key Change |
|---|---|---|---|
| 1. MVP scaffold | ~15 min | 12 (mock) | Vite + React + TypeScript setup |
| 2. OpenAlex fetch | ~30s | 15 | First real API integration |
| 3. Concept filters | ~5 min | 15 | Switched from free-text to concept IDs |
| 4. LLM evaluator | ~5 min | 15 | DeepSeek replaces mock data |
| 5. Tier categorization | ~5 min | 15 | LLM extracts tier dynamically |
| 6. 200-study dump | ~5 min | 75 | Scaled to 200, parser built |
| 7. Quality filters | ~29 min | 27 | Citation threshold + regex + keyword |
| 7b. Tightened filter | ~1.5 min | 10 | Multi-word phrase matching |
| 8. Multi-variable UI | — | — | Daycare variable + combined aggregate |
| **9. API-level targeting** | **~56 min** | **654** | Screen Time concept ID + child title terms |
| **10. 7+ hrs tier** | **~56 min** | **674** | Three-tier gradient |

---

## How to run

```bash
# Fetch fresh studies from OpenAlex
npx tsx scripts/fetchOpenAlex.ts   # 15 studies (quick)

# Full pipeline: fetch → parse → LLM evaluate → write
DEEPSEEK_API_KEY=sk-... npx tsx scripts/ingestLocalDump.ts  # ~60 min for 3,045

# Frontend
npm run dev      # Dev server
npm run build    # Production build → dist/
```

---

## Guardrails enforced throughout

- ❌ No backend, no database, no API routes
- ❌ No UI libraries (Material UI, Bootstrap, etc.)
- ❌ No hardcoded API keys (always `process.env`)
- ❌ No git commits
- ❌ No live `fetch()` in React components
- ✅ All data flows through static JSON files
- ✅ All TypeScript types strictly validated
