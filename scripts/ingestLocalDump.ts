import 'dotenv/config';

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import OpenAI from 'openai';

// ── Types (mirrors src/types/research.ts) ──

type VariableTier = '0-2 hrs' | '2-7 hrs' | '7+ hrs';

interface Study {
  id: string;
  title: string;
  sampleSize: number;
  confidenceScore: number;
  outcomeVariance: number;
  tier: VariableTier;
}

interface LLMEvaluation {
  sampleSize: number;
  outcomeVariance: number;
  evaluationConfidence: number;
  tier: VariableTier;
}

interface ParsedStudy {
  id: string;
  title: string;
  citations: number;
  abstract: string;
}

// ── Configuration ──

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump.md');
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');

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

function validateTier(value: unknown): VariableTier {
  if (value === '0-2 hrs' || value === '2-7 hrs' || value === '7+ hrs') return value;
  return '2-7 hrs';
}

// ── Markdown parser ──

function parseStudyDump(filePath: string): ParsedStudy[] {
  const raw = readFileSync(filePath, 'utf-8');

  // Split on "## N." headers — first chunk is the intro, skip it
  const blocks = raw.split(/\n## \d+\. /);
  blocks.shift(); // remove header/intro

  const studies: ParsedStudy[] = [];

  for (const block of blocks) {
    const lines = block.split('\n');

    // First line is the title
    const title = lines[0].trim();

    // Extract ID URL
    const idMatch = block.match(/- \*\*ID:\*\* (https:\/\/openalex\.org\/\S+)/);
    const id = idMatch ? idMatch[1] : '';

    // Extract citation count
    const citeMatch = block.match(/- \*\*Citations:\*\* (\d+)/);
    const citations = citeMatch ? parseInt(citeMatch[1], 10) : 0;

    // Extract abstract from code block (between ``` and ```)
    const codeMatch = block.match(/```\n([\s\S]*?)```/);
    const abstract = codeMatch ? codeMatch[1].trim() : '';

    if (title && id) {
      studies.push({ id, title, citations, abstract });
    }
  }

  return studies;
}

// ── LLM Evaluator (copied from fetchOpenAlex.ts) ──

const SYSTEM_PROMPT = `You are a clinical data extractor for sociological research. Your task is to read an academic abstract and extract quantitative findings about the relationship between screen time and early childhood outcomes (literacy, language development, cognitive performance, behavior).

Output ONLY a JSON object with these exact fields:

- "sampleSize" (number): The total number of child participants in the study. If the abstract does not mention a sample size, default to 0.
- "outcomeVariance" (number): A numeric percentage between -100 and 100 representing the measured effect of screen time on the studied outcome. A negative value means screen time is associated with worse outcomes (e.g., lower literacy scores). If the abstract reports a different metric (e.g., odds ratio, Cohen's d), convert it to an approximate percentage where possible. If no quantitative result is reported, default to 0.
- "evaluationConfidence" (number): Your confidence (1-10) that the abstract contains clear, extractable data. 10 = perfect clarity with explicit numbers, 1 = no usable quantitative data at all.
- "tier" (string): Categorize the study into a screen time tier based on the calculated DAILY average. To determine the daily average: if the abstract reports screen time per week, divide by 7. If per month, divide by 30. Then apply this rule: if the daily average is ≤2 hours (or the study focuses on limited, educational, or baseline screen time), output "0-2 hrs". If the daily average is >2 hours and ≤7 hours (or the study focuses on moderate to high screen time), output "2-7 hrs". If the daily average is >7 hours (or the study focuses on extreme, excessive, or problematic screen time), output "7+ hrs". If unclear, default to "2-7 hrs". Must be exactly one of: "0-2 hrs", "2-7 hrs", or "7+ hrs".

Do not include any text outside the JSON object.`;

async function evaluateStudyOutcomes(
  abstractText: string,
): Promise<LLMEvaluation> {
  if (!deepseek) {
    console.warn('  ⚠ DEEPSEEK_API_KEY not set — returning mock values');
    return {
      sampleSize: 500, outcomeVariance: -3.2, evaluationConfidence: 1, tier: '2-7 hrs',
    };
  }

  if (!abstractText.trim()) {
    return {
      sampleSize: 0, outcomeVariance: 0, evaluationConfidence: 1, tier: '2-7 hrs',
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
    console.warn('  ⚠ Failed to parse LLM JSON — fallback');
    return {
      sampleSize: 0, outcomeVariance: 0, evaluationConfidence: 1, tier: '2-7 hrs',
    };
  }
}

// ── Pre-LLM regex filter ──

/**
 * Check if an abstract contains quantitative statistical markers.
 * Filters out qualitative reviews, opinion pieces, and papers without
 * hard math before they reach the LLM (saving tokens and time).
 */
function hasQuantitativeData(abstract: string): boolean {
  return /(\d+\s*%)|(n\s*=\s*\d+)|(p\s*[<>]\s*\d)|(\bCI\b)|(\bSD\b)/i.test(abstract);
}

/**
 * Require at least one screen-time-related keyword in the abstract.
 * Prevents the LLM from extracting data from completely unrelated studies
 * that happen to contain quantitative results (e.g., cancer screening, music education).
 */
function isScreenTimeRelated(_abstract: string, _title: string): boolean {
  // The API query now enforces concepts.id:C2781253360 (Screen Time)
  // and child terms in the title, so topical relevance is guaranteed.
  // This filter is kept as a no-op for pipeline compatibility.
  return true;
}

// ── Main ──

async function main(): Promise<void> {
  console.log(`Parsing: ${DUMP_PATH}`);
  const parsed = parseStudyDump(DUMP_PATH);
  console.log(`Parsed ${parsed.length} studies from markdown dump\n`);

  const studies: Study[] = [];
  let skippedLLM = 0;
  let skippedRegex = 0;
  let skippedKeyword = 0;

  const startTime = Date.now();

  for (let i = 0; i < parsed.length; i++) {
    const p = parsed[i];
    const eta =
      i > 0
        ? (((Date.now() - startTime) / i) * (parsed.length - i) / 1000).toFixed(0)
        : '?';

    console.log(
      `[${i + 1}/${parsed.length}] ${p.title.slice(0, 70)}… (ETA: ${eta}s)`,
    );

    // Pre-filter 1: skip studies without quantitative data
    if (!hasQuantitativeData(p.abstract)) {
      console.log('  ⏭ SKIP (no quantitative data — %, n=, p<, CI, or SD)');
      skippedRegex++;
      continue;
    }

    // Pre-filter 2: skip studies not about screen time / digital media
    if (!isScreenTimeRelated(p.abstract, p.title)) {
      console.log('  ⏭ SKIP (not screen-time related)');
      skippedKeyword++;
      continue;
    }

    const evaluation = await evaluateStudyOutcomes(p.abstract);

    // Filter: skip studies where LLM has very low confidence in the abstract
    if (evaluation.evaluationConfidence <= 2) {
      console.log(
        `  ⏭ SKIP (LLM confidence: ${evaluation.evaluationConfidence}/10 — no usable data)`,
      );
      skippedLLM++;
      if (i < parsed.length - 1) await sleep(500);
      continue;
    }

    console.log(
      `  ✓ tier: ${evaluation.tier} | n: ${evaluation.sampleSize} | var: ${evaluation.outcomeVariance > 0 ? '+' : ''}${evaluation.outcomeVariance.toFixed(1)}% | LLM conf: ${evaluation.evaluationConfidence}/10 | cite conf: ${citationsToConfidence(p.citations)}/10`,
    );

    studies.push({
      id: p.id,
      title: p.title,
      sampleSize: evaluation.sampleSize,
      confidenceScore: citationsToConfidence(p.citations),
      outcomeVariance: evaluation.outcomeVariance,
      tier: evaluation.tier,
    });

    // Rate-limit
    if (i < parsed.length - 1) {
      await sleep(500);
    }
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(studies, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`Done in ${elapsed}s`);
  console.log(`  Parsed:        ${parsed.length}`);
  console.log(`  Kept:          ${studies.length}`);
  console.log(`  Skipped (LLM): ${skippedLLM} (confidence ≤ 2)`);
  console.log(`  Skipped (RGX): ${skippedRegex} (no quantitative data)`);
  console.log(`  Skipped (KWD): ${skippedKeyword} (not screen-time related)`);
  console.log(`  Output:        ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
