import { useState, useMemo, memo } from 'react';
import {
  ScatterChart, Scatter, BarChart, Bar, Cell, ErrorBar,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, ZAxis, Legend,
} from 'recharts';
import { Brain, Activity, Moon, Heart, Info, UserCircle, BookOpen, X, Search } from 'lucide-react';
import type { Study, HealthDomain } from './types/research.ts';
import { studyImpact } from './lib/effectSize.ts';
import { pooledImpact } from './lib/aggregate.ts';
import {
  domainGrid, nativeUnitNote, gridStudyCount, measuredBinCount,
  AGE_BANDS, HOUR_BINS, ageBandLabel, hourBinLabel,
} from './lib/doseGrid.ts';
import realStudiesData from './data/realStudies.json';
import doseResponseData from './data/doseResponseStudies.json';

const allStudies = realStudiesData as Study[];

interface PerHourStudy {
  id: string;
  title: string;
  meanAge: number;
  domain: HealthDomain;
  sampleSize: number;
  perHourEffect: number;
  perHourEffectType: 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange';
  perHourEffectUnit: string;
}
const allPerHourStudies = (doseResponseData as any[]).filter(
  (s: any) => s.perHourEffect !== null && s.perHourEffect !== undefined,
) as PerHourStudy[];

const DOMAINS: HealthDomain[] = ['Cognitive', 'Behavioral', 'Sleep', 'Physical'];
const DOMAIN_COLORS: Record<string, string> = {
  Cognitive: '#3b82f6', Behavioral: '#ec4899', Sleep: '#8b5cf6', Physical: '#14b8a6',
};

// Severity thresholds on the [-100, 100] effect scale. Shared by the impact
// cards and the bar-chart cell colors so they never disagree. Positive (a
// beneficial association) is always green.
const SEVERE_THRESHOLD = -50;
const MODERATE_THRESHOLD = -20;
const severityColor = (impact: number) =>
  impact <= SEVERE_THRESHOLD ? '#ef4444' : impact <= MODERATE_THRESHOLD ? '#f97316' : '#10b981';

// Per-domain presentation metadata. The numbers themselves come from the study
// corpus via pooledImpact() — these are just the label, icon, and copy.
const DOMAIN_META: Record<HealthDomain, { label: string; icon: typeof Brain; description: string }> = {
  Cognitive: { label: 'Focus & Literacy', icon: Brain, description: 'Vocabulary, executive function, and attention span.' },
  Behavioral: { label: 'Mood & Aggression', icon: Heart, description: 'Hyperactivity, emotional dysregulation, and social withdrawal.' },
  Sleep: { label: 'Duration & Quality', icon: Moon, description: 'Circadian rhythms and sleep latency.' },
  Physical: { label: 'BMI & Motor Skills', icon: Activity, description: 'Sedentary behavior, obesity risk, and motor-skill delays.' },
};

// AAP screen-time guidance, expressed as a recommended daily max by age. This is
// a published clinical guideline — deliberately INDEPENDENT of the study medians,
// which show no dose-response. It's what the Child Profile sliders drive.
type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Very High';
function guidelineStatus(age: number, hours: number): {
  level: RiskLevel; max: number; headline: string; detail: string;
} {
  const max = age < 2 ? 0 : age < 5 ? 1 : 2;
  const ageBand = age < 2 ? 'under age 2' : age < 5 ? 'ages 2–5' : 'ages 6+';

  if (hours <= max) {
    return {
      level: 'Low', max,
      headline: 'Within the AAP guideline',
      detail: max === 0
        ? 'No recreational screen time is advised under age 2 (video chat aside).'
        : `At or below the ~${max} h/day guideline for ${ageBand}.`,
    };
  }
  if (age < 2) {
    return {
      level: hours <= 1 ? 'High' : 'Very High', max,
      headline: 'Above the AAP guideline',
      detail: `The AAP advises avoiding recreational screen media under age 2. ${hours} h/day is well above that.`,
    };
  }
  const over = hours - max;
  const ratio = hours / max;
  const level: RiskLevel = ratio <= 1.5 ? 'Moderate' : ratio <= 3 ? 'High' : 'Very High';
  return {
    level, max,
    headline: 'Above the AAP guideline',
    detail: `${hours} h/day is ${over.toFixed(1)} h over the ~${max} h/day guideline for ${ageBand} (${ratio.toFixed(1)}× the limit).`,
  };
}
const RISK_COLORS: Record<RiskLevel, { fg: string; bg: string }> = {
  'Low': { fg: '#10b981', bg: '#ecfdf5' },
  'Moderate': { fg: '#f59e0b', bg: '#fffbeb' },
  'High': { fg: '#f97316', bg: '#fff7ed' },
  'Very High': { fg: '#ef4444', bg: '#fef2f2' },
};

