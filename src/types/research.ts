import type { EffectType, EffectDirection } from '../lib/effectSize.ts';

/** Specific health domain affected by screen time */
export type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

/** A single academic study with LLM-extracted domain-specific metrics */
export interface Study {
  /** Unique OpenAlex identifier */
  id: string;
  /** Study title */
  title: string;
  /** Extracted mean age of participants (years). 0 if not reported. */
  meanAge: number;
  /** Extracted daily screen time (hours). Weekly values divided by 7, monthly by 30. */
  dailyHours: number;
  /** Primary health domain the outcome falls into */
  domain: HealthDomain;
  /**
   * Percentage impact on the health domain (range -100 to +100).
   * Negative = screen time associated with worse outcomes.
   * null = no usable result (study should be dropped from charts).
   * 0 = genuine null finding (study measured the outcome and found ~no effect — should be kept and plotted at y=0).
   *
   * Derived from the raw effect fields below via `effectToImpact`. Kept for
   * legacy records ingested before the raw-effect schema existed; for those,
   * the app reads this directly (see `studyImpact`).
   */
  variance: number | null;
  /**
   * Raw effect statistic the LLM extracted (new schema). When present, the app
   * recomputes impact from these with the current conversion, so the scale can
   * be fixed without re-ingesting. Optional for backward compatibility.
   */
  effectType?: EffectType;
  effectValue?: number;
  effectDirection?: EffectDirection;
  /** Extracted participant sample size (0 if not reported). Used for quality weighting. */
  sampleSize?: number;
  /** Citation-weight bucket (1-10) derived from cited_by_count. NOT a confidence in the finding. */
  citationScore: number;
  /** LLM's own confidence (1-10) in the extraction quality */
  evaluationConfidence: number;
}
