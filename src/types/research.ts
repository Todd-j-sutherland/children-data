/** Tier of exposure for grouping studies across all variables */
export type VariableTier =
  | '0-2 hrs'
  | '2-7 hrs'
  | '7+ hrs'
  | '0-15 hrs/week'
  | '15-40 hrs/week';

/** Specific tiers available for the Screen Time variable */
export type ScreenTimeTier = '0-2 hrs' | '2-7 hrs' | '7+ hrs';

/** Specific tiers available for the Daycare Hours variable */
export type DaycareTier = '0-15 hrs/week' | '15-40 hrs/week';

/** A single mock academic study */
export interface Study {
  /** Unique identifier */
  id: string;
  /** Study title */
  title: string;
  /** Number of participants */
  sampleSize: number;
  /**
   * Subjective confidence in the study's methodology and findings.
   * Scale 1 (lowest) to 10 (highest).
   */
  confidenceScore: number;
  /**
   * Percentage impact on early literacy outcome (can be negative or positive).
   * E.g., -12.5 means a 12.5% decrease in literacy scores.
   */
  outcomeVariance: number;
  /** The screen time tier this study corresponds to */
  tier: VariableTier;
}

/** Aggregated result of filtering studies by tier */
export interface AggregatedResult {
  /** The selected tier */
  tier: VariableTier;
  /** Number of studies matching the tier */
  studyCount: number;
  /**
   * Weighted average of outcomeVariance across matching studies.
   * Weighted by confidenceScore — higher-confidence studies count more.
   */
  weightedOutcomeVariance: number;
  /** The studies that matched the tier filter (carried for UI display) */
  matchingStudies?: Study[];
}
