import 'dotenv/config';

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  sleep,
  citationsToConfidence,
  hasQuantitativeData,
  createDeepseekClient,
} from './lib/pipeline.ts';

// Types

type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

/** Raw effect-size statistic the LLM extracts; converted to `variance` in code. */
type EffectType = 'percent' | 'oddsRatio' | 'cohensD' | 'correlation' | 'none';
type EffectDirection = 'worse' | 'better' | 'none';

interface Study {
  id: string;
  title: string;
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  /**
   * Signed percentage effect on the domain (negative = worse).
   * `null` means the study reported no usable quantitative result (drop from
   * charts). `0` means the study measured the outcome and found ~no effect
   * (keep — a genuine null finding).
   */
  variance: number | null;
  citationScore: number;
  evaluationConfidence: number;
}

interface LLMEvaluation {
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  /** Raw statistic type + magnitude + direction, converted deterministically below. */
  effectType: EffectType;
  effectValue: number;
  effectDirection: EffectDirection;
  evaluationConfidence: number;
}

interface ParsedStudy {
  id: string;
  title: string;
  citations: number;
  abstract: string;
}

// Configuration

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump.md');
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');

// DeepSeek client

const deepseek = createDeepseekClient();

// Helpers

function validateDomain(value: unknown): HealthDomain {
  if (value === 'Cognitive' || value === 'Behavioral' || value === 'Sleep' || value === 'Physical') return value;
  return 'Cognitive';
}

// Markdown parser

function parseStudyDump(filePath: string): ParsedStudy[] {
  const raw = readFileSync(filePath, 'utf-8');
  const blocks = raw.split(/\n## \d+\. /);
  blocks.shift();

  const studies: ParsedStudy[] = [];
  for (const block of blocks) {
    const title = block.split('\n')[0].trim();
    const idMatch = block.match(/- \*\*ID:\*\* (https:\/\/openalex\.org\/\S+)/);
    const id = idMatch ? idMatch[1] : '';
    const citeMatch = block.match(/- \*\*Citations:\*\* (\d+)/);
    const citations = citeMatch ? parseInt(citeMatch[1], 10) : 0;
    const codeMatch = block.match(/```\n([\s\S]*?)```/);
    const abstract = codeMatch ? codeMatch[1].trim() : '';
    if (title && id) studies.push({ id, title, citations, abstract });
  }
  return studies;
}

// LLM Evaluator

const SYSTEM_PROMPT = `You are a pediatric clinical data extractor. Read the academic abstract and extract precise metrics about screen time effects on children.

Output ONLY a JSON object with these exact fields:

- "meanAge" (number): The average age of child participants in years. If the abstract gives a range (e.g., 3-5 years), use the midpoint (4). Default to 0 if no age is reported.
- "dailyHours" (number): The exact daily screen time evaluated, in hours. If the abstract reports per week, divide by 7. If per month, divide by 30. Default to 0 if not reported.
- "domain" (string): The PRIMARY health domain affected. Must be exactly one of:
    "Cognitive" — literacy, vocabulary, executive function, attention, IQ, academic performance, language.
    "Behavioral" — mood, aggression, hyperactivity, emotional dysregulation, social withdrawal, conduct.
    "Sleep" — sleep duration, latency, circadian rhythms, bedtime resistance, nighttime waking.
    "Physical" — BMI, obesity, motor skills, physical activity, sedentary behavior, musculoskeletal.
- "effectType" (string): The TYPE of the primary effect statistic reported. Must be exactly one of:
    "percent" — a percentage change / relative risk reduction stated directly as a %.
    "oddsRatio" — an odds ratio or relative risk (e.g., OR = 1.8).
    "cohensD" — a standardized mean difference (Cohen's d / Hedges' g).
    "correlation" — a correlation coefficient r (between -1 and 1).
    "none" — the abstract reports NO usable quantitative effect size. Use this for purely
      qualitative/review papers, OR when the study measured the outcome but no number is given.
- "effectValue" (number): The raw magnitude of that statistic, as reported (always >= 0).
    For "percent" give the percentage (e.g., 12). For "oddsRatio" give the ratio (e.g., 1.8 or 0.6).
    For "cohensD" give |d| (e.g., 0.4). For "correlation" give |r| (e.g., 0.3). For "none" give 0.
- "effectDirection" (string): Does MORE screen time make this domain WORSE or BETTER? Must be one of:
    "worse" — more screen time is associated with worse outcomes (the usual case).
    "better" — more screen time is associated with better outcomes.
    "none" — the study explicitly found no significant association (a genuine null result),
      OR effectType is "none". Do NOT default to "worse" when unsure — use "none".
- "evaluationConfidence" (number): 1-10. 10 = explicit numbers clearly stated. 1 = no usable data.

Do not convert between statistic types yourself — report the raw number and its type; the
calling code performs the conversion. Do not include any text outside the JSON object.`;

function validateEffectType(value: unknown): EffectType {
  return value === 'percent' || value === 'oddsRatio' || value === 'cohensD' ||
    value === 'correlation' || value === 'none'
    ? value
    : 'none';
}

function validateEffectDirection(value: unknown): EffectDirection {
  return value === 'worse' || value === 'better' ? value : 'none';
}

/**
 * Deterministically convert a raw effect statistic into a signed percentage
 * effect (negative = worse). Returns `null` when there is no usable result, so
 * downstream code can distinguish "no data" from a genuine zero effect.
 *
 * The magnitude formulas are deliberately fixed (not LLM-judged) so identical
 * statistics always map to identical percentages:
 *   percent      -> the percentage itself
 *   correlation  -> |r| * 100
 *   cohensD      -> |d| * 30   (d≈0.2→6%, 0.5→15%, 0.8→24%)
 *   oddsRatio    -> |OR - 1| * 100, capped at 100
 */
function effectToVariance(e: LLMEvaluation): number | null {
  if (e.effectType === 'none') return null;

  let magnitude: number;
  switch (e.effectType) {
    case 'percent': magnitude = Math.abs(e.effectValue); break;
    case 'correlation': magnitude = Math.abs(e.effectValue) * 100; break;
    case 'cohensD': magnitude = Math.abs(e.effectValue) * 30; break;
    case 'oddsRatio': magnitude = Math.abs(e.effectValue - 1) * 100; break;
  }
  magnitude = Math.min(100, magnitude);

  const sign = e.effectDirection === 'worse' ? -1 : e.effectDirection === 'better' ? 1 : 0;
  return Math.min(100, Math.max(-100, sign * magnitude));
}

const EMPTY_EVAL: LLMEvaluation = {
  meanAge: 0, dailyHours: 0, domain: 'Cognitive',
  effectType: 'none', effectValue: 0, effectDirection: 'none', evaluationConfidence: 1,
};

async function evaluateStudyOutcomes(
  abstractText: string,
): Promise<LLMEvaluation> {
  if (!deepseek) {
    console.warn('  WARN: DEEPSEEK_API_KEY not set - returning mock values');
    return { ...EMPTY_EVAL };
  }

  if (!abstractText.trim()) {
    return { ...EMPTY_EVAL };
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
      meanAge: Math.max(0, Math.min(18, typeof parsed.meanAge === 'number' ? parsed.meanAge : 0)),
      dailyHours: Math.max(0, Math.min(24, typeof parsed.dailyHours === 'number' ? parsed.dailyHours : 0)),
      domain: validateDomain(parsed.domain),
      effectType: validateEffectType(parsed.effectType),
      effectValue: typeof parsed.effectValue === 'number' ? Math.abs(parsed.effectValue) : 0,
      effectDirection: validateEffectDirection(parsed.effectDirection),
      evaluationConfidence:
        typeof parsed.evaluationConfidence === 'number'
          ? Math.min(10, Math.max(1, Math.round(parsed.evaluationConfidence)))
          : 5,
    };
  } catch {
    console.warn('  WARN: Failed to parse LLM JSON - fallback');
    return { ...EMPTY_EVAL };
  }
}

