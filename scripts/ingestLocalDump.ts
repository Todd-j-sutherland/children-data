import 'dotenv/config';

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import OpenAI from 'openai';

// Types

type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

interface Study {
  id: string;
  title: string;
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  variance: number;
  confidenceScore: number;
  evaluationConfidence: number;
}

interface LLMEvaluation {
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  variance: number;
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

const deepseek = process.env.DEEPSEEK_API_KEY
  ? new OpenAI({
      baseURL: 'https://api.deepseek.com',
      apiKey: process.env.DEEPSEEK_API_KEY,
    })
  : null;

// Helpers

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
- "variance" (number): A percentage between -100 and 100. Negative = screen time harms this domain. Convert odds ratios and Cohen's d to approximate percentages. Default 0 if no quantitative result.
- "evaluationConfidence" (number): 1-10. 10 = explicit numbers clearly stated. 1 = no usable data.

Do not include any text outside the JSON object.`;

async function evaluateStudyOutcomes(
  abstractText: string,
): Promise<LLMEvaluation> {
  if (!deepseek) {
    console.warn('  WARN: DEEPSEEK_API_KEY not set - returning mock values');
    return { meanAge: 4, dailyHours: 2, domain: 'Cognitive', variance: -3, evaluationConfidence: 1 };
  }

  if (!abstractText.trim()) {
    return { meanAge: 0, dailyHours: 0, domain: 'Cognitive', variance: 0, evaluationConfidence: 1 };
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
      variance: Math.min(100, Math.max(-100, typeof parsed.variance === 'number' ? parsed.variance : 0)),
      evaluationConfidence:
        typeof parsed.evaluationConfidence === 'number'
          ? Math.min(10, Math.max(1, Math.round(parsed.evaluationConfidence)))
          : 5,
    };
  } catch {
    console.warn('  WARN: Failed to parse LLM JSON - fallback');
    return { meanAge: 0, dailyHours: 0, domain: 'Cognitive', variance: 0, evaluationConfidence: 1 };
  }
}

// Pre-LLM regex filter

function hasQuantitativeData(abstract: string): boolean {
  return /(\d+\s*%)|(n\s*=\s*\d+)|(p\s*[<>]\s*\d)|(\bCI\b)|(\bSD\b)/i.test(abstract);
}

function isScreenTimeRelated(_abstract: string, _title: string): boolean {
  return true; // API query guarantees relevance via concepts.id:C2781253360
}

// Main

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

    console.log(`[${i + 1}/${parsed.length}] ${p.title.slice(0, 70)} (ETA: ${eta}s)`);

    if (!hasQuantitativeData(p.abstract)) {
      console.log('  SKIP (no quantitative data)');
      skippedRegex++;
      continue;
    }

    if (!isScreenTimeRelated(p.abstract, p.title)) {
      console.log('  SKIP (not screen-time related)');
      skippedKeyword++;
      continue;
    }

    const evaluation = await evaluateStudyOutcomes(p.abstract);

    if (evaluation.evaluationConfidence <= 2) {
      console.log(`  SKIP (LLM confidence: ${evaluation.evaluationConfidence}/10)`);
      skippedLLM++;
      if (i < parsed.length - 1) await sleep(500);
      continue;
    }

    console.log(
      `  KEEP | age: ${evaluation.meanAge.toFixed(1)}y | ${evaluation.dailyHours.toFixed(1)}h/day | domain: ${evaluation.domain} | variance: ${evaluation.variance > 0 ? '+' : ''}${evaluation.variance.toFixed(1)}% | LLM conf: ${evaluation.evaluationConfidence}/10 | cite conf: ${citationsToConfidence(p.citations)}/10`,
    );

    studies.push({
      id: p.id,
      title: p.title,
      meanAge: evaluation.meanAge,
      dailyHours: evaluation.dailyHours,
      domain: evaluation.domain,
      variance: evaluation.variance,
      confidenceScore: citationsToConfidence(p.citations),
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
  console.log(`  Skipped (KWD): ${skippedKeyword} (not screen-time related)`);
  console.log(`  Output:        ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
