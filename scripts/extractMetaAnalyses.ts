/**
 * Extract Meta-Analysis Forest-Plot Rows — for the ~15 review studies in the
 * live corpus that have non-abstract full-text caches, extract the per-primary-study
 * effect sizes listed in the forest plot / results table.
 *
 * Usage:
 *   export DEEPSEEK_API_KEY=sk-...
 *   npx tsx scripts/extractMetaAnalyses.ts
 *
 * Output: src/data/metaFindings.json
 */

import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { mapPool, withRetry, shortId, createDeepseekClient } from './lib/pipeline.ts';
import {
  parseCache,
  truncateFulltext,
  validateDomain,
  validateEffectType,
  validateEffectDir,
  numOrNull,
  type HealthDomain,
} from './lib/extraction.ts';
import { effectToImpact } from '../src/lib/effectSize.ts';
import type { Study } from '../src/types/research.ts';
import type { EffectType, EffectDirection } from '../src/lib/effectSize.ts';

// ── Config ──

const CORPUS_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const FULLTEXT_DIR = resolve(import.meta.dirname, '../data/fulltext');
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/metaFindings.json');
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.CONCURRENCY) || 5));

// ── DeepSeek client ──

const deepseek = createDeepseekClient();

// ── Meta-analysis extraction prompt ──

const META_SYSTEM_PROMPT = `You are a meta-analysis data extractor. Read the provided full text of a systematic review / meta-analysis about screen media and child health/development outcomes. Extract the table of PRIMARY-STUDY results — the individual rows that would appear in a forest plot.

CRITICAL RULES:
- Extract ONLY rows that are explicitly printed in the paper. DO NOT FABRICATE or invent any data.
- For each included primary study, create a row.
- Also report the review's own POOLED summary effect as a separate row with studyLabel "POOLED".
- If a primary study reports multiple outcomes, include each as a separate row (distinguished by outcome label).
- For each row, report the NATIVE-scale effect (do not convert), its confidence interval, the sample size if reported, and a short outcome description.
- If a CI is not reported, set ciLow/ciHigh to null.
- If the paper has no extractable forest-plot / results table, return {"rows": []}.

Output ONLY a JSON object with this schema:
{
  "rows": [
    {
      "studyLabel": "<string, e.g. 'Smith 2020' or 'POOLED'>",
      "domain": "Cognitive" | "Behavioral" | "Sleep" | "Physical",
      "effectType": "percent" | "oddsRatio" | "cohensD" | "correlation" | "none",
      "effectValue": <number, always >= 0>,
      "effectDirection": "worse" | "better" | "none",
      "ciLow": <number | null>,
      "ciHigh": <number | null>,
      "sampleSize": <number, 0 if not reported>,
      "outcome": "<short phrase, 1-5 words>"
    }
  ]
}

DOMAIN GUIDE:
- Cognitive: literacy, vocabulary, executive function, attention, IQ, academic, language, school readiness, memory
- Behavioral: mood, aggression, hyperactivity, depression, anxiety, conduct, emotional problems, social skills, ADHD, eating disorders, suicidal ideation, externalizing, internalizing
- Sleep: sleep duration, sleep latency, circadian, bedtime, nighttime waking, sleep quality
- Physical: BMI, obesity, overweight, motor skills, physical activity, sedentary time, metabolic, cardiovascular, fitness

EFFECT TYPE GUIDE:
- "oddsRatio": OR, AOR, risk ratio. Give the ratio value (e.g., 1.5 or 0.7), always >= 0.
- "percent": percentage change, % increase/decrease. Give the absolute percentage (e.g., 13 for "13% increase").
- "cohensD": Cohen's d, standardized mean difference, Hedges' g. Always >= 0.
- "correlation": r, Pearson r, Spearman rho. Always >= 0.
- "none": qualitative statement only, no extractable number.

EFFECT DIRECTION:
- "worse": more screen time associated with WORSE outcome.
- "better": more screen time associated with BETTER outcome.
- "none": the study found no meaningful effect in either direction.

Only include rows that are actually printed in the review's results tables or forest plots. Do NOT invent data.`;

// ── LLM types ──

interface LLMMetaRow {
  studyLabel: string;
  domain: string;
  effectType: string;
  effectValue: number;
  effectDirection: string;
  ciLow: number | null;
  ciHigh: number | null;
  sampleSize: number;
  outcome: string;
}

interface LLMMetaResponse {
  rows: LLMMetaRow[];
}

// ── Validated row (output type) ──

interface MetaRow {
  studyLabel: string;
  domain: HealthDomain;
  effectType: EffectType;
  effectValue: number;
  effectDirection: EffectDirection;
  variance: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  sampleSize: number;
  outcome: string;
}

// ── Extract from a single review ──

