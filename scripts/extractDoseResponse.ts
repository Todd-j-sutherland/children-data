/**
 * Extract per-hour dose-response effects from screen-time papers.
 *
 * Reads study-dump-dose-response.md (464 papers), sends each abstract to
 * DeepSeek with a prompt designed to capture per-unit effects, and writes
 * structured JSON to src/data/doseResponseStudies.json.
 *
 * Usage:
 *   export DEEPSEEK_API_KEY=sk-...
 *   npx tsx scripts/extractDoseResponse.ts
 *
 * Env:
 *   CONCURRENCY (default 5) — parallel DeepSeek requests
 */

import 'dotenv/config';

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sleep, citationsToConfidence, hasQuantitativeData, createDeepseekClient } from './lib/pipeline.ts';
import { effectToImpact, type EffectType, type EffectDirection } from '../src/lib/effectSize.ts';
import type { StudyDesign, Significance, ContentType } from '../src/types/research.ts';

// ── Types ──

type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

interface LLMEvaluation {
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  effectType: EffectType;
  effectValue: number;
  effectDirection: EffectDirection;
  sampleSize: number;
  studyDesign: StudyDesign;
  significance: Significance;
  ciLow: number | null;
  ciHigh: number | null;
  contentType: ContentType;
  ageMin: number;
  ageMax: number;
  evaluationConfidence: number;
  /** NEW: per-unit (per-hour) effect, if the abstract reports one. */
  perHourEffect: number | null;
  perHourEffectType: 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange';
  perHourEffectUnit: string;
}

interface DoseResponseStudy {
  id: string;
  title: string;
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  variance: number | null;
  effectType: EffectType;
  effectValue: number;
  effectDirection: EffectDirection;
  sampleSize: number;
  studyDesign: StudyDesign;
  significance: Significance;
  ciLow: number | null;
  ciHigh: number | null;
  contentType: ContentType;
  ageMin: number;
  ageMax: number;
  publicationYear: number;
  citationScore: number;
  evaluationConfidence: number;
  /** Per-hour effect size (null if not a per-unit study). */
  perHourEffect: number | null;
  /** Type of the per-hour statistic. */
  perHourEffectType: 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange';
  /** Natural-language description of the per-hour unit (e.g. "BMI points", "minutes of sleep"). */
  perHourEffectUnit: string;
}

interface ParsedStudy {
  id: string;
  title: string;
  citations: number;
  abstract: string;
  year: number | null;
}

// ── Config ──

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump-dose-response.md');
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/doseResponseStudies.json');
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY) || 5);

// ── DeepSeek ──

const deepseek = createDeepseekClient();

// ── System prompt ──

const SYSTEM_PROMPT = `You are a pediatric clinical data extractor specializing in dose-response studies. Read the academic abstract and extract precise metrics about screen time effects on children.

CRITICAL: Many of these abstracts report PER-HOUR effects (e.g., "each additional hour of screen time was associated with X"). You MUST capture both the overall effect AND the per-hour effect when reported.

Output ONLY a JSON object with these exact fields:

- "meanAge" (number): The average age of child participants in years. Use midpoint for ranges. Default 0.
- "dailyHours" (number): The daily screen time evaluated, in hours (÷7 for weekly, ÷30 for monthly). Default 0.
- "domain" (string): PRIMARY health domain. One of: "Cognitive", "Behavioral", "Sleep", "Physical".
  - Cognitive: literacy, vocabulary, executive function, attention, IQ, academic, language.
  - Behavioral: mood, aggression, hyperactivity, depression, anxiety, conduct, emotional, social, ADHD, eating disorders, suicidal.
  - Sleep: sleep duration, latency, circadian, bedtime, nighttime waking.
  - Physical: BMI, obesity, motor skills, physical activity, sedentary, metabolic, cardiovascular.
- "effectType" (string): TYPE of primary effect. One of: "percent", "oddsRatio", "cohensD", "correlation", "none".
- "effectValue" (number): Raw magnitude (always >= 0). For oddsRatio give the ratio (e.g. 1.8 or 0.6). For none give 0.
- "effectDirection" (string): "worse" (more screen = worse), "better" (more screen = better), or "none" (null finding).
- "sampleSize" (number): Child participants. Default 0.
- "studyDesign" (string): "rct", "cohort", "crossSectional", "caseControl", "review", "other".
- "significance" (string): "significant", "notSignificant", "unclear".
- "ciLow" (number or null): Lower CI bound on NATIVE scale. null if not reported.
- "ciHigh" (number or null): Upper CI bound. null if not reported.
- "contentType" (string): "tv", "tablet", "mobile", "computer", "gaming", "educational", "mixed", "unspecified".
- "ageMin" (number): Youngest age. Default 0.
- "ageMax" (number): Oldest age. Default 0.
- "evaluationConfidence" (number): 1-10. 10 = explicit numbers clearly stated.

- "perHourEffect" (number or null): If the abstract reports a PER-ADDITIONAL-HOUR effect (e.g. "each hour of TV increased risk by X%", "per additional hour, OR = Y", "β = Z per hour"), extract the EFFECT SIZE on its NATIVE scale. This is the SLOPE — how much the outcome changes per one additional hour. If the study reports: "each additional hour → OR 1.09", set perHourEffect = 1.09 and perHourEffectType = "oddsRatio". If "each hour → 0.09 BMI increase", set perHourEffect = 0.09 and perHourEffectType = "unitChange". If "each hour → β = -0.03", set perHourEffect = -0.03 and perHourEffectType = "beta". If "each hour → 13% increase", set perHourEffect = 13 and perHourEffectType = "percent". IMPORTANT: keep the sign — negative means the outcome gets WORSE per hour (e.g., β = -0.03 for cognitive scores), positive means it improves. null if no per-hour effect is reported. DO NOT fabricate — only extract if the abstract explicitly states a per-unit effect.

- "perHourEffectType" (string): The STATISTIC TYPE of perHourEffect. One of: "none", "oddsRatio", "percent", "beta", "unitChange". Use "unitChange" for raw-unit slopes (BMI points, minutes, score points). Use "none" if perHourEffect is null.

- "perHourEffectUnit" (string): A SHORT natural-language description of what the per-hour effect is measured in. Examples: "BMI points", "minutes of sleep", "odds ratio", "% risk", "standardized β", "communication SMD points". Empty string if no per-hour effect.

Do not convert between types — report raw numbers. Do not include text outside the JSON object.`;

