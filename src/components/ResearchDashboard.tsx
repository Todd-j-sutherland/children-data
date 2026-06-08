import { useState, useMemo } from 'react';
import type {
  Study,
  AggregatedResult,
  ScreenTimeTier,
  DaycareTier,
  VariableTier,
} from '../types/research.ts';
import realStudiesData from '../data/realStudies.json';
import daycareStudiesData from '../data/mockDaycare.json';

const realStudies = realStudiesData as Study[];
const daycareStudies = daycareStudiesData as Study[];

const SCREEN_TIME_TIERS: ScreenTimeTier[] = ['0-2 hrs', '2-7 hrs', '7+ hrs'];
const DAYCARE_TIERS: DaycareTier[] = ['0-15 hrs/week', '15-40 hrs/week'];

function computeAggregation(
  tier: VariableTier,
  studies: Study[],
): AggregatedResult {
  const matching = studies.filter((s) => s.tier === tier);

  if (matching.length === 0) {
    return { tier, studyCount: 0, weightedOutcomeVariance: 0 };
  }

  const totalWeight = matching.reduce((sum, s) => sum + s.confidenceScore, 0);
  const weightedSum = matching.reduce(
    (sum, s) => sum + s.outcomeVariance * s.confidenceScore,
    0,
  );

  return {
    tier,
    studyCount: matching.length,
    weightedOutcomeVariance: totalWeight > 0 ? weightedSum / totalWeight : 0,
    matchingStudies: matching,
  };
}

function formatVariance(value: number): string {
  const sign = value >= 0 ? '+' : '\u2212';
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}

function varianceColor(value: number): string {
  return value < 0 ? '#c0392b' : '#27ae60';
}

// ── Reusable variable section ──