async function extractMetaRows(text: string): Promise<MetaRow[]> {
  if (!deepseek) throw new Error('DEEPSEEK_API_KEY not set');
  if (!text.trim()) return [];

  const completion = await deepseek.chat.completions.create({
    model: 'deepseek-chat',
    messages: [
      { role: 'system', content: META_SYSTEM_PROMPT },
      { role: 'user', content: text },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  });

  const raw = completion.choices[0]?.message?.content ?? '{}';
  let parsed: LLMMetaResponse;
  try {
    parsed = JSON.parse(raw) as LLMMetaResponse;
  } catch {
    console.warn('  WARN: JSON parse failed, raw:', raw.slice(0, 200));
    return [];
  }

  if (!Array.isArray(parsed.rows)) return [];

  const rows: MetaRow[] = [];
  for (const r of parsed.rows) {
    const effectType = validateEffectType(r.effectType);
    const effectValue = typeof r.effectValue === 'number' ? Math.abs(r.effectValue) : 0;
    const effectDirection = validateEffectDir(r.effectDirection);

    rows.push({
      studyLabel: typeof r.studyLabel === 'string' ? r.studyLabel.trim() : 'unknown',
      domain: validateDomain(r.domain),
      effectType,
      effectValue,
      effectDirection,
      variance: effectToImpact({ effectType, effectValue, effectDirection }),
      ciLow: numOrNull(r.ciLow),
      ciHigh: numOrNull(r.ciHigh),
      sampleSize: typeof r.sampleSize === 'number' ? Math.max(0, Math.round(r.sampleSize)) : 0,
      outcome: typeof r.outcome === 'string' ? r.outcome.slice(0, 120).trim() : '',
    });
  }
  return rows;
}

// ── Overlap estimate helper ──

function estimateOverlap(
  rows: MetaRow[],
  liveTitles: string[],
  liveYears: { title: string; year: number }[],
): { overlapCount: number; overlappingLabels: string[] } {
  // Extract year from studyLabel (e.g. "Smith 2020" -> 2020)
  const yearPattern = /\b(19\d{2}|20\d{2})\b/;
  const overlapping: string[] = [];

  for (const row of rows) {
    if (row.studyLabel === 'POOLED') continue;
    const yearMatch = row.studyLabel.match(yearPattern);
    if (!yearMatch) continue;
    const year = parseInt(yearMatch[1], 10);

    // Check if year appears in any live corpus title or publicationYear
    const foundTitle = liveTitles.some((t) => t.includes(String(year)));
    const foundYear = liveYears.some((ly) => ly.year === year);

    if (foundTitle || foundYear) {
      overlapping.push(row.studyLabel);
    }
  }

  return { overlapCount: overlapping.length, overlappingLabels: overlapping };
}

// ── Main ──

async function main(): Promise<void> {
  if (!deepseek) {
    console.error('ERROR: DEEPSEEK_API_KEY not set.');
    console.error('Run: export DEEPSEEK_API_KEY=sk-...');
    process.exit(1);
  }

  // Load live corpus
  console.log(`Loading: ${CORPUS_PATH}`);
  const allStudies: Study[] = JSON.parse(
    readFileSync(CORPUS_PATH, 'utf-8'),
  ) as Study[];
  console.log(`Loaded ${allStudies.length} studies`);

  // Filter: review studies with non-abstract full-text cache
  const reviews = allStudies.filter((s) => {
    if (s.studyDesign !== 'review') return false;
    const sid = shortId(s.id);
    const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
    if (!existsSync(cachePath)) return false;
    const cache = parseCache(cachePath);
    return cache !== null && cache.meta.source !== 'abstract';
  });

  console.log(
    `Found ${reviews.length} review studies with non-abstract full-text cache.\n`,
  );

  if (reviews.length === 0) {
    writeFileSync(OUTPUT_PATH, JSON.stringify([], null, 2), 'utf-8');
    console.log(`Wrote empty array to ${OUTPUT_PATH}`);
    return;
  }

  // Build live corpus data for overlap estimate
  const liveTitles = allStudies.map((s) => s.title);
  const liveYears = allStudies.map((s) => ({
    title: s.title,
    year: s.publicationYear ?? 0,
  }));

  // Process reviews
  const startTime = Date.now();
  let totalRows = 0;
  let rowsWithCI = 0;
  const allResults: Array<{
    reviewId: string;
    reviewTitle: string;
    rows: MetaRow[];
  }> = [];

  const overlapLabels: string[] = [];

  await mapPool(reviews, CONCURRENCY, async (review) => {
    const sid = shortId(review.id);
    const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
    const cache = parseCache(cachePath);
    if (!cache) return;

    const body = truncateFulltext(cache.body);

    let rows: MetaRow[];
    try {
      rows = await withRetry(() => extractMetaRows(body));
    } catch (err) {
      console.warn(`  ERR ${sid}: ${(err as Error).message}`);
      return;
    }

    totalRows += rows.length;
    for (const r of rows) {
      if (r.ciLow !== null && r.ciHigh !== null) rowsWithCI++;
    }

    const { overlappingLabels } = estimateOverlap(rows, liveTitles, liveYears);
    overlapLabels.push(...overlappingLabels);

    allResults.push({
      reviewId: review.id,
      reviewTitle: review.title,
      rows,
    });

    console.log(
      `  ${review.title.slice(0, 60)}… → ${rows.length} rows (${overlappingLabels.length} potential overlaps)`,
    );
  });

  // Write output
  writeFileSync(OUTPUT_PATH, JSON.stringify(allResults, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\n=== Done in ${elapsed}s ===`);
  console.log(`  Reviews processed:   ${allResults.length}`);
  console.log(`  Total rows:          ${totalRows}`);
  console.log(`  Rows with CI:        ${rowsWithCI}`);
  console.log(
    `  Overlap estimate:    ${overlapLabels.length} rows may overlap with live corpus`,
  );
  if (overlapLabels.length > 0) {
    const unique = [...new Set(overlapLabels)];
    console.log(`    (${unique.length} unique study labels: ${unique.slice(0, 10).join(', ')}${unique.length > 10 ? '…' : ''})`);
  }
  console.log(`  Output:              ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
