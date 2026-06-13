/**
 * Shared extraction library — moved from scripts/extractFullText.ts.
 * Contains the DeepSeek system prompt, validators, LLM interfaces,
 * extractFindings, pickPrimary, truncateFulltext, and parseCache.
 */

import { readFileSync, existsSync } from 'node:fs';
import { createDeepseekClient, withRetry } from './pipeline.ts';
import {
  effectToImpact,
  type EffectType,
  type EffectDirection,
} from '../../src/lib/effectSize.ts';
import type {
  Finding,
  DoseBin,
  StudyDesign,
  Significance,
  ContentType,
} from '../../src/types/research.ts';

// ── Types ──

export type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

export interface LLMDoseBin {
  lowH: number;
  highH: number;
  effectType: string;
  effectValue: number;
  effectDirection: string;
  ciLow: number | null;
  ciHigh: number | null;
  sampleSize: number;
  refLowH: number | null;
  refHighH: number | null;
}

export interface LLMFinding {
  domain: string;
  effectType: string;
  effectValue: number;
  effectDirection: string;
  sampleSize: number;
  studyDesign: string;
  significance: string;
  ciLow: number | null;
  ciHigh: number | null;
  contentType: string;
  ageMin: number;
  ageMax: number;
  outcome: string;
  doseBins?: LLMDoseBin[];
}

export interface LLMResponse {
  findings: LLMFinding[];
}

// ── Validators ──

export function validateDomain(v: unknown): HealthDomain {
  return v === 'Cognitive' || v === 'Behavioral' || v === 'Sleep' || v === 'Physical'
    ? v
    : 'Cognitive';
}

export function validateEffectType(v: unknown): EffectType {
  return v === 'percent' ||
    v === 'oddsRatio' ||
    v === 'cohensD' ||
    v === 'correlation' ||
    v === 'none'
    ? v
    : 'none';
}

export function validateEffectDir(v: unknown): EffectDirection {
  return v === 'worse' || v === 'better' ? v : 'none';
}

const DESIGNS: StudyDesign[] = [
  'rct',
  'cohort',
  'crossSectional',
  'caseControl',
  'review',
  'other',
];
export function validateDesign(v: unknown): StudyDesign {
  return DESIGNS.includes(v as StudyDesign) ? (v as StudyDesign) : 'other';
}

export function validateSig(v: unknown): Significance {
  return v === 'significant' || v === 'notSignificant' ? v : 'unclear';
}

const CTYPES: ContentType[] = [
  'tv',
  'tablet',
  'mobile',
  'computer',
  'gaming',
  'educational',
  'mixed',
  'unspecified',
];
export function validateContentType(v: unknown): ContentType {
  return CTYPES.includes(v as ContentType) ? (v as ContentType) : 'unspecified';
}

export function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// ── Cache file parser ──

export interface CacheMeta {
  source: string;
}

export function parseCache(filePath: string): { meta: CacheMeta; body: string } | null {
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath, 'utf-8');

  // Parse front-matter between --- markers
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!fmMatch) return null;

  const fmText = fmMatch[1];
  const body = fmMatch[2].trim();

  const meta: CacheMeta = { source: 'abstract' };
  const sourceMatch = fmText.match(/^source:\s*(.+)$/m);
  if (sourceMatch) meta.source = sourceMatch[1].trim();

  return { meta, body };
}

// ── Body truncation (target ~24k tokens ≈ ~18k words) ──