function VariableSection({
  label,
  tiers,
  selectedTier,
  onSelect,
  result,
  totalStudies,
}: {
  label: string;
  tiers: string[];
  selectedTier: string;
  onSelect: (tier: string) => void;
  result: AggregatedResult;
  totalStudies: number;
}) {
  const color = varianceColor(result.weightedOutcomeVariance);

  return (
    <section style={{ marginBottom: 36 }}>
      <h2 style={styles.variableHeading}>{label}</h2>

      {/* Tier selector */}
      <div style={styles.controls}>
        <span style={styles.label}>Filter by tier:</span>
        <div style={styles.buttonGroup}>
          {tiers.map((tier) => (
            <button
              key={tier}
              onClick={() => onSelect(tier)}
              style={
                selectedTier === tier
                  ? styles.tierButtonActive
                  : styles.tierButton
              }
            >
              {tier}
            </button>
          ))}
        </div>
      </div>

      {/* Result card */}
      <div style={styles.resultCard}>
        <div style={styles.resultRow}>
          <span style={styles.resultLabel}>Tier</span>
          <span style={styles.resultValue}>{result.tier}</span>
        </div>
        <div style={styles.resultRow}>
          <span style={styles.resultLabel}>Studies matched</span>
          <span style={styles.resultValue}>
            {result.studyCount} of {totalStudies}
          </span>
        </div>
        <div style={styles.resultRow}>
          <span style={styles.resultLabel}>Weighted outcome variance</span>
          <span
            style={{
              ...styles.resultValue,
              color,
              fontWeight: 700,
            }}
          >
            {formatVariance(result.weightedOutcomeVariance)}
          </span>
        </div>
        <p style={styles.resultFootnote}>
          Weighted by confidence score (1&ndash;10). Negative values indicate a
          decline in early childhood outcomes.
        </p>
      </div>

      {/* Study table */}
      {result.matchingStudies && result.matchingStudies.length > 0 && (
        <div style={styles.tableWrapper}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>ID</th>
                <th style={styles.th}>Title</th>
                <th style={styles.th}>Sample</th>
                <th style={styles.th}>Confidence</th>
                <th style={styles.th}>Variance</th>
              </tr>
            </thead>
            <tbody>
              {result.matchingStudies.map((study) => (
                <tr key={study.id} style={styles.tr}>
                  <td style={styles.td}>{study.id}</td>
                  <td style={styles.td}>{study.title}</td>
                  <td style={{ ...styles.td, textAlign: 'right' }}>
                    {study.sampleSize.toLocaleString()}
                  </td>
                  <td style={{ ...styles.td, textAlign: 'center' }}>
                    {study.confidenceScore}/10
                  </td>
                  <td
                    style={{
                      ...styles.td,
                      textAlign: 'right',
                      color: varianceColor(study.outcomeVariance),
                    }}
                  >
                    {study.outcomeVariance > 0 ? '+' : ''}
                    {study.outcomeVariance.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ── Main dashboard ──

export default function ResearchDashboard() {
  const [screenTimeTier, setScreenTimeTier] =
    useState<ScreenTimeTier>('0-2 hrs');
  const [daycareTier, setDaycareTier] =
    useState<DaycareTier>('0-15 hrs/week');

  const screenResult = useMemo(
    () => computeAggregation(screenTimeTier, realStudies),
    [screenTimeTier],
  );

  const daycareResult = useMemo(
    () => computeAggregation(daycareTier, daycareStudies),
    [daycareTier],
  );

  const combinedVariance =
    screenResult.weightedOutcomeVariance +
    daycareResult.weightedOutcomeVariance;

  const combColor = varianceColor(combinedVariance);

  return (
    <div style={styles.container}>
      <h1 style={styles.heading}>Multi-Variable Research Dashboard</h1>
      <p style={styles.subtitle}>
        Aggregated outcomes from {realStudies.length} screen-time studies
        {' + '}
        {daycareStudies.length} daycare studies
      </p>

      {/* Combined aggregate */}
      <div
        style={{
          ...styles.resultCard,
          background: combinedVariance < 0 ? '#fef5f5' : '#f4faf6',
          border: `2px solid ${combColor}`,
          marginBottom: 40,
        }}
      >
        <h2 style={{ ...styles.variableHeading, marginTop: 0, marginBottom: 12 }}>
          Estimated Aggregate Impact
        </h2>
        <div style={styles.resultRow}>
          <span style={styles.resultLabel}>Screen Time ({screenTimeTier})</span>
          <span
            style={{
              ...styles.resultValue,
              color: varianceColor(screenResult.weightedOutcomeVariance),
            }}
          >
            {formatVariance(screenResult.weightedOutcomeVariance)}
          </span>
        </div>
        <div style={styles.resultRow}>
          <span style={styles.resultLabel}>Daycare Hours ({daycareTier})</span>
          <span
            style={{
              ...styles.resultValue,
              color: varianceColor(daycareResult.weightedOutcomeVariance),
            }}
          >
            {formatVariance(daycareResult.weightedOutcomeVariance)}
          </span>
        </div>
        <div
          style={{
            ...styles.resultRow,
            borderBottom: 'none',
            paddingTop: 14,
          }}
        >
          <span
            style={{ ...styles.resultLabel, fontWeight: 700, fontSize: 15 }}
          >
            Combined Aggregate
          </span>
          <span
            style={{
              ...styles.resultValue,
              color: combColor,
              fontWeight: 700,
              fontSize: 20,
            }}
          >
            {formatVariance(combinedVariance)}
          </span>
        </div>
      </div>

      {/* Variable 1: Screen Time */}
      <VariableSection
        label="Variable 1: Screen Time"
        tiers={SCREEN_TIME_TIERS}
        selectedTier={screenTimeTier}
        onSelect={(t) => setScreenTimeTier(t as ScreenTimeTier)}
        result={screenResult}
        totalStudies={realStudies.length}
      />

      {/* Variable 2: Daycare Hours */}
      <VariableSection
        label="Variable 2: Daycare Hours"
        tiers={DAYCARE_TIERS}
        selectedTier={daycareTier}
        onSelect={(t) => setDaycareTier(t as DaycareTier)}
        result={daycareResult}
        totalStudies={daycareStudies.length}
      />
    </div>
  );
}

// ── Clinical / objective inline styles ──

const styles: Record<string, React.CSSProperties> = {
  container: {
    maxWidth: 820,
    margin: '0 auto',
    padding: '40px 24px',
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    color: '#2c3e50',
  },
  heading: {
    fontSize: 26,
    fontWeight: 600,
    margin: '0 0 4px 0',
    color: '#1a1a1a',
  },
  subtitle: {
    fontSize: 14,
    color: '#7f8c8d',
    margin: '0 0 32px 0',
  },
  variableHeading: {
    fontSize: 18,
    fontWeight: 600,
    margin: '0 0 16px 0',
    color: '#1a1a1a',
  },
  controls: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    marginBottom: 20,
    flexWrap: 'wrap',
  },
  label: {
    fontSize: 14,
    fontWeight: 500,
    color: '#555',
  },
  buttonGroup: {
    display: 'flex',
    border: '1px solid #dcdcdc',
    borderRadius: 6,
    overflow: 'hidden',
  },
  tierButton: {
    padding: '8px 20px',
    fontSize: 13,
    fontWeight: 500,
    border: 'none',
    background: '#fff',
    color: '#555',
    cursor: 'pointer',
    transition: 'background 0.15s',
  },
  tierButtonActive: {
    padding: '8px 20px',
    fontSize: 13,
    fontWeight: 600,
    border: 'none',
    background: '#2c3e50',
    color: '#fff',
    cursor: 'pointer',
    transition: 'background 0.15s',
  },
  resultCard: {
    border: '1px solid #e0e0e0',
    borderRadius: 8,
    padding: '24px 28px',
    marginBottom: 24,
    background: '#fafbfc',
  },
  resultRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    padding: '8px 0',
    borderBottom: '1px solid #eee',
  },
  resultLabel: {
    fontSize: 14,
    color: '#7f8c8d',
  },
  resultValue: {
    fontSize: 16,
    color: '#2c3e50',
    fontWeight: 500,
  },
  resultFootnote: {
    fontSize: 12,
    color: '#aaa',
    margin: '14px 0 0 0',
    lineHeight: 1.5,
  },
  tableWrapper: {
    overflowX: 'auto',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 13,
  },
  th: {
    textAlign: 'left',
    padding: '10px 12px',
    borderBottom: '2px solid #ddd',
    fontWeight: 600,
    color: '#555',
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  tr: {
    borderBottom: '1px solid #eee',
  },
  td: {
    padding: '10px 12px',
    color: '#444',
    lineHeight: 1.4,
  },
};