// ── Validation ──

function validateDomain(v: unknown): HealthDomain {
  return v === 'Cognitive' || v === 'Behavioral' || v === 'Sleep' || v === 'Physical' ? v : 'Cognitive';
}
function validateEffectType(v: unknown): EffectType {
  return v === 'percent' || v === 'oddsRatio' || v === 'cohensD' || v === 'correlation' || v === 'none' ? v : 'none';
}
function validateEffectDir(v: unknown): EffectDirection {
  return v === 'worse' || v === 'better' ? v : 'none';
}
const DESIGNS: StudyDesign[] = ['rct', 'cohort', 'crossSectional', 'caseControl', 'review', 'other'];
function validateDesign(v: unknown): StudyDesign {
  return DESIGNS.includes(v as StudyDesign) ? (v as StudyDesign) : 'other';
}
function validateSig(v: unknown): Significance {
  return v === 'significant' || v === 'notSignificant' ? v : 'unclear';
}
const CTYPES: ContentType[] = ['tv', 'tablet', 'mobile', 'computer', 'gaming', 'educational', 'mixed', 'unspecified'];
function validateContentType(v: unknown): ContentType {
  return CTYPES.includes(v as ContentType) ? (v as ContentType) : 'unspecified';
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function validatePerHourType(v: unknown): 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange' {
  const types = ['none', 'oddsRatio', 'percent', 'beta', 'unitChange'];
  return typeof v === 'string' && types.includes(v) ? v as any : 'none';
}

// ── Markdown parser ──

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
    const yearMatch = block.match(/- \*\*Year:\*\* (\d+)/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : null;
    const codeMatch = block.match(/```\n([\s\S]*?)```/);
    const abstract = codeMatch ? codeMatch[1].trim() : '';
    if (title && id) studies.push({ id, title, citations, abstract, year });
  }
  return studies;
}

// ── LLM call ──

async function evaluateStudy(abstract: string): Promise<LLMEvaluation> {
  if (!deepseek) throw new Error('DEEPSEEK_API_KEY not set');
  if (!abstract.trim()) throw new Error('Empty abstract');

  const completion = await deepseek.chat.completions.create({
    model: 'deepseek-chat',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: abstract },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  });

  const raw = completion.choices[0]?.message?.content ?? '{}';
  const parsed = JSON.parse(raw) as Record<string, unknown>;

  return {
    meanAge: Math.max(0, Math.min(18, typeof parsed.meanAge === 'number' ? parsed.meanAge : 0)),
    dailyHours: Math.max(0, Math.min(24, typeof parsed.dailyHours === 'number' ? parsed.dailyHours : 0)),
    domain: validateDomain(parsed.domain),
    effectType: validateEffectType(parsed.effectType),
    effectValue: typeof parsed.effectValue === 'number' ? Math.abs(parsed.effectValue) : 0,
    effectDirection: validateEffectDir(parsed.effectDirection),
    sampleSize: typeof parsed.sampleSize === 'number' ? Math.max(0, Math.round(parsed.sampleSize)) : 0,
    studyDesign: validateDesign(parsed.studyDesign),
    significance: validateSig(parsed.significance),
    ciLow: numOrNull(parsed.ciLow),
    ciHigh: numOrNull(parsed.ciHigh),
    contentType: validateContentType(parsed.contentType),
    ageMin: typeof parsed.ageMin === 'number' ? Math.max(0, Math.min(18, parsed.ageMin)) : 0,
    ageMax: typeof parsed.ageMax === 'number' ? Math.max(0, Math.min(18, parsed.ageMax)) : 0,
    evaluationConfidence:
      typeof parsed.evaluationConfidence === 'number'
        ? Math.min(10, Math.max(1, Math.round(parsed.evaluationConfidence)))
        : 5,
    perHourEffect: numOrNull(parsed.perHourEffect),
    perHourEffectType: validatePerHourType(parsed.perHourEffectType),
    perHourEffectUnit: typeof parsed.perHourEffectUnit === 'string' ? parsed.perHourEffectUnit.slice(0, 80) : '',
  };
}