// Format a per-hour effect for display. Keeps native units — no fake conversion.
function formatPerHour(
  val: number,
  type: 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange',
  unit: string,
): string {
  const sign = val < 0 ? '' : '+';
  const num = val.toFixed(type === 'oddsRatio' ? 2 : type === 'beta' ? 2 : 1);
  switch (type) {
    case 'oddsRatio':
      return `${sign}${num}× odds`;
    case 'percent':
      return `${sign}${num}%`;
    case 'beta':
      return `${sign}${num} β`;
    case 'unitChange':
      return `${sign}${num} ${unit || 'points'}`;
    default:
      return `${sign}${num}`;
  }
}

// Short labels for the optional extracted fields. Empty string = don't show.
const DESIGN_LABEL: Record<string, string> = {
  rct: 'RCT', cohort: 'Cohort', crossSectional: 'Cross-sectional', caseControl: 'Case-control', review: 'Review', other: '',
};
const CONTENT_LABEL: Record<string, string> = {
  tv: 'TV', tablet: 'Tablet', mobile: 'Mobile', computer: 'Computer', gaming: 'Gaming', educational: 'Educational', mixed: 'Mixed', unspecified: '',
};

type ScatterPoint = { hours: number; variance: number; title: string; n: number };

// Memoized so it never re-renders on slider drags / search keystrokes — its data
// is static, and re-laying-out 600+ SVG points on every parent render is the main
// source of chart sluggishness.
const DoseResponseChart = memo(function DoseResponseChart({
  data,
}: {
  data: Record<string, ScatterPoint[]>;
}) {
  return (
    <div style={{ ...s.chartCard, height: 460 }}>
      <h2 style={s.cardTitle}>Dose-Response Matrix: Screen Time vs. Outcome</h2>
      <p style={{ fontSize: 12, color: '#94a3b8', margin: '-12px 0 8px 0' }}>
        Each dot = one study. Size reflects citation weight. Color = health domain. Hover for details.
      </p>
      <p style={{ fontSize: 11, color: '#cbd5e1', margin: '0 0 8px 0', fontStyle: 'italic' }}>
        Exploratory view, not a fitted dose-response curve: the x-axis is the single screen-time level each
        study examined (studies reporting no usable hours are excluded), so the spread reflects study selection,
        not a continuous dose effect.
      </p>
      <div style={{ width: '100%', height: 360 }}>
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 8, right: 20, left: 0, bottom: 28 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis
              type="number" dataKey="hours" name="Daily Screen Time"
              unit=" hrs" domain={[0, 10]}
              tick={{ fontSize: 12, fill: '#64748b' }}
              label={{ value: 'Daily Screen Time (hours)', position: 'bottom', offset: 0, style: { fontSize: 12, fill: '#64748b' } }}
            />
            <YAxis
              type="number" dataKey="variance" name="Outcome Variance"
              unit="%" domain={[-100, 60]} tickCount={9}
              tick={{ fontSize: 12, fill: '#64748b' }}
              label={{ value: 'Outcome Variance (%)', angle: -90, position: 'left', style: { fontSize: 12, fill: '#64748b' } }}
            />
            <ZAxis type="number" dataKey="n" range={[15, 160]} />
            <ReferenceLine y={0} stroke="#334155" strokeWidth={1.5} />
            <Tooltip
              cursor={{ strokeDasharray: '3 3' }}
              content={({ payload }) => {
                if (!payload || payload.length === 0) return null;
                const d = payload[0]?.payload;
                if (!d) return null;
                return (
                  <div style={s.scatterTooltip}>
                    <div style={{ fontWeight: 600, marginBottom: 2, fontSize: 12, maxWidth: 260 }}>{d.title}</div>
                    <div style={{ fontSize: 11, color: '#64748b' }}>
                      {d.hours.toFixed(1)} h/day &middot; Variance: {d.variance > 0 ? '+' : ''}{d.variance.toFixed(1)}%
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>Citation weight: {d.n}/10</div>
                  </div>
                );
              }}
            />
            <Legend verticalAlign="top" align="center" height={28} wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
            {DOMAINS.map((domain) => (
              <Scatter
                key={domain}
                name={domain}
                data={data[domain]}
                fill={DOMAIN_COLORS[domain]}
                fillOpacity={0.45}
                stroke={DOMAIN_COLORS[domain]}
                strokeWidth={0.3}
                isAnimationActive={false}
              />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

// Age × hours dose grid. Prefers measured doseBins (■) over per-hour-slope
// extrapolation (△). Empty cells (—) show where evidence is too thin.
const DoseAgeGrid = memo(function DoseAgeGrid({
  perHourStudies, corpusStudies, age, screenTime,
}: {
  perHourStudies: PerHourStudy[]; corpusStudies: Study[]; age: number; screenTime: number;
}) {
  const [domain, setDomain] = useState<HealthDomain>('Behavioral');
  const grid = useMemo(() => domainGrid(perHourStudies, corpusStudies, domain), [perHourStudies, corpusStudies, domain]);
  const totalN = useMemo(() => gridStudyCount(perHourStudies), [perHourStudies]);
  const measuredN = useMemo(() => measuredBinCount(corpusStudies), [corpusStudies]);
  const activeAgeRow = AGE_BANDS.findIndex(([lo, hi]) => age >= lo && age < hi);
  const activeHourCol = HOUR_BINS.findIndex(([lo, hi]) => screenTime >= lo && screenTime < hi);

  return (
    <div style={s.chartCard}>
      <h2 style={s.cardTitle}>Dose × Age Detail</h2>
      <p style={{ fontSize: 12, color: '#94a3b8', margin: '-12px 0 10px 0' }}>
        Estimated effect per age band and daily-hours bin. Cells marked ■ are measured from
        studies that report discrete screen-time categories
        {measuredN > 0 ? ` (${measuredN} dose-bin data points available)` : ''};
        cells marked △ are <strong>linear extrapolations</strong> from the {totalN} studies
        that report a per-additional-hour effect. Most cells are blank because the evidence is thin.
      </p>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {DOMAINS.map((d) => (
          <button
            key={d}
            onClick={() => setDomain(d)}
            style={{
              ...s.filterBtn,
              background: domain === d ? DOMAIN_COLORS[d] : '#f1f5f9',
              color: domain === d ? '#fff' : '#64748b',
            }}
          >
            {d}
          </button>
        ))}
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr>
            <th style={{ ...s.gridHeadCell, textAlign: 'left' }}>Age \ hrs</th>
            {HOUR_BINS.map((h, ci) => (
              <th key={ci} style={{ ...s.gridHeadCell, background: ci === activeHourCol ? '#eef2ff' : undefined }}>
                {hourBinLabel(h)}
              </th>
            ))}
            <th style={{ ...s.gridHeadCell, textAlign: 'left', color: '#94a3b8' }}>other measures</th>
          </tr>
        </thead>
        <tbody>
          {grid.map((row, ri) => {
            const note = nativeUnitNote(perHourStudies, domain, AGE_BANDS[ri]);
            const rowActive = ri === activeAgeRow;
            return (
              <tr key={ri} style={{ background: rowActive ? '#f8fafc' : undefined }}>
                <td style={{ ...s.gridCell, textAlign: 'left', fontWeight: 700, color: '#475569' }}>
                  {ageBandLabel(AGE_BANDS[ri])}
                </td>
                {row.map((cell, ci) => {
                  const active = rowActive && ci === activeHourCol;
                  return (
                    <td key={ci} style={{
                      ...s.gridCell,
                      outline: active ? '2px solid #4f46e5' : undefined,
                      background: cell.value === null ? '#fafafa' : undefined,
                    }}>
                      {cell.value === null ? (
                        <span style={{ color: '#cbd5e1' }}>—</span>
                      ) : (
                        <span style={{ color: severityColor(cell.value), fontWeight: 700 }}>
                          {cell.value > 0 ? '+' : ''}{cell.value}%
                          <span style={{ color: '#94a3b8', fontWeight: 400, fontSize: 10 }}>
                            {' '}{cell.source === 'measured' ? '■' : '△'}{cell.n}
                          </span>
                        </span>
                      )}
                    </td>
                  );
                })}
                <td style={{ ...s.gridCell, textAlign: 'left', color: '#94a3b8', fontSize: 11 }}>
                  {note || ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p style={{ fontSize: 10, color: '#94a3b8', margin: '10px 0 0 0' }}>
        ■n = measured from dose-category bin data; △n = extrapolated from per-hour slope (≥2 required).
        "other measures" lists effects in non-% units (β, BMI points, minutes) that can't be merged into the grid.
        Highlighted cell = your selected age &amp; screen time.
      </p>
    </div>
  );
});

export default function App() {
  const [age, setAge] = useState<number>(3);
  const [screenTime, setScreenTime] = useState<number>(4);
  const [panelOpen, setPanelOpen] = useState(false);
  const [domainFilter, setDomainFilter] = useState<HealthDomain | 'All'>('All');
  const [contentFilter, setContentFilter] = useState<string>('All');
  const [sigFilter, setSigFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Global evidence filters: the media type and significance dropdowns narrow the
  // entire analysis (cards, bar chart, scatter, evidence strip, and the panel) —
  // not just the study list. Default 'All' = the full corpus.
  const analysisStudies = useMemo(() => {
    let result = allStudies;
    if (contentFilter !== 'All') result = result.filter((s) => s.contentType === contentFilter);
    if (sigFilter !== 'All') result = result.filter((s) => s.significance === sigFilter);
    return result;
  }, [contentFilter, sigFilter]);

  // Each domain's impact is the quality-weighted median effect across all studies
  // in view — optionally filtered by age band and screen-time dose window.
  // `spread` is the half-IQR, surfaced as an error bar so uncertainty is visible.
  const impactData = useMemo(
    () =>
      DOMAINS.map((domain) => {
        const pooled = pooledImpact(analysisStudies, domain, age);
        const meta = DOMAIN_META[domain];
        const insufficient = pooled.scope === 'insufficient';
        return {
          domain,
          label: meta.label,
          icon: meta.icon,
          pooled,
          insufficient,
          impact: insufficient ? 0 : pooled.median,
          spread: insufficient ? 0 : Math.round(((pooled.p75 - pooled.p25) / 2) * 10) / 10,
        };
      }),
    [analysisStudies, age],
  );

  const guideline = guidelineStatus(age, screenTime);

  // Per-hour dose-response: filtered by age band, grouped by domain.
  // Shows the median per-additional-hour effect from studies that report one.
  const perHourBreakdown = useMemo(() => {
    const band = allPerHourStudies.filter(
      (s) => s.meanAge > 0 && Math.abs(s.meanAge - age) <= 3,
    );
    const byDomain = new Map<HealthDomain, PerHourStudy[]>();
    for (const s of band) {
      const list = byDomain.get(s.domain) || [];
      list.push(s);
      byDomain.set(s.domain, list);
    }
    return DOMAINS.map((domain) => {
      const studies = byDomain.get(domain) || [];
      if (studies.length === 0) return { domain, n: 0, totalN: 0, label: null };
      // Group by effect type + unit so we never take a median across incompatible
      // units (e.g. BMI points vs minutes vs odds ratios). Report the most-common
      // measure for the domain, with its own sample-weighted median.
      const groups = new Map<string, PerHourStudy[]>();
      for (const st of studies) {
        const key = `${st.perHourEffectType}|${st.perHourEffectUnit}`;
        const g = groups.get(key) || [];
        g.push(st);
        groups.set(key, g);
      }
      let best: PerHourStudy[] = [];
      for (const g of groups.values()) if (g.length > best.length) best = g;

      const weighted = best
        .map((st) => ({ v: st.perHourEffect, w: Math.sqrt(Math.max(1, st.sampleSize || 0)) }))
        .sort((a, b) => a.v - b.v);
      const totalW = weighted.reduce((acc, x) => acc + x.w, 0);
      let cum = 0;
      let medianVal = weighted[0].v;
      for (const x of weighted) {
        cum += x.w;
        if (cum >= totalW / 2) { medianVal = x.v; break; }
      }
      return {
        domain,
        n: best.length,
        totalN: studies.length,
        label: formatPerHour(medianVal, best[0].perHourEffectType, best[0].perHourEffectUnit),
      };
    });
  }, [age]);

  // Auto-scale the bar-chart Y-axis to the data (medians are small, ~-3..-18%),
  // with a minimum span so tiny values aren't over-zoomed — otherwise everything
  // looks flat against a fixed [-100, 60] axis.
  const barRange = useMemo<[number, number]>(() => {
    const vals = impactData.filter((d) => !d.insufficient);
    if (vals.length === 0) return [-20, 10];
    const lo = Math.min(...vals.map((d) => d.impact - d.spread));
    const hi = Math.max(0, ...vals.map((d) => d.impact + d.spread));
    const lowBound = Math.min(-10, Math.floor((lo - 2) / 5) * 5);
    const highBound = Math.max(5, Math.ceil((hi + 2) / 5) * 5);
    return [lowBound, highBound];
  }, [impactData]);

  // Transparency: what the analysis is actually built on. Exposes the (mostly
  // weak) design mix and the year span so the weighting isn't a black box.
  const evidenceBase = useMemo(() => {
    const designCounts: Partial<Record<string, number>> = {};
    let yearMin = Infinity;
    let yearMax = -Infinity;
    let ageBandUsable = 0;
    let doseUsable = 0;
    for (const st of analysisStudies) {
      if (studyImpact(st) === null) continue;
      if (st.meanAge <= 0 || Math.abs(st.meanAge - age) > 3) continue;
      ageBandUsable++;
      if (st.studyDesign) designCounts[st.studyDesign] = (designCounts[st.studyDesign] ?? 0) + 1;
      if (st.publicationYear) {
        yearMin = Math.min(yearMin, st.publicationYear);
        yearMax = Math.max(yearMax, st.publicationYear);
      }
      if (st.dailyHours > 0) doseUsable++;
    }
    const order = ['rct', 'cohort', 'caseControl', 'crossSectional', 'review', 'other'];
    const designs = order
      .filter((d) => designCounts[d])
      .map((d) => ({ label: DESIGN_LABEL[d] || d, count: designCounts[d] as number }));
    return {
      total: allStudies.length,
      usable: ageBandUsable,
      doseUsable,
      designs,
      hasYears: Number.isFinite(yearMin),
      yearMin,
      yearMax,
    };
  }, [analysisStudies, age, screenTime]);

  const filteredStudies = useMemo(() => {
    let result = analysisStudies;
    if (domainFilter !== 'All') result = result.filter((s) => s.domain === domainFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter((s) => s.title.toLowerCase().includes(q));
    }
    return result;
  }, [analysisStudies, domainFilter, searchQuery]);

  const scatterData = useMemo(() => {
    const domainData: Record<string, ScatterPoint[]> = {};
    for (const d of DOMAINS) domainData[d] = [];
    for (const s of analysisStudies) {
      // Exclude studies with no usable dose (dailyHours <= 0) — they can't be
      // placed on the x-axis — and anything with no usable effect.
      if (s.dailyHours <= 0 || s.dailyHours > 10) continue;
      const impact = studyImpact(s);
      if (impact == null) continue;
      if (!domainData[s.domain]) continue; // guard against unexpected domain strings
      domainData[s.domain].push({
        hours: s.dailyHours,
        variance: impact,
        title: s.title,
        n: s.citationScore,
      });
    }
    return domainData;
  }, [analysisStudies]);

  return (
    <div style={s.page}>
      <div style={s.container}>

        {/* Header */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h1 style={s.title}>Pediatric Lifestyle Calculator</h1>
              <p style={s.subtitle}>
                Median measured effect across {allStudies.length.toLocaleString()} studies, pooled by health domain and weighted by study quality. Both sliders narrow the evidence to matching studies.
              </p>
            </div>
            <button
              onClick={() => setPanelOpen(!panelOpen)}
              style={{
                ...s.toggleBtn,
                background: panelOpen ? '#1e293b' : '#fff',
                color: panelOpen ? '#fff' : '#334155',
              }}
            >
              <BookOpen size={18} />
              {panelOpen ? 'Hide Studies' : 'View Studies'}
            </button>
          </div>
        </div>

        <div style={s.grid}>

          {/* Controls */}
          <div style={s.controlsCol}>
            <div style={s.card}>
              <h2 style={{ ...s.cardTitle, marginBottom: 4 }}>
                <UserCircle size={20} color="#3b82f6" />
                Child Profile
              </h2>
              <p style={s.cardHint}>Age and screen time both narrow the studies shown →</p>

              {/* Age */}
              <div style={s.sliderGroup}>
                <div style={s.sliderHeader}>
                  <label style={s.sliderLabel}>Age (Years)</label>
                  <span style={s.badge}>{age} yrs</span>
                </div>
                <input
                  type="range" min="0" max="12" step="1"
                  value={age}
                  onChange={(e) => setAge(parseInt(e.target.value))}
                  style={s.slider}
                />
                <div style={s.sliderRange}>
                  <span>Infant</span>
                  <span>School Age</span>
                </div>
              </div>

              {/* Screen Time */}
              <div style={s.sliderGroup}>
                <div style={s.sliderHeader}>
                  <label style={s.sliderLabel}>Daily Screen Time</label>
                  <span style={{ ...s.badge, background: '#eef2ff', color: '#4f46e5' }}>{screenTime} hrs</span>
                </div>
                <input
                  type="range" min="0" max="10" step="0.5"
                  value={screenTime}
                  onChange={(e) => setScreenTime(parseFloat(e.target.value))}
                  style={{ ...s.slider, accentColor: '#4f46e5' }}
                />
                <div style={s.sliderRange}>
                  <span>None</span>
                  <span>Excessive (10h+)</span>
                </div>
              </div>

              {/* AAP-guideline readout — driven by the sliders, independent of the study medians */}
              <div style={{ ...s.guidelineBanner, background: RISK_COLORS[guideline.level].bg }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b' }}>Screen-time exposure</span>
                  <span style={{ fontSize: 20, fontWeight: 900, color: RISK_COLORS[guideline.level].fg }}>
                    {guideline.level}
                  </span>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: RISK_COLORS[guideline.level].fg, marginTop: 6 }}>
                  {guideline.headline}
                </div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 2, lineHeight: 1.4 }}>
                  {guideline.detail}
                </div>
                <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6 }}>
                  Based on AAP guidance — separate from the study medians on the right.
                </div>
              </div>

              {/* Per-hour dose-response — driven by the 52 studies with per-unit slopes */}
              {perHourBreakdown.some((d) => d.n > 0) && (
                <div style={{ ...s.guidelineBanner, background: '#f8fafc' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 6 }}>
                    Per additional hour of screen time (age ~{age}):
                  </div>
                  {perHourBreakdown.map((d) => {
                    const color = DOMAIN_COLORS[d.domain];
                    return (
                      <div key={d.domain} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0' }}>
                        <span style={{ color, fontWeight: 600 }}>{d.domain}</span>
                        <span style={{ color: '#475569' }}>
                          {d.label ? `${d.label}` : '—'}
                          <span style={{ color: '#94a3b8', fontSize: 10, marginLeft: 4 }}>
                            ({d.n}{d.totalN > d.n ? ` of ${d.totalN}` : ''} stud{d.n === 1 && d.totalN === d.n ? 'y' : 'ies'})
                          </span>
                        </span>
                      </div>
                    );
                  })}
                  <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6 }}>
                    Sample-weighted median per additional hour, using each domain's most-common measure (studies matching the selected age, ±3yr).
                  </div>
                </div>
              )}
            </div>

            {/* Global evidence filters — narrow the whole analysis */}
            <div style={s.card}>
              <h2 style={{ ...s.cardTitle, marginBottom: 4 }}>
                <Search size={18} color="#4f46e5" />
                Evidence Filter
              </h2>
              <p style={s.cardHint}>Drives the domain effects &amp; charts →</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={s.sliderLabel}>Screen media</span>
                  <select value={contentFilter} onChange={(e) => setContentFilter(e.target.value)} style={s.filterSelect}>
                    <option value="All">All media</option>
                    {Object.entries(CONTENT_LABEL)
                      .filter(([, label]) => label)
                      .map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={s.sliderLabel}>Result</span>
                  <select value={sigFilter} onChange={(e) => setSigFilter(e.target.value)} style={s.filterSelect}>
                    <option value="All">Any result</option>
                    <option value="significant">Significant only</option>
                    <option value="notSignificant">Not significant</option>
                    <option value="unclear">Unclear</option>
                  </select>
                </label>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#94a3b8' }}>
                  <span>{evidenceBase.usable.toLocaleString()} studies in view{evidenceBase.doseUsable > 0 && evidenceBase.doseUsable < evidenceBase.usable ? ` (${evidenceBase.doseUsable.toLocaleString()} with dose data)` : ''}</span>
                  {(contentFilter !== 'All' || sigFilter !== 'All') && (
                    <button
                      onClick={() => { setContentFilter('All'); setSigFilter('All'); }}
                      style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', fontSize: 12, fontWeight: 600, padding: 0 }}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div style={s.infoCard}>
              <h3 style={{ ...s.cardTitle, color: '#fff', marginBottom: 8 }}>
                <Info size={20} color="#60a5fa" />
                What do these numbers mean?
              </h3>
              <p style={s.infoText}>
                Each card shows the <strong>median effect</strong> across the matching studies, normalized to a common scale (negative = worse outcomes) and <strong>weighted by study size and design</strong> so larger cohorts and stronger designs (RCTs &gt; cohort &gt; cross-sectional) count more. The <strong>IQR</strong> and <strong>n</strong> beneath it show how much the studies disagree and how many back the estimate — a wide band or a small n means the evidence is thin, not that the effect is precise. When too few studies match, the card reads <strong>—</strong> rather than guessing.
              </p>
            </div>
          </div>

          {/* Visualization */}
          <div style={s.vizCol}>

            {/* Impact Cards */}
            <div style={s.impactGrid}>
              {impactData.map((data) => {
                const Icon = data.icon;
                const { pooled, insufficient } = data;
                const color = insufficient ? '#94a3b8' : severityColor(pooled.median);
                const isSevere = !insufficient && pooled.median <= SEVERE_THRESHOLD;
                const isModerate = !insufficient && pooled.median <= MODERATE_THRESHOLD && pooled.median > SEVERE_THRESHOLD;
                const perHour = perHourBreakdown.find((p) => p.domain === data.domain);
                return (
                  <div key={data.domain} style={s.impactCard}>
                    <div style={{
                      ...s.impactIcon,
                      background: insufficient ? '#f1f5f9' : isSevere ? '#fef2f2' : isModerate ? '#fff7ed' : '#ecfdf5',
                      color,
                    }}>
                      <Icon size={24} />
                    </div>
                    <h3 style={s.impactTitle}>{data.domain}</h3>
                    <p style={s.impactLabel}>{data.label}</p>
                    <div style={{ ...s.impactValue, color }}>
                      {insufficient ? '—' : `${pooled.median > 0 ? '+' : ''}${pooled.median.toFixed(1)}%`}
                    </div>
                    <p style={s.impactStat}>
                      {insufficient
                        ? 'Limited data'
                        : `IQR ${pooled.p25.toFixed(0)} to ${pooled.p75.toFixed(0)} · ${pooled.studyCount} studies · ${pooled.findingCount} findings`}
                    </p>
                    {perHour && perHour.label && (
                      <p style={{ ...s.impactStat, color: DOMAIN_COLORS[data.domain], fontWeight: 700, marginTop: 4, borderTop: '1px solid #f1f5f9', paddingTop: 4 }}>
                        {perHour.label} /hr ({perHour.n})
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Evidence-base transparency strip */}
            <div style={s.evidenceStrip}>
              <span style={{ fontWeight: 700, color: '#475569' }}>Evidence base:</span>{' '}
              {evidenceBase.usable.toLocaleString()} studies in age band
              {evidenceBase.doseUsable > 0 && evidenceBase.doseUsable < evidenceBase.usable && (
                <span style={{ color: '#94a3b8' }}>
                  {' · '}{evidenceBase.doseUsable.toLocaleString()} with screen-time data
                </span>
              )}
              {evidenceBase.hasYears ? ` · ${evidenceBase.yearMin}–${evidenceBase.yearMax}` : ''}
              {evidenceBase.designs.length > 0 && (
                <span>
                  {' · '}
                  {evidenceBase.designs.map((d, i) => (
                    <span key={d.label}>
                      {i > 0 ? ' · ' : ''}
                      <strong style={{ color: '#334155' }}>{d.count}</strong> {d.label}
                    </span>
                  ))}
                </span>
              )}
              <span style={{ color: '#cbd5e1' }}> — stronger designs weighted higher.</span>
            </div>

            {/* Chart 1: data-driven domain breakdown (pooled median + IQR error bar) */}
            <div style={{ ...s.chartCard, height: 360 }}>
              <h2 style={s.cardTitle}>Domain Impact Breakdown</h2>
              <p style={{ fontSize: 12, color: '#94a3b8', margin: '-12px 0 8px 0' }}>
                Pooled median effect per domain among studies of the selected age, in view. Whiskers show the interquartile spread across studies.
              </p>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={impactData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="domain" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontWeight: 600, fontSize: 12 }} />
                    <YAxis domain={barRange} axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(val) => `${val}%`} />
                    <Tooltip
                      cursor={{ fill: '#f8fafc' }}
                      formatter={(value, _name, item) => {
                        const p = item?.payload;
                        if (p?.insufficient) return ['insufficient data', 'Impact'];
                        return [`${Number(value).toFixed(1)}% (${p?.pooled.studyCount} studies)`, 'Median impact'];
                      }}
                    />
                    <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={2} />
                    <Bar dataKey="impact" radius={[4, 4, 4, 4]} maxBarSize={50} isAnimationActive={false}>
                      {impactData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.insufficient ? '#cbd5e1' : severityColor(entry.impact)} />
                      ))}
                      <ErrorBar dataKey="spread" width={5} strokeWidth={1.5} stroke="#475569" />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Chart 2: data-driven dose-response matrix */}
            <DoseResponseChart data={scatterData} />

            {/* Age × hours dose grid (per-hour-slope extrapolation; sparse on purpose) */}
            <DoseAgeGrid perHourStudies={allPerHourStudies} corpusStudies={allStudies} age={age} screenTime={screenTime} />

          </div>
        </div>

        {/* Studies Panel */}
        {panelOpen && (
          <div style={s.panel}>
            <div style={s.panelHeader}>
              <h2 style={{ ...s.cardTitle, margin: 0 }}>
                <BookOpen size={18} />
                Included Research ({filteredStudies.length.toLocaleString()} of {allStudies.length.toLocaleString()})
              </h2>
              <button onClick={() => setPanelOpen(false)} style={s.closeBtn}>
                <X size={18} />
              </button>
            </div>

            <div style={s.panelFilters}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['All', ...DOMAINS] as const).map((d) => (
                  <button
                    key={d}
                    onClick={() => setDomainFilter(d)}
                    style={{
                      ...s.filterBtn,
                      background: domainFilter === d ? (DOMAIN_COLORS[d] || '#334155') : '#f1f5f9',
                      color: domainFilter === d ? '#fff' : '#64748b',
                    }}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: '#94a3b8' }} />
                <input
                  type="text"
                  placeholder="Search titles..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={s.searchInput}
                />
              </div>
            </div>

            <div style={s.panelList}>
              {filteredStudies.slice(0, 200).map((study) => {
                const impact = studyImpact(study);
                return (
                <div key={study.id} style={s.studyRow}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={s.studyTitle}>{study.title}</div>
                    <div style={s.studyMeta}>
                      Age: {study.meanAge.toFixed(1)}y &middot; {study.dailyHours.toFixed(1)}h/day
                      &middot; cited {study.citationScore}/10
                      {study.publicationYear ? ` · ${study.publicationYear}` : ''}
                      {study.studyDesign && DESIGN_LABEL[study.studyDesign] ? ` · ${DESIGN_LABEL[study.studyDesign]}` : ''}
                      {study.contentType && CONTENT_LABEL[study.contentType] ? ` · ${CONTENT_LABEL[study.contentType]}` : ''}
                      {study.significance === 'notSignificant' ? ' · n.s.' : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                    <span style={{
                      ...s.domainBadge,
                      background: DOMAIN_COLORS[study.domain] + '18',
                      color: DOMAIN_COLORS[study.domain],
                    }}>
                      {study.domain}
                    </span>
                    <span style={{
                      fontWeight: 700,
                      fontSize: 14,
                      color: impact == null ? '#94a3b8' : impact < 0 ? '#ef4444' : '#10b981',
                    }}>
                      {impact == null ? 'n/a' : `${impact > 0 ? '+' : ''}${impact.toFixed(1)}%`}
                    </span>
                  </div>
                </div>
                );
              })}
              {filteredStudies.length > 200 && (
                <p style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, padding: 16 }}>
                  Showing 200 of {filteredStudies.length.toLocaleString()} matching studies. Narrow your filter or search to see more.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    background: '#f8fafc',
    padding: '24px',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    color: '#1e293b',
  },
  container: { maxWidth: 1100, margin: '0 auto' },
  title: { fontSize: 32, fontWeight: 800, margin: '0 0 4px 0', color: '#0f172a' },
  subtitle: { fontSize: 16, color: '#64748b', margin: '0 0 32px 0' },
  grid: { display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 32 },
  controlsCol: { display: 'flex', flexDirection: 'column', gap: 24 },
  card: { background: '#fff', padding: 24, borderRadius: 16, border: '1px solid #e2e8f0' },
  cardTitle: { fontSize: 17, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 20px 0' },
  cardHint: { fontSize: 11, color: '#94a3b8', fontWeight: 600, margin: '0 0 18px 0' },
  sliderGroup: { marginBottom: 28 },
  sliderHeader: { display: 'flex', justifyContent: 'space-between', marginBottom: 8 },
  sliderLabel: { fontSize: 14, fontWeight: 600, color: '#334155' },
  badge: { fontSize: 13, fontWeight: 700, color: '#2563eb', background: '#eff6ff', padding: '2px 10px', borderRadius: 6 },
  slider: { width: '100%', height: 8, borderRadius: 8, background: '#e2e8f0', appearance: 'none', cursor: 'pointer', accentColor: '#2563eb' },
  sliderRange: { display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11, color: '#94a3b8', fontWeight: 500 },
  infoCard: { background: '#1e293b', padding: 24, borderRadius: 16 },
  infoText: { color: '#cbd5e1', fontSize: 13, lineHeight: 1.7, margin: 0 },
  vizCol: { display: 'flex', flexDirection: 'column', gap: 24 },
  impactGrid: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 },
  impactCard: { background: '#fff', padding: 16, borderRadius: 16, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' },
  impactIcon: { padding: 12, borderRadius: '50%', marginBottom: 12 },
  impactTitle: { fontSize: 13, fontWeight: 700, color: '#334155', margin: 0 },
  impactLabel: { fontSize: 11, color: '#64748b', margin: '2px 0 8px 0', height: 32 },
  impactValue: { fontSize: 24, fontWeight: 900 },
  impactStat: { fontSize: 10, color: '#94a3b8', margin: '4px 0 0 0', fontWeight: 600 },
  evidenceStrip: {
    background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12,
    padding: '10px 16px', fontSize: 12, color: '#64748b', lineHeight: 1.5,
  },
  guidelineBanner: {
    borderRadius: 10, padding: '12px 14px', marginTop: 4,
  },
  chartCard: { background: '#fff', padding: 24, borderRadius: 16, border: '1px solid #e2e8f0' },
  gridHeadCell: { padding: '6px 8px', textAlign: 'center', fontSize: 11, fontWeight: 600, color: '#64748b', borderBottom: '1px solid #e2e8f0' },
  gridCell: { padding: '8px', textAlign: 'center', borderBottom: '1px solid #f1f5f9' },
  scatterTooltip: { background: '#fff', padding: '10px 14px', borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' },
  toggleBtn: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '10px 18px', borderRadius: 10, border: '1px solid #e2e8f0',
    fontSize: 13, fontWeight: 600, cursor: 'pointer',
    transition: 'all 0.15s', whiteSpace: 'nowrap',
  },
  panel: {
    marginTop: 32, background: '#fff', borderRadius: 16,
    border: '1px solid #e2e8f0', overflow: 'hidden',
  },
  panelHeader: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '20px 24px', borderBottom: '1px solid #f1f5f9',
  },
  closeBtn: {
    background: 'none', border: 'none', cursor: 'pointer',
    color: '#94a3b8', padding: 4, borderRadius: 6,
  },
  panelFilters: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    flexWrap: 'wrap', gap: 12, padding: '14px 24px',
    borderBottom: '1px solid #f1f5f9',
  },
  filterBtn: {
    padding: '5px 14px', borderRadius: 8, border: 'none',
    fontSize: 12, fontWeight: 600, cursor: 'pointer',
    transition: 'all 0.15s',
  },
  searchInput: {
    padding: '8px 12px 8px 32px', borderRadius: 8,
    border: '1px solid #e2e8f0', fontSize: 13,
    width: 200, outline: 'none',
  },
  filterSelect: {
    padding: '8px 10px', borderRadius: 8,
    border: '1px solid #e2e8f0', fontSize: 13,
    color: '#475569', background: '#fff', outline: 'none', cursor: 'pointer',
  },
  panelList: {
    maxHeight: 500, overflowY: 'auto', padding: '8px 0',
  },
  studyRow: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '12px 24px', borderBottom: '1px solid #f8fafc',
    gap: 16,
  },
  studyTitle: {
    fontSize: 13, fontWeight: 500, color: '#1e293b',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  studyMeta: {
    fontSize: 11, color: '#94a3b8', marginTop: 2,
  },
  domainBadge: {
    padding: '3px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600,
  },
};
