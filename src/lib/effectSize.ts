/**
 * Effect-size normalization.
 *
 * Studies report effects in incompatible units (percentages, odds ratios,
 * correlations, Cohen's d). To compare or pool them we convert everything to a
 * single common currency — Cohen's d — then to a signed display percentage.
 *
 * The previous approach (`(OR - 1) * 100`, capped at ±100) saturated badly: any
 * odds ratio >= 2 pinned to 100, fusing genuinely different effects onto the
 * rails. The log-based conversions here are monotonic across the realistic
 * range, so OR 2 / 5 / 10 map to distinct values and the ±100 wall disappears.
 */

export type EffectType = 'percent' | 'oddsRatio' | 'cohensD' | 'correlation' | 'none';
export type EffectDirection = 'worse' | 'better' | 'none';

export interface RawEffect {
  /** Which statistic the study reported. */
  effectType: EffectType;
  /** Raw magnitude as reported (always >= 0). */
  effectValue: number;
  /** Does more screen time make the domain worse, better, or neither? */
  effectDirection: EffectDirection;
}

/** Display scale: a Cohen's d of 1.0 maps to 25%. Saturates only past d≈4 (rare/suspect). */
const D_TO_PERCENT = 25;

/**
 * Convert a raw statistic to an (unsigned) Cohen's d magnitude, or null when the
 * study reported no usable quantitative effect.
 */
function toCohensD(type: EffectType, value: number): number | null {
  const v = Math.abs(value);
  switch (type) {
    case 'cohensD':
      return v;
    case 'correlation': {
      // r -> d (standard): d = 2r / sqrt(1 - r^2). Clamp r to avoid a blow-up at |r|=1.
      const r = Math.min(0.99, v);
      return (2 * r) / Math.sqrt(1 - r * r);
    }
    case 'oddsRatio': {
      // OR -> d (Chinn 2000): d = ln(OR) * sqrt(3) / pi ≈ ln(OR) * 0.5513.
      const or = Math.max(1e-6, value);
      return Math.abs(Math.log(or)) * 0.5513;
    }
    case 'percent':
      // A reported "% change" has no rigorous d equivalent; treat it as a rough
      // proportion (100% change ≈ d of 1.0). Approximate, but consistent.
      return v / 100;
    case 'none':
      return null;
  }
}

/**
 * Normalize a raw effect to a signed display percentage in [-100, 100].
 * - negative = more screen time associated with a worse outcome
 * - 0        = a genuine null finding (measured, ~no effect)
 * - null     = no usable quantitative result (caller should drop it)
 */
export function effectToImpact(e: RawEffect): number | null {
  const d = toCohensD(e.effectType, e.effectValue);
  if (d === null) return null;
  const sign = e.effectDirection === 'worse' ? -1 : e.effectDirection === 'better' ? 1 : 0;
  const pct = Math.min(100, d * D_TO_PERCENT);
  return Math.round(sign * pct * 10) / 10;
}

/** Does this record carry the raw effect fields (new shape) vs only a stored `variance`? */
function hasRawEffect(s: { effectType?: EffectType }): s is { effectType: EffectType } & RawEffect {
  return typeof s.effectType === 'string';
}

/**
 * The single impact value for a study, on the [-100, 100] display scale.
 * Prefers the raw fields (recomputed with the current, fixed conversion) and
 * falls back to a legacy stored `variance` for records ingested before the
 * raw-effect schema existed. Returns null when there is no usable result.
 */
export function studyImpact(s: {
  effectType?: EffectType;
  effectValue?: number;
  effectDirection?: EffectDirection;
  variance?: number | null;
}): number | null {
  if (hasRawEffect(s)) {
    return effectToImpact({
      effectType: s.effectType,
      effectValue: s.effectValue ?? 0,
      effectDirection: s.effectDirection ?? 'none',
    });
  }
  return s.variance ?? null;
}
