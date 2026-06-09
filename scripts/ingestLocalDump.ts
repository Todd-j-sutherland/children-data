import 'dotenv/config';

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  sleep,
  citationsToConfidence,
  hasQuantitativeData,
  createDeepseekClient,
} from './lib/pipeline.ts';
import {
  effectToImpact,
  type EffectType,
  type EffectDirection,
} from '../src/lib/effectSize.ts';
import type {
  StudyDesign,
  Significance,
  ContentType,
} from '../src/types/research.ts';

// Types

type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

interface Study {
  id: string;
  title: string;
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  /**
   * Signed percentage effect on the domain (negative = worse), computed from the
   * raw effect fields via `effectToImpact`. `null` = no usable quantitative
   * result (drop from charts). `0` = measured but ~no effect (genuine null).
   */
  variance: number | null;
  /** Raw extracted statistic, so the conversion can be re-tuned without re-ingesting. */
  effectType: EffectType;
  effectValue: number;
  effectDirection: EffectDirection;
  /** Participant sample size (0 if not reported). For quality weighting. */
  sampleSize: number;
  studyDesign: StudyDesign;
  significance: Significance;
  ciLow: number | null;
  ciHigh: number | null;
  contentType: ContentType;
  ageMin: number;
  ageMax: number;
  /** Filled in after extraction from OpenAlex (0 if unknown). */
  publicationYear: number;
  citationScore: number;
  evaluationConfidence: number;
}

interface LLMEvaluation {
  meanAge: number;
  dailyHours: number;
  domain: HealthDomain;
  /** Raw statistic type + magnitude + direction, converted by effectToImpact. */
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
}

interface ParsedStudy {
  id: string;
  title: string;
  citations: number;
  abstract: string;
}

// Configuration

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump.md');
const DEFAULT_OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');

// How many parsed studies to send to the LLM. Each costs an API call, so cap it
// while iterating. Override with INGEST_LIMIT=all (or 0) for the full set.
const INGEST_LIMIT = (() => {
  const raw = process.env.INGEST_LIMIT;
  if (raw === undefined) return 300;
  if (raw === 'all' || raw === '0') return Infinity;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 300;
})();

// Skip the first N parsed studies (for sharding across processes if desired).
const INGEST_OFFSET = Math.max(0, Number(process.env.INGEST_OFFSET) || 0);

// How many DeepSeek requests to keep in flight at once. This is the throughput
// lever — the API, not a sleep, is the limiter. Default 5; raise via CONCURRENCY.
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY) || 5);

// Optional output override (e.g. realStudies.part-0.json) for sharded runs.
const OUTPUT_PATH = process.env.INGEST_OUTPUT
  ? resolve(process.cwd(), process.env.INGEST_OUTPUT)
  : DEFAULT_OUTPUT_PATH;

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
- "sampleSize" (number): The total number of child participants. If not reported, default to 0.
- "studyDesign" (string): The study design. Must be exactly one of:
    "rct" — randomized controlled trial / experiment with random assignment.
    "cohort" — longitudinal / prospective / follow-up observational study.
    "crossSectional" — survey / one-time observational snapshot / correlational survey.
    "caseControl" — compares a group with an outcome to a control group retrospectively.
    "review" — systematic review, meta-analysis, or narrative review.
    "other" — anything else, or design not stated.
- "significance" (string): Was the primary reported effect statistically significant? One of:
    "significant" — p < 0.05, or a confidence interval that excludes the null (1.0 for ratios, 0 for differences).
    "notSignificant" — explicitly non-significant, or a CI that includes the null.
    "unclear" — significance not reported or ambiguous.
- "ciLow" (number or null): Lower bound of the confidence interval of the primary effect, on the
    effect's NATIVE scale (the OR/d/r/% — same units as effectValue). null if no CI is reported.
- "ciHigh" (number or null): Upper bound of that confidence interval. null if not reported.
- "contentType" (string): The PRIMARY type of screen media examined. One of:
    "tv" — television / broadcast / video / DVD.
    "tablet" — tablet / touchscreen.
    "mobile" — smartphone / handheld phone.
    "computer" — desktop / laptop computer.
    "gaming" — video games / console gaming.
    "educational" — explicitly educational/learning programs or apps.
    "mixed" — general "screen time" combining multiple device types.
    "unspecified" — device/content type not stated.
- "ageMin" (number): Youngest participant age in years (0 if not reported).
- "ageMax" (number): Oldest participant age in years (0 if not reported).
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

const STUDY_DESIGNS: StudyDesign[] = ['rct', 'cohort', 'crossSectional', 'caseControl', 'review', 'other'];
function validateStudyDesign(value: unknown): StudyDesign {
  return STUDY_DESIGNS.includes(value as StudyDesign) ? (value as StudyDesign) : 'other';
}

function validateSignificance(value: unknown): Significance {
  return value === 'significant' || value === 'notSignificant' ? value : 'unclear';
}

