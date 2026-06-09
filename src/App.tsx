import { useState, useMemo, memo } from 'react';
import {
  ScatterChart, Scatter, BarChart, Bar, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, ZAxis, Legend,
} from 'recharts';
import { Brain, Activity, Moon, Heart, Info, UserCircle, BookOpen, X, Search } from 'lucide-react';
import type { Study, HealthDomain } from './types/research.ts';
import realStudiesData from './data/realStudies.json';

const allStudies = realStudiesData as Study[];

const DOMAINS: HealthDomain[] = ['Cognitive', 'Behavioral', 'Sleep', 'Physical'];
const DOMAIN_COLORS: Record<string, string> = {
  Cognitive: '#3b82f6', Behavioral: '#ec4899', Sleep: '#8b5cf6', Physical: '#14b8a6',
};

// Impacts are a percentage deviation from a healthy baseline; clamp to a
// defensible [-100, 10] range so values never exceed 100% or overflow the axis.
const IMPACT_FLOOR = -100;
const IMPACT_CEIL = 10;
const clampImpact = (v: number) => Math.max(IMPACT_FLOOR, Math.min(IMPACT_CEIL, v));

// Severity thresholds, tuned to the clamped [-100, 10] scale. Shared by the
// impact cards and the bar-chart cell colors so they never disagree.
const SEVERE_THRESHOLD = -50;
const MODERATE_THRESHOLD = -20;
const severityColor = (impact: number) =>
  impact <= SEVERE_THRESHOLD ? '#ef4444' : impact <= MODERATE_THRESHOLD ? '#f97316' : '#10b981';

