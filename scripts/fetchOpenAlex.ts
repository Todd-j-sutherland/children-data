import 'dotenv/config';

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import OpenAI from 'openai';

// ── Types (mirrors src/types/research.ts for standalone execution) ──

type VariableTier = '0-2 hrs' | '2-7 hrs' | '7+ hrs';

interface Study {
  id: string;
  title: string;
  sampleSize: number;
  confidenceScore: number;
  outcomeVariance: number;
  tier: VariableTier;
}

// ── OpenAlex API response shapes (partial) ──

interface OpenAlexWork {
  id: string;
  title: string;
  cited_by_count: number;
  abstract_inverted_index: Record<string, number[]> | null;
}

interface OpenAlexResponse {
  results: OpenAlexWork[];
}

// ── Configuration ──

const API_URL =
  'https://api.openalex.org/works?filter=concepts.id:C138815147|C2777267654,default.search:screen+time,has_abstract:true&per-page=15';
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');

// ── DeepSeek client (OpenAI-compatible) ──

const deepseek = process.env.DEEPSEEK_API_KEY
  ? new OpenAI({
      baseURL: 'https://api.deepseek.com',
      apiKey: process.env.DEEPSEEK_API_KEY,
    })
  : null;

// ── Helpers ──

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reconstruct a readable abstract string from OpenAlex's inverted index format.
 *
 * OpenAlex returns abstracts as `abstract_inverted_index` — an object mapping
 * each lowercase word to an array of integer positions. This function rebuilds
 * the original text by sorting all word-position pairs and joining them.
 *
 * @example
 *   reconstructAbstract({ "screen": [0], "time": [1], "affects": [2] })
 *   // => "screen time affects"
 */
function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null,
): string {
  if (!invertedIndex) return '';

  const entries: [number, string][] = [];

  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      entries.push([pos, word]);
    }
  }

  entries.sort((a, b) => a[0] - b[0]);

  return entries.map(([, word]) => word).join(' ');
}

// ── LLM Evaluator ──

interface LLMEvaluation {
  sampleSize: number;
  outcomeVariance: number;
  evaluationConfidence: number;
  tier: VariableTier;
}

const SYSTEM_PROMPT = `You are a clinical data extractor for sociological research. Your task is to read an academic abstract and extract quantitative findings about the relationship between screen time and early childhood outcomes (literacy, language development, cognitive performance, behavior).

Output ONLY a JSON object with these exact fields:

- "sampleSize" (number): The total number of child participants in the study. If the abstract does not mention a sample size, default to 0.
- "outcomeVariance" (number): A numeric percentage between -100 and 100 representing the measured effect of screen time on the studied outcome. A negative value means screen time is associated with worse outcomes (e.g., lower literacy scores). If the abstract reports a different metric (e.g., odds ratio, Cohen's d), convert it to an approximate percentage where possible. If no quantitative result is reported, default to 0.
- "evaluationConfidence" (number): Your confidence (1-10) that the abstract contains clear, extractable data. 10 = perfect clarity with explicit numbers, 1 = no usable quantitative data at all.
- "tier" (string): Categorize the primary finding into a screen time tier based on daily average (weekly ÷ 7, monthly ÷ 30). ≤2 hrs → "0-2 hrs". >2 hrs and ≤7 hrs → "2-7 hrs". >7 hrs → "7+ hrs". If unclear, default to "2-7 hrs". Must be exactly one of: "0-2 hrs", "2-7 hrs", or "7+ hrs".

Do not include any text outside the JSON object.`;

function validateTier(value: unknown): VariableTier {
  if (value === '0-2 hrs' || value === '2-7 hrs' || value === '7+ hrs') return value;
  return '2-7 hrs'; // safe default per system prompt instructions
}

/**
 * Evaluate study outcomes by sending the abstract to DeepSeek for extraction.
 *
 * Uses the `deepseek-chat` model with JSON mode enabled to guarantee
 * structured output. The system prompt instructs the model to extract
 * sample size, outcome variance, evaluation confidence, and tier categorization.
 *
 * @param abstractText - The reconstructed plain-text abstract of the paper.
 * @returns LLM-extracted { sampleSize, outcomeVariance, evaluationConfidence, tier }.
 */
