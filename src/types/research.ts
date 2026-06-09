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
   */
  variance: number;
  /** Citation-weight bucket (1-10) derived from cited_by_count. NOT a confidence in the finding. */
  citationScore: number;
  /** LLM's own confidence (1-10) in the extraction quality */
  evaluationConfidence: number;
}