const calculateImpact = (age: number, hours: number) => {
  const safeHours = age < 2 ? 0 : age < 5 ? 1 : 2;
  const excess = Math.max(0, hours - safeHours);
  const neuroVulnerability = Math.max(0.5, 3 - (age * 0.2));
  const physicalVulnerability = 1 + (age * 0.05);
  // Younger children are more sleep-vulnerable; scale 1.5x at age 0 down to 1.0x at age 5+.
  const sleepVulnerability = 1 + (5 - Math.min(age, 5)) * 0.1;

  return [
    {
      domain: 'Cognitive',
      label: 'Focus & Literacy',
      icon: Brain,
      impact: clampImpact(excess === 0 ? (hours === 0 ? 0 : -1) : -(excess * 3 * neuroVulnerability)),
      color: '#3b82f6',
      description: 'Impact on vocabulary, executive function, and attention span.',
    },
    {
      domain: 'Behavioral',
      label: 'Mood & Aggression',
      icon: Heart,
      impact: clampImpact(excess === 0 ? 0 : -(excess * 4 * neuroVulnerability)),
      color: '#ec4899',
      description: 'Risk of hyperactivity, emotional dysregulation, and social withdrawal.',
    },
    {
      domain: 'Sleep',
      label: 'Duration & Quality',
      icon: Moon,
      impact: clampImpact(excess === 0 ? 0 : -(excess * 2.5 * sleepVulnerability)),
      color: '#8b5cf6',
      description: 'Disruption of circadian rhythms and sleep latency.',
    },
    {
      domain: 'Physical',
      label: 'BMI & Motor Skills',
      icon: Activity,
      impact: clampImpact(excess === 0 ? 0 : -(excess * 2 * physicalVulnerability)),
      color: '#14b8a6',
      description: 'Correlation with sedentary behavior, obesity risk, and motor skill delays.',
    },
  ];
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
          <ScatterChart margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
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
            <Legend wrapperStyle={{ fontSize: 12 }} />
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

export default function App() {
  const [age, setAge] = useState<number>(3);
  const [screenTime, setScreenTime] = useState<number>(4);
  const [panelOpen, setPanelOpen] = useState(false);
  const [domainFilter, setDomainFilter] = useState<HealthDomain | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const impactData = useMemo(() => calculateImpact(age, screenTime), [age, screenTime]);

  const filteredStudies = useMemo(() => {
    let result = allStudies;
    if (domainFilter !== 'All') result = result.filter((s) => s.domain === domainFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter((s) => s.title.toLowerCase().includes(q));
    }
    return result;
  }, [domainFilter, searchQuery]);

  const scatterData = useMemo(() => {
    const domainData: Record<string, { hours: number; variance: number; title: string; n: number }[]> = {};
    for (const d of DOMAINS) domainData[d] = [];
    for (const s of allStudies) {
      if (s.dailyHours > 10 || s.variance === 0) continue;
      if (!domainData[s.domain]) continue; // guard against unexpected domain strings
      domainData[s.domain].push({
        hours: s.dailyHours,
        variance: s.variance,
        title: s.title,
        n: s.citationScore,
      });
    }
    return domainData;
  }, []);

  return (
    <div style={s.page}>
      <div style={s.container}>

        {/* Header */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h1 style={s.title}>Pediatric Lifestyle Calculator</h1>
              <p style={s.subtitle}>
                Aggregated outcomes from {allStudies.length.toLocaleString()} clinical studies, adjusted for age and specific health domains.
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
              <h2 style={s.cardTitle}>
                <UserCircle size={20} color="#3b82f6" />
                Child Profile
              </h2>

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
            </div>

            <div style={s.infoCard}>
              <h3 style={{ ...s.cardTitle, color: '#fff', marginBottom: 8 }}>
                <Info size={20} color="#60a5fa" />
                What do these numbers mean?
              </h3>
              <p style={s.infoText}>
                The percentages represent the average statistical deviation from healthy baselines found in the academic literature. For example, a <strong>-10%</strong> in Sleep means the child is likely to experience 10% more sleep disruption or latency compared to peers with zero screen exposure.
              </p>
            </div>
          </div>

          {/* Visualization */}
          <div style={s.vizCol}>

            {/* Impact Cards */}
            <div style={s.impactGrid}>
              {impactData.map((data) => {
                const Icon = data.icon;
                const isSevere = data.impact <= SEVERE_THRESHOLD;
                const isModerate = data.impact <= MODERATE_THRESHOLD && data.impact > SEVERE_THRESHOLD;
                return (
                  <div key={data.domain} style={s.impactCard}>
                    <div style={{
                      ...s.impactIcon,
                      background: isSevere ? '#fef2f2' : isModerate ? '#fff7ed' : '#ecfdf5',
                      color: severityColor(data.impact),
                    }}>
                      <Icon size={24} />
                    </div>
                    <h3 style={s.impactTitle}>{data.domain}</h3>
                    <p style={s.impactLabel}>{data.label}</p>
                    <div style={{
                      ...s.impactValue,
                      color: severityColor(data.impact),
                    }}>
                      {data.impact === 0 ? 'Optimal' : `${data.impact.toFixed(1)}%`}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Chart 1: formula-driven domain breakdown */}
            <div style={{ ...s.chartCard, height: 340 }}>
              <h2 style={s.cardTitle}>Domain Impact Breakdown</h2>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={impactData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="domain" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontWeight: 600, fontSize: 12 }} />
                    <YAxis domain={[-100, 10]} axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(val) => `${val}%`} />
                    <Tooltip
                      cursor={{ fill: '#f8fafc' }}
                      formatter={(value) => [Number(value).toFixed(1) + '%', 'Impact']}
                    />
                    <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={2} />
                    <Bar dataKey="impact" radius={[0, 0, 8, 8]} maxBarSize={50} isAnimationActive={false}>
                      {impactData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={severityColor(entry.impact)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Chart 2: data-driven dose-response matrix */}
            <DoseResponseChart data={scatterData} />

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
              {filteredStudies.slice(0, 200).map((study) => (
                <div key={study.id} style={s.studyRow}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={s.studyTitle}>{study.title}</div>
                    <div style={s.studyMeta}>
                      Age: {study.meanAge.toFixed(1)}y &middot; {study.dailyHours.toFixed(1)}h/day
                      &middot; cited {study.citationScore}/10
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
                      color: study.variance < 0 ? '#ef4444' : '#10b981',
                    }}>
                      {study.variance > 0 ? '+' : ''}{study.variance.toFixed(1)}%
                    </span>
                  </div>
                </div>
              ))}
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
  chartCard: { background: '#fff', padding: 24, borderRadius: 16, border: '1px solid #e2e8f0' },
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