const CONTENT_TYPES: ContentType[] = ['tv', 'tablet', 'mobile', 'computer', 'gaming', 'educational', 'mixed', 'unspecified'];
function validateContentType(value: unknown): ContentType {
  return CONTENT_TYPES.includes(value as ContentType) ? (value as ContentType) : 'unspecified';
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const EMPTY_EVAL: LLMEvaluation = {
  meanAge: 0, dailyHours: 0, domain: 'Cognitive',
  effectType: 'none', effectValue: 0, effectDirection: 'none', sampleSize: 0,
  studyDesign: 'other', significance: 'unclear', ciLow: null, ciHigh: null,
  contentType: 'unspecified', ageMin: 0, ageMax: 0, evaluationConfidence: 1,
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
      sampleSize: typeof parsed.sampleSize === 'number' ? Math.max(0, Math.round(parsed.sampleSize)) : 0,
      studyDesign: validateStudyDesign(parsed.studyDesign),
      significance: validateSignificance(parsed.significance),
      ciLow: numOrNull(parsed.ciLow),
      ciHigh: numOrNull(parsed.ciHigh),
      contentType: validateContentType(parsed.contentType),
      ageMin: typeof parsed.ageMin === 'number' ? Math.max(0, Math.min(18, parsed.ageMin)) : 0,
      ageMax: typeof parsed.ageMax === 'number' ? Math.max(0, Math.min(18, parsed.ageMax)) : 0,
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

// Concurrency + resilience

/** Retry an async op with exponential backoff (for transient 429/5xx/network errors). */
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < tries - 1) await sleep(500 * 2 ** attempt);
    }
  }
  throw lastErr;
}

/** Run `fn` over `items` with at most `limit` in flight; preserves input order. */
async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

/** Short OpenAlex id (W…) from a full URL id. */
function shortId(id: string): string {
  return id.split('/').pop() ?? id;
}

/** Enrich studies in place with publication_year from OpenAlex (public, no key). */
async function enrichPublicationYears(studies: Study[]): Promise<void> {
  const yearById = new Map<string, number>();
  const ids = studies.map((s) => shortId(s.id));
  const CHUNK = 50;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const url = `https://api.openalex.org/works?filter=openalex_id:${chunk.join('|')}&select=id,publication_year&per-page=${CHUNK}`;
    try {
      const res = await withRetry(() => fetch(url));
      if (!res.ok) continue;
      const data = (await res.json()) as {
        results?: { id: string; publication_year: number }[];
      };
      for (const r of data.results ?? []) {
        if (typeof r.publication_year === 'number') {
          yearById.set(shortId(r.id), r.publication_year);
        }
      }
    } catch {
      /* leave these years at 0 */
    }
    await sleep(150);
  }
  for (const s of studies) s.publicationYear = yearById.get(shortId(s.id)) ?? 0;
}

// Main

type WorkResult =
  | { kind: 'kept'; study: Study }
  | { kind: 'skipRegex' }
  | { kind: 'skipLLM' };

async function main(): Promise<void> {
  console.log(`Parsing: ${DUMP_PATH}`);
  const allParsed = parseStudyDump(DUMP_PATH);
  const sliced = allParsed.slice(
    INGEST_OFFSET,
    INGEST_LIMIT === Infinity ? undefined : INGEST_OFFSET + INGEST_LIMIT,
  );
  console.log(
    `Parsed ${allParsed.length} studies — processing ${sliced.length} ` +
      `(offset ${INGEST_OFFSET}, concurrency ${CONCURRENCY}). ` +
      `Set INGEST_LIMIT=all for the full set.\n`,
  );

  const startTime = Date.now();
  let done = 0;
  let kept = 0;

  const results = await mapPool(sliced, CONCURRENCY, async (p): Promise<WorkResult> => {
    if (!hasQuantitativeData(p.abstract)) {
      done++;
      return { kind: 'skipRegex' };
    }

    let evaluation: LLMEvaluation;
    try {
      evaluation = await withRetry(() => evaluateStudyOutcomes(p.abstract));
    } catch (err) {
      done++;
      console.log(`  ERR ${shortId(p.id)}: ${(err as Error).message}`);
      return { kind: 'skipLLM' };
    }

    if (evaluation.evaluationConfidence <= 2) {
      done++;
      return { kind: 'skipLLM' };
    }

    const study: Study = {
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
      publicationYear: 0, // filled by enrichPublicationYears
      citationScore: citationsToConfidence(p.citations),
      evaluationConfidence: evaluation.evaluationConfidence,
    };
    done++;
    kept++;
    if (done % 25 === 0 || done === sliced.length) {
      console.log(`  …${done}/${sliced.length} processed (kept ${kept})`);
    }
    return { kind: 'kept', study };
  });

  const studies = results
    .filter((r): r is { kind: 'kept'; study: Study } => r.kind === 'kept')
    .map((r) => r.study);
  const skippedRegex = results.filter((r) => r.kind === 'skipRegex').length;
  const skippedLLM = results.filter((r) => r.kind === 'skipLLM').length;

  console.log(`\nEnriching ${studies.length} studies with publication year (OpenAlex)…`);
  await enrichPublicationYears(studies);

  writeFileSync(OUTPUT_PATH, JSON.stringify(studies, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\nDone in ${elapsed}s`);
  console.log(`  Processed:     ${sliced.length}`);
  console.log(`  Kept:          ${studies.length}`);
  console.log(`  Skipped (LLM): ${skippedLLM} (confidence <= 2 or error)`);
  console.log(`  Skipped (RGX): ${skippedRegex} (no quantitative data)`);
  console.log(`  Output:        ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