// Main

async function main(): Promise<void> {
  console.log(`Parsing: ${DUMP_PATH}`);
  const parsed = parseStudyDump(DUMP_PATH);
  console.log(`Parsed ${parsed.length} studies from markdown dump\n`);

  const studies: Study[] = [];
  let skippedLLM = 0;
  let skippedRegex = 0;
  const startTime = Date.now();

  for (let i = 0; i < parsed.length; i++) {
    const p = parsed[i];
    const eta =
      i > 0
        ? (((Date.now() - startTime) / i) * (parsed.length - i) / 1000).toFixed(0)
        : '?';

    console.log(`[${i + 1}/${parsed.length}] ${p.title.slice(0, 70)} (ETA: ${eta}s)`);

    if (!hasQuantitativeData(p.abstract)) {
      console.log('  SKIP (no quantitative data)');
      skippedRegex++;
      continue;
    }

    const evaluation = await evaluateStudyOutcomes(p.abstract);

    if (evaluation.evaluationConfidence <= 2) {
      console.log(`  SKIP (LLM confidence: ${evaluation.evaluationConfidence}/10)`);
      skippedLLM++;
      if (i < parsed.length - 1) await sleep(500);
      continue;
    }

    const variance = effectToVariance(evaluation);
    const varianceLabel =
      variance === null
        ? 'n/a (no usable result)'
        : `${variance > 0 ? '+' : ''}${variance.toFixed(1)}%`;

    console.log(
      `  KEEP | age: ${evaluation.meanAge.toFixed(1)}y | ${evaluation.dailyHours.toFixed(1)}h/day | domain: ${evaluation.domain} | ${evaluation.effectType} -> variance: ${varianceLabel} | LLM conf: ${evaluation.evaluationConfidence}/10 | cite: ${citationsToConfidence(p.citations)}/10`,
    );

    studies.push({
      id: p.id,
      title: p.title,
      meanAge: evaluation.meanAge,
      dailyHours: evaluation.dailyHours,
      domain: evaluation.domain,
      variance,
      citationScore: citationsToConfidence(p.citations),
      evaluationConfidence: evaluation.evaluationConfidence,
    });

    if (i < parsed.length - 1) await sleep(500);
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(studies, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\nDone in ${elapsed}s`);
  console.log(`  Parsed:        ${parsed.length}`);
  console.log(`  Kept:          ${studies.length}`);
  console.log(`  Skipped (LLM): ${skippedLLM} (confidence <= 2)`);
  console.log(`  Skipped (RGX): ${skippedRegex} (no quantitative data)`);
  console.log(`  Output:        ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
