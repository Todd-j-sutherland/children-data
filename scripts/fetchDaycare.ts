import 'dotenv/config';

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import OpenAI from 'openai';

// ── Types ──

type DaycareTier = '0-15 hrs/week' | '15-40 hrs/week';

interface Study {
  id: string;
  title: string;
  sampleSize: number;
  confidenceScore: number;
  outcomeVariance: number;
  tier: DaycareTier;
}

interface LLMEvaluation {
  sampleSize: number;
  outcomeVariance: number;
  evaluationConfidence: number;
  tier: DaycareTier;
}

interface OpenAlexWork {
  id: string;
  title: string;
  cited_by_count: number;
  abstract_inverted_index: Record<string, number[]> | null;
}

// ── Configuration ──

const API_URL =
  'https://api.openalex.org/works?filter=concepts.id:C2777267654,title.search:daycare|childcare|child+care|day+care|center-based,has_abstract:true&per-page=200';
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/realDaycare.json');

// ── DeepSeek client ──

const deepseek = process.env.DEEPSEEK_API_KEY
  ? new OpenAI({
      baseURL: 'https://api.deepseek.com',
      apiKey: process.env.DEEPSEEK_API_KEY,
    })
  : null;

// ── Helpers ──

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function citationsToConfidence(citations: number): number {
  if (citations > 200) return 10;
  if (citations > 100) return 8;
  if (citations > 50) return 6;
  if (citations > 10) return 4;
  return 3;
}

function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null,
): string {
  if (!invertedIndex) return '';
  const entries: [number, string][] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) entries.push([pos, word]);
  }
  entries.sort((a, b) => a[0] - b[0]);
  return entries.map(([, w]) => w).join(' ');
}

function hasQuantitativeData(abstract: string): boolean {
  return /(\d+\s*%)|(n\s*=\s*\d+)|(p\s*[<>]\s*\d)|(\bCI\b)|(\bSD\b)/i.test(
    abstract,
  );
}

// ── LLM Evaluator ──

const SYSTEM_PROMPT = `You are a clinical data extractor for sociological research. Your task is to read an academic abstract about early childcare, daycare, nursery, or preschool attendance and extract quantitative findings about outcomes for children.

Output ONLY a JSON object with these exact fields:

- "sampleSize" (number): The total number of child participants in the study. If the abstract does not mention a sample size, default to 0.
- "outcomeVariance" (number): A numeric percentage between -100 and 100 representing the measured effect of daycare/childcare attendance on child outcomes (social skills, cognitive development, behavior, attachment). Positive means daycare is associated with better outcomes. Negative means daycare is associated with worse outcomes. If no quantitative result is reported, default to 0.
- "evaluationConfidence" (number): Your confidence (1-10) that the abstract contains clear, extractable data. 10 = perfect clarity with explicit numbers, 1 = no usable quantitative data at all.
- "tier" (string): Categorize based on hours of care per week. If the study examines part-time, low-hours, or baseline childcare (<15 hours per week), output "0-15 hrs/week". If it examines full-time, extensive, or >15 hours per week, output "15-40 hrs/week". Default to "15-40 hrs/week" if unclear. Must be exactly one of: "0-15 hrs/week" or "15-40 hrs/week".

Do not include any text outside the JSON object.`;

function validateTier(value: unknown): DaycareTier {
  if (value === '0-15 hrs/week' || value === '15-40 hrs/week') return value;
  return '15-40 hrs/week';
}

async function evaluateStudyOutcomes(
  abstractText: string,
): Promise<LLMEvaluation> {
  if (!deepseek) {
    return {
      sampleSize: 500, outcomeVariance: 0, evaluationConfidence: 1, tier: '15-40 hrs/week',
    };
  }
  if (!abstractText.trim()) {
    return {
      sampleSize: 0, outcomeVariance: 0, evaluationConfidence: 1, tier: '15-40 hrs/week',
    };
  }

  const completion = await deepseek.chat.completions.create({
    model: 'deepseek-chat',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: abstractText },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  });

  const raw = completion.choices[0]?.message?.content ?? '{}';

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      sampleSize: Math.max(
        0,
        Math.round(typeof parsed.sampleSize === 'number' ? parsed.sampleSize : 0),
      ),
      outcomeVariance: Math.min(
        100,
        Math.max(
          -100,
          typeof parsed.outcomeVariance === 'number' ? parsed.outcomeVariance : 0,
        ),
      ),
      evaluationConfidence:
        typeof parsed.evaluationConfidence === 'number'
          ? Math.min(10, Math.max(1, Math.round(parsed.evaluationConfidence)))
          : 5,
      tier: validateTier(parsed.tier),
    };
  } catch {
    return {
      sampleSize: 0, outcomeVariance: 0, evaluationConfidence: 1, tier: '15-40 hrs/week',
    };
  }
}

// ── Main ──

async function main(): Promise<void> {
  console.log('Fetching all pages...');
  let allWorks: OpenAlexWork[] = [];
  let page = 1;
  while (true) {
    const res = await fetch(API_URL + '&page=' + page);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allWorks = allWorks.concat(data.results);
    console.log(`  Page ${page}: ${data.results.length} (total: ${allWorks.length} of ${data.meta.count})`);
    if (data.results.length < 200) break;
    page++;
  }
  console.log('');

  const studies: Study[] = [];
  let skippedRegex = 0;
  let skippedLLM = 0;
  const startTime = Date.now();

  for (let i = 0; i < allWorks.length; i++) {
    const work = allWorks[i];
    const abstract = reconstructAbstract(work.abstract_inverted_index);
    const eta =
      i > 0
        ? (((Date.now() - startTime) / i) *
            (allWorks.length - i) /
            1000
          ).toFixed(0)
        : '?';

    console.log(
      `[${i + 1}/${allWorks.length}] ${work.title.slice(0, 70)}… (ETA: ${eta}s)`,
    );

    // Regex pre-filter
    if (!hasQuantitativeData(abstract)) {
      console.log('  ⏭ SKIP (no quantitative data)');
      skippedRegex++;
      continue;
    }

    const evaluation = await evaluateStudyOutcomes(abstract);

    if (evaluation.evaluationConfidence <= 2) {
      console.log(
        `  ⏭ SKIP (LLM confidence: ${evaluation.evaluationConfidence}/10)`,
      );
      skippedLLM++;
      if (i < allWorks.length - 1) await sleep(500);
      continue;
    }

    console.log(
      `  ✓ tier: ${evaluation.tier} | n: ${evaluation.sampleSize} | var: ${evaluation.outcomeVariance > 0 ? '+' : ''}${evaluation.outcomeVariance.toFixed(1)}% | conf: ${evaluation.evaluationConfidence}/10 | cite: ${citationsToConfidence(work.cited_by_count)}/10`,
    );

    studies.push({
      id: work.id,
      title: work.title,
      sampleSize: evaluation.sampleSize,
      confidenceScore: citationsToConfidence(work.cited_by_count),
      outcomeVariance: evaluation.outcomeVariance,
      tier: evaluation.tier,
    });

    if (i < allWorks.length - 1) await sleep(500);
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(studies, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\nDone in ${elapsed}s`);
  console.log(`  Fetched: ${allWorks.length}`);
  console.log(`  Kept:    ${studies.length}`);
  console.log(`  Skipped (RGX): ${skippedRegex}`);
  console.log(`  Skipped (LLM): ${skippedLLM}`);
  console.log(`  Output:  ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