async function evaluateStudyOutcomes(
  abstractText: string,
): Promise<LLMEvaluation> {
  if (!deepseek) {
    console.warn('  ⚠ DEEPSEEK_API_KEY not set — returning mock values');
    return {
      sampleSize: 500,
      outcomeVariance: -3.2,
      evaluationConfidence: 1,
      tier: '2-7 hrs',
    };
  }

  if (!abstractText.trim()) {
    return {
      sampleSize: 0,
      outcomeVariance: 0,
      evaluationConfidence: 1,
      tier: '2-7 hrs',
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

    const sampleSize =
      typeof parsed.sampleSize === 'number' ? parsed.sampleSize : 0;
    const outcomeVariance =
      typeof parsed.outcomeVariance === 'number' ? parsed.outcomeVariance : 0;
    const evaluationConfidence =
      typeof parsed.evaluationConfidence === 'number'
        ? Math.min(10, Math.max(1, Math.round(parsed.evaluationConfidence)))
        : 5;
    const tier = validateTier(parsed.tier);

    return {
      sampleSize: Math.max(0, Math.round(sampleSize)),
      outcomeVariance: Math.min(100, Math.max(-100, outcomeVariance)),
      evaluationConfidence,
      tier,
    };
  } catch {
    console.warn('  ⚠ Failed to parse LLM JSON response — returning fallback');
    return {
      sampleSize: 0,
      outcomeVariance: 0,
      evaluationConfidence: 1,
      tier: '2-7 hrs',
    };
  }
}

// ── Main ──

async function main(): Promise<void> {
  console.log(`Fetching: ${API_URL}`);

  const response = await fetch(API_URL);

  if (!response.ok) {
    throw new Error(
      `OpenAlex API returned HTTP ${response.status}: ${response.statusText}`,
    );
  }

  const data: OpenAlexResponse = await response.json();

  console.log(
    `Received ${data.results.length} works (HTTP ${response.status})`,
  );

  const studies: Study[] = [];

  for (let i = 0; i < data.results.length; i++) {
    const work = data.results[i];
    const abstractText = reconstructAbstract(work.abstract_inverted_index);
    const evaluation = await evaluateStudyOutcomes(abstractText);

    const abstractPreview = abstractText
      ? abstractText.slice(0, 100) + (abstractText.length > 100 ? '…' : '')
      : '(no abstract)';

    console.log(
      `  [${i + 1}/${data.results.length}] ${work.title.slice(0, 60)}…`,
    );
    console.log(`      abstract: ${abstractPreview}`);
    console.log(
      `      LLM → tier: ${evaluation.tier} | sampleSize: ${evaluation.sampleSize} | outcomeVariance: ${evaluation.outcomeVariance > 0 ? '+' : ''}${evaluation.outcomeVariance.toFixed(1)}% | confidence: ${evaluation.evaluationConfidence}/10`,
    );

    studies.push({
      id: work.id,
      title: work.title,
      sampleSize: evaluation.sampleSize,
      confidenceScore: evaluation.evaluationConfidence,
      outcomeVariance: evaluation.outcomeVariance,
      tier: evaluation.tier,
    });

    // Rate-limit: 500ms delay between API calls
    if (i < data.results.length - 1) {
      await sleep(500);
    }
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(studies, null, 2), 'utf-8');

  console.log(`\nWrote ${studies.length} studies to ${OUTPUT_PATH}`);

  // Print a quick summary
  for (const s of studies) {
    console.log(
      `  [${s.tier}] ${s.title.slice(0, 70)}… | confidence: ${s.confidenceScore}/10 | variance: ${s.outcomeVariance > 0 ? '+' : ''}${s.outcomeVariance.toFixed(1)}%`,
    );
  }

  // Log citation counts for transparency
  console.log('\nCitation counts:');
  data.results.forEach((w) => {
    console.log(`  ${w.cited_by_count.toString().padStart(4)} — ${w.title.slice(0, 80)}`);
  });
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
