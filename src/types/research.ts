import type { EffectType, EffectDirection } from '../lib/effectSize.ts';

/** Specific health domain affected by screen time */
export type HealthDomain = 'Cognitive' | 'Behavioral' | 'Sleep' | 'Physical';

/** Study design, ordered loosely by evidence strength (rct strongest). */
export type StudyDesign = 'rct' | 'cohort' | 'crossSectional' | 'caseControl' | 'review' | 'other';
/** Whether the reported primary effect was statistically significant. */
export type Significance = 'significant' | 'notSignificant' | 'unclear';
/** Primary kind of screen media examined. */
export type ContentType = 'tv' | 'tablet' | 'mobile' | 'computer' | 'gaming' | 'educational' | 'mixed' | 'unspecified';

/** A single dose-bin from a study that reports effects across discrete screen-time categories */
export interface DoseBin {
  lowH: number;            // bin lower bound, hours/day (0 if open-ended low)
  highH: number;           // bin upper bound, hours/day (e.g. 99 for "4h+")
  effectType: EffectType;  // vs the study's reference/lowest bin
  effectValue: number;     // >= 0
  effectDirection: EffectDirection;
  ciLow: number | null;
  ciHigh: number | null;
  sampleSize: number;
  /** Reference category bounds (the baseline group this bin was compared against) */
  refLowH?: number;
  refHighH?: number;
}

/** A single quantitative finding extracted from a study's full text */
export interface Finding {
  domain: HealthDomain;
  effectType: EffectType;
  effectValue: number;
  effectDirection: EffectDirection;
  variance: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  sampleSize: number;
  ageMin: number;
  ageMax: number;
  contentType: ContentType;
  significance: Significance;
  /** Study design for this specific finding (may differ from parent study for meta-analyses) */
  studyDesign?: StudyDesign;
  /** Short phrase describing the outcome (e.g. "BMI z-score", "vocabulary") */
  outcome: string;
  /** Discrete screen-time category effects, when the paper reports them. Most findings won't have this. */
  doseBins?: DoseBin[];
}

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
  /** Study design (evidence-strength signal). Optional for backward compatibility. */
  studyDesign?: StudyDesign;
  /** Whether the primary effect was statistically significant. */
  significance?: Significance;
  /** Confidence interval of the primary effect on its native scale (null if not reported). */
  ciLow?: number | null;
  ciHigh?: number | null;
  /** Primary screen-media type examined. */
  contentType?: ContentType;
  /** Participant age range in years (0 if not reported). */
  ageMin?: number;
  ageMax?: number;
  /** Publication year (enriched from OpenAlex; 0 if unknown). */
  publicationYear?: number;
  /** Citation-weight bucket (1-10) derived from cited_by_count. NOT a confidence in the finding. */
  citationScore: number;
  /** LLM's own confidence (1-10) in the extraction quality */
  evaluationConfidence: number;
  /** Source of the full text used for extraction (Phase 2). absent = not yet enriched. */
  fullTextSource?: 'europepmc' | 'core' | 'pubmed' | 'oa-pdf' | 'abstract';
  /** All distinct quantitative findings extracted from full text (Phase 2). absent = not yet enriched. */
  findings?: Finding[];
}