export function truncateFulltext(body: string): string {
  const sections = body.split(/\n(?=## )/);
  const BODY_MAX_WORDS = 18_000;
  const SECTION_MAX_WORDS = 2_000;

  // Priority order: keep abstract head, then sections matching these patterns
  const KEEP_PATTERNS = [
    /^##\s*Abstract/i,
    /^##\s*Methods/i,
    /^##\s*Results/i,
    /^##\s*Discussion/i,
    /^##\s*Statistical/i,
    /regression/i,
    /95.?%.?CI/i,
    /\bCI\b/i,
    /odds\s*ratio/i,
    /\beffect\b/i,
  ];

  // Always keep the first section (which is pre-abstract metadata or Abstract)
  const kept: string[] = [];
  let abstractHead = '';

  for (const sec of sections) {
    const heading = sec.split('\n')[0];
    // Keep a slice of Abstract for context
    if (/^##\s*Abstract/i.test(heading) && abstractHead.length < 3000) {
      abstractHead = sec.slice(0, 3000);
      continue;
    }
    const shouldKeep = KEEP_PATTERNS.some((pat) => pat.test(heading));
    if (shouldKeep) {
      const words = sec.split(/\s+/);
      if (words.length > SECTION_MAX_WORDS) {
        kept.push(words.slice(0, SECTION_MAX_WORDS).join(' '));
      } else {
        kept.push(sec);
      }
    }
  }

  // Prepend abstract head if present
  if (abstractHead) kept.unshift(abstractHead);

  // Truncate to total word budget
  const result: string[] = [];
  let totalWords = 0;
  for (const sec of kept) {
    const words = sec.split(/\s+/).length;
    if (totalWords + words > BODY_MAX_WORDS) {
      const remaining = BODY_MAX_WORDS - totalWords;
      if (remaining > 200) {
        const truncated = sec.split(/\s+/).slice(0, remaining).join(' ');
        result.push(truncated + '\n\n[...truncated to fit token budget...]');
      }
      break;
    }
    result.push(sec);
    totalWords += words;
  }

  return result.join('\n\n') || body.slice(0, BODY_MAX_WORDS * 5); // fallback
}

// ── DeepSeek system prompt ──

export const SYSTEM_PROMPT = `You are a pediatric clinical data extractor. Read the provided academic paper text (full text or abstract) and extract EVERY distinct quantitative association between screen media and a child health/development outcome.

CRITICAL RULES:
- Extract EVERY separate quantitative result in the paper. A paper may report multiple outcomes (e.g., BMI, vocabulary, sleep, attention) — each is a separate finding.
- For each finding, report the NATIVE-scale effect (do not convert), its confidence interval, the sub-sample size for that specific analysis, and the age range of that sub-sample.
- If the text reports adjusted vs unadjusted models, prefer the fully adjusted model.
- If the text gives separate results by sex, age subgroup, or content type, extract EACH as a distinct finding.
- "screen media" includes: television/TV, tablets, smartphones/mobile, computers, video games/gaming, educational apps, mixed/unspecified screen time.
- If the text has no usable quantitative screen-child-outcome result, return {"findings": []}.
- DO NOT FABRICATE. Only extract numbers explicitly present in the text.
- If a confidence interval is reported, include it. If not, set ciLow/ciHigh to null.

Output ONLY a JSON object with this schema:
{
  "findings": [
    {
      "domain": "Cognitive" | "Behavioral" | "Sleep" | "Physical",
      "effectType": "percent" | "oddsRatio" | "cohensD" | "correlation" | "none",
      "effectValue": <number, always >= 0>,
      "effectDirection": "worse" | "better" | "none",
      "sampleSize": <number, 0 if not reported>,
      "studyDesign": "rct" | "cohort" | "crossSectional" | "caseControl" | "review" | "other",
      "significance": "significant" | "notSignificant" | "unclear",
      "ciLow": <number | null>,
      "ciHigh": <number | null>,
      "contentType": "tv" | "tablet" | "mobile" | "computer" | "gaming" | "educational" | "mixed" | "unspecified",
      "ageMin": <number, 0 if not reported>,
      "ageMax": <number, 0 if not reported>,
      "outcome": "<short phrase, e.g. 'BMI z-score', 'vocabulary score', 'sleep duration'>",
      "doseBins": [
        {
          "lowH": <number, hours/day lower bound, 0 if open-ended low>,
          "highH": <number, hours/day upper bound, 99 for open top like '4h+'>,
          "effectType": "percent" | "oddsRatio" | "cohensD" | "correlation" | "none",
          "effectValue": <number, always >= 0>,
          "effectDirection": "worse" | "better" | "none",
          "ciLow": <number | null>,
          "ciHigh": <number | null>,
          "sampleSize": <number, 0 if not reported>
        }
      ]
    }
  ]
}

DOSE BINS (OPTIONAL): If and ONLY if the paper reports this outcome across DISCRETE screen-time categories/bins (e.g. quartiles, <1h/1-2h/2+h, tertiles), list each non-reference bin with its hour range (lowH, highH; use 99 for an open top like '4h+'), the effect vs the reference bin (effectType/effectValue/effectDirection), CI, and n. If the paper only gives a single overall or per-hour effect, OMIT doseBins entirely. Do NOT invent bins.

DOMAIN GUIDE:
- Cognitive: literacy, vocabulary, executive function, attention, IQ, academic, language, school readiness, memory
- Behavioral: mood, aggression, hyperactivity, depression, anxiety, conduct, emotional problems, social skills, ADHD, eating disorders, suicidal ideation, externalizing, internalizing
- Sleep: sleep duration, sleep latency, circadian, bedtime, nighttime waking, sleep quality
- Physical: BMI, obesity, overweight, motor skills, physical activity, sedentary time, metabolic, cardiovascular, fitness

EFFECT TYPE GUIDE:
- "oddsRatio": OR, AOR, risk ratio. Give the ratio value (e.g., 1.5 or 0.7), always >= 0.
- "percent": percentage change, % increase/decrease. Give the absolute percentage (e.g., 13 for "13% increase").
- "cohensD": Cohen's d, standardized mean difference, Hedges' g. Always >= 0.
- "correlation": r, Pearson r, Spearman rho, beta coefficient from linear regression (treat as r). Always >= 0.
- "none": qualitative statement only, no extractable number.

EFFECT DIRECTION:
- "worse": more screen time associated with WORSE outcome (e.g., higher BMI, lower test scores, less sleep, more behavioral problems).
- "better": more screen time associated with BETTER outcome (e.g., educational apps improving vocabulary).
- "none": the study found no meaningful effect in either direction.

STUDY DESIGN:
- "rct": randomized controlled trial
- "cohort": longitudinal/prospective/retrospective cohort
- "crossSectional": cross-sectional, survey at one time point
- "caseControl": case-control
- "review": systematic review, meta-analysis, narrative review
- "other": qualitative, case study, or unclear

CONTENT TYPE: What kind of screen media was examined? If multiple, use "mixed". If not specified, use "unspecified".

OUTCOME: A SHORT phrase (1-5 words) describing what was measured. Examples: "BMI z-score", "vocabulary", "sleep duration", "hyperactivity", "attention problems", "physical activity", "reading score".`;

// ── LLM call ──

const deepseek = createDeepseekClient();

export async function extractFindings(text: string): Promise<Finding[]> {
  if (!deepseek) throw new Error('DEEPSEEK_API_KEY not set');
  if (!text.trim()) return [];

  const completion = await deepseek.chat.completions.create({
    model: 'deepseek-chat',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: text },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  });

  const raw = completion.choices[0]?.message?.content ?? '{}';
  let parsed: LLMResponse;
  try {
    parsed = JSON.parse(raw) as LLMResponse;
  } catch {
    console.warn('  WARN: JSON parse failed, raw:', raw.slice(0, 200));
    return [];
  }

  if (!Array.isArray(parsed.findings)) return [];

  const findings: Finding[] = [];
  for (const f of parsed.findings) {
    const effectType = validateEffectType(f.effectType);
    const effectValue =
      typeof f.effectValue === 'number' ? Math.abs(f.effectValue) : 0;
    // Reject impossible correlations — the LLM sometimes fabricates r > 1
    if (effectType === 'correlation' && effectValue > 0.99) continue;
    const effectDirection = validateEffectDir(f.effectDirection);
    const finding: Finding = {
      domain: validateDomain(f.domain),
      effectType,
      effectValue,
      effectDirection,
      variance: effectToImpact({ effectType, effectValue, effectDirection }),
      sampleSize:
        typeof f.sampleSize === 'number'
          ? Math.max(0, Math.round(f.sampleSize))
          : 0,
      studyDesign: validateDesign(f.studyDesign),
      significance: validateSig(f.significance),
      ciLow: numOrNull(f.ciLow),
      ciHigh: numOrNull(f.ciHigh),
      contentType: validateContentType(f.contentType),
      ageMin:
        typeof f.ageMin === 'number'
          ? Math.max(0, Math.min(18, f.ageMin))
          : 0,
      ageMax:
        typeof f.ageMax === 'number'
          ? Math.max(0, Math.min(18, f.ageMax))
          : 0,
      outcome:
        typeof f.outcome === 'string' ? f.outcome.slice(0, 120).trim() : '',
    };
    // Parse doseBins when present
    if (f.doseBins && Array.isArray(f.doseBins) && f.doseBins.length > 0) {
      const bins: DoseBin[] = [];
      for (const b of f.doseBins) {
        if (typeof b.lowH !== 'number' || typeof b.highH !== 'number') continue;
        const bin: DoseBin = {
          lowH: Number.isFinite(b.lowH) ? Math.max(0, b.lowH) : 0,
          highH: Number.isFinite(b.highH) ? Math.max(0, b.highH) : 0,
          effectType: validateEffectType(b.effectType),
          effectValue:
            typeof b.effectValue === 'number'
              ? Math.max(0, b.effectValue)
              : 0,
          effectDirection: validateEffectDir(b.effectDirection),
          ciLow: numOrNull(b.ciLow),
          ciHigh: numOrNull(b.ciHigh),
          sampleSize:
            typeof b.sampleSize === 'number'
              ? Math.max(0, Math.round(b.sampleSize))
              : 0,
        };
        if (typeof b.refLowH === 'number') bin.refLowH = b.refLowH;
        if (typeof b.refHighH === 'number') bin.refHighH = b.refHighH;
        bins.push(bin);
      }
      if (bins.length > 0) finding.doseBins = bins;
    }
    findings.push(finding);
  }
  return findings;
}

// ── Primary finding selection ──

export function pickPrimary(findings: Finding[]): Finding | null {
  if (findings.length === 0) return null;
  // Prefer a usable effect first, then sample size, then CI, then significance.
  const sorted = [...findings].sort((a, b) => {
    const aUsable = a.variance !== null ? 1 : 0;
    const bUsable = b.variance !== null ? 1 : 0;
    if (bUsable !== aUsable) return bUsable - aUsable;
    if (b.sampleSize !== a.sampleSize) return b.sampleSize - a.sampleSize;
    const aCI = a.ciLow !== null && a.ciHigh !== null ? 1 : 0;
    const bCI = b.ciLow !== null && b.ciHigh !== null ? 1 : 0;
    if (bCI !== aCI) return bCI - aCI;
    const aSig = a.significance === 'significant' ? 1 : 0;
    const bSig = b.significance === 'significant' ? 1 : 0;
    return bSig - aSig;
  });
  return sorted[0];
}