async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    try { return await fn(); } catch (err) {
      lastErr = err;
      if (attempt < tries - 1) await sleep(500 * 2 ** attempt);
    }
  }
  throw lastErr;
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function shortId(id: string): string {
  return id.split('/').pop() ?? id;
}

async function enrichYears(studies: DoseResponseStudy[]): Promise<void> {
  const yearById = new Map<string, number>();
  const ids = studies.map((s) => shortId(s.id));
  const CHUNK = 50;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const url = `https://api.openalex.org/works?filter=openalex_id:${chunk.join('|')}&select=id,publication_year&per_page=${CHUNK}`;
    try {
      const res = await withRetry(() => fetch(url));
      if (!res.ok) continue;
      const data = (await res.json()) as { results?: { id: string; publication_year: number }[] };
      for (const r of data.results ?? []) {
        if (typeof r.publication_year === 'number') yearById.set(shortId(r.id), r.publication_year);
      }
    } catch { /* skip */ }
    await sleep(150);
  }
  for (const s of studies) s.publicationYear = yearById.get(shortId(s.id)) ?? 0;
}

// ── Main ──

async function main(): Promise<void> {
  if (!deepseek) {
    console.error('ERROR: DEEPSEEK_API_KEY not set.');
    console.error('Run: export DEEPSEEK_API_KEY=sk-...');
    process.exit(1);
  }

  console.log(`Parsing: ${DUMP_PATH}`);
  const allParsed = parseStudyDump(DUMP_PATH);
  console.log(`Parsed ${allParsed.length} studies — processing with concurrency ${CONCURRENCY}\n`);

  const startTime = Date.now();
  let done = 0;
  let kept = 0;
  let perHourCount = 0;

  const results = await mapPool(allParsed, CONCURRENCY, async (p): Promise<DoseResponseStudy | null> => {
    let evaluation: LLMEvaluation;
    try {
      evaluation = await withRetry(() => evaluateStudy(p.abstract));
    } catch (err) {
      done++;
      console.log(`  ERR ${shortId(p.id)}: ${(err as Error).message}`);
      return null;
    }

    if (evaluation.evaluationConfidence <= 2) {
      done++;
      return null;
    }

    const study: DoseResponseStudy = {
      id: p.id,
      title: p.title,
      meanAge: evaluation.meanAge,
      dailyHours: evaluation.dailyHours,
      domain: evaluation.domain,
      variance: effectToImpact(evaluation),
      effectType: evaluation.effectType,
      effectValue: evaluation.effectValue,
      effectDirection: evaluation.effectDirection,
      sampleSize: evaluation.sampleSize,
      studyDesign: evaluation.studyDesign,
      significance: evaluation.significance,
      ciLow: evaluation.ciLow,
      ciHigh: evaluation.ciHigh,
      contentType: evaluation.contentType,
      ageMin: evaluation.ageMin,
      ageMax: evaluation.ageMax,
      publicationYear: p.year ?? 0,
      citationScore: citationsToConfidence(p.citations),
      evaluationConfidence: evaluation.evaluationConfidence,
      perHourEffect: evaluation.perHourEffect,
      perHourEffectType: evaluation.perHourEffectType,
      perHourEffectUnit: evaluation.perHourEffectUnit,
    };

    done++;
    kept++;
    if (study.perHourEffect !== null) perHourCount++;
    if (done % 10 === 0 || done === allParsed.length) {
      console.log(`  …${done}/${allParsed.length} (kept ${kept}, with per-hour: ${perHourCount})`);
    }
    return study;
  });

  const studies = results.filter((r): r is DoseResponseStudy => r !== null);

  console.log(`\nEnriching publication years…`);
  await enrichYears(studies);
  // Use enriched year if the parsed one was null
  for (const s of studies) {
    if (!s.publicationYear && s.publicationYear === 0) {
      // already set by enrichYears
    }
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(studies, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  const withPH = studies.filter((s) => s.perHourEffect !== null);
  console.log(`\nDone in ${elapsed}s`);
  console.log(`  Processed:  ${allParsed.length}`);
  console.log(`  Kept:       ${studies.length}`);
  console.log(`  With per-hour effect: ${withPH.length}`);

  // Show per-hour summary
  if (withPH.length > 0) {
    console.log(`\n=== PER-HOUR EFFECTS EXTRACTED ===`);
    for (const s of withPH.slice(0, 15)) {
      const unit = s.perHourEffectUnit ? ` ${s.perHourEffectUnit}` : '';
      console.log(`  ${s.domain.padEnd(12)} | ${s.perHourEffectType.padEnd(12)} | ${s.perHourEffect!.toFixed(3)}${unit} | "${s.title.slice(0, 70)}"`);
    }
  }

  console.log(`\nOutput: ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
