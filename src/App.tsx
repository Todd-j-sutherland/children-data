import { useState, useEffect, memo, useMemo, useRef } from 'react';
import {
  ScatterChart, Scatter, BarChart, Bar, Cell, ErrorBar,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, ZAxis, Legend,
  Line, Area, ComposedChart,
} from 'recharts';
import { Brain, Activity, Moon, Heart, Info, UserCircle, BookOpen, X, Search } from 'lucide-react';
import type { HealthDomain } from './types/research.ts';
import appData from './data/appData.json';
import type { CellEstimate } from './lib/doseGrid.ts';

// ── Typed accessor helpers ──

const cards = appData.cards as Record<string, {
  domain: HealthDomain; label: string;
  pooled: { median: number; p25: number; p75: number; studyCount: number; findingCount: number; scope: string };
  impact: number; spread: number; insufficient: boolean;
  studyIds: string[];
}[]>;

const barRange = appData.barRange as unknown as Record<string, [number, number]>;
const evidence = appData.evidence as unknown as Record<string, {
  total: number; usable: number; doseUsable: number;
  designs: { label: string; count: number }[];
  hasYears: boolean; yearMin: number | null; yearMax: number | null;
}>;
const perHour = appData.perHour as Record<string, {
  domain: HealthDomain; n: number; totalN: number; label: string | null;
}[]>;
const scatter = appData.scatter as unknown as Record<string, Record<string, { hours: number; variance: number; n: number }[]>>;
const grid = appData.grid as unknown as Record<string, {
  domains: Record<string, CellEstimate[][]>;
  nativeNotes: Record<string, string | null>;
  studyCount: number;
  measuredBins: number;
  cellStudyIds: Record<string, string[][][]>;
}>;
const meta = appData.meta as { totalStudies: number; generatedAt: string };
const trends = appData.trends as unknown as {
  byHours: Record<string, Record<string, { h: number; y: number; lo: number; hi: number }[]>>;
  deviceOffsets: Record<string, { device: string; est: number; lo: number; hi: number }[]>;
  fit: Record<string, {
    modelA: { n: number; r2: number } | null;
    modelB: { n: number; r2: number; slopePerHour: number; slopeLo: number; slopeHi: number } | null;
  }>;
};

// ── Types & static data ──

const DOMAINS: HealthDomain[] = ['Cognitive', 'Behavioral', 'Sleep', 'Physical'];
const DOMAIN_COLORS: Record<string, string> = {
  Cognitive: '#3b82f6', Behavioral: '#ec4899', Sleep: '#8b5cf6', Physical: '#14b8a6',
};

const SEVERE_THRESHOLD = -50;
const MODERATE_THRESHOLD = -20;
const severityColor = (impact: number) =>
  impact <= SEVERE_THRESHOLD ? '#ef4444' : impact <= MODERATE_THRESHOLD ? '#f97316' : '#10b981';

const DOMAIN_META: Record<HealthDomain, { label: string; icon: typeof Brain; description: string }> = {
  Cognitive: { label: 'Focus & Literacy', icon: Brain, description: 'Vocabulary, executive function, and attention span.' },
  Behavioral: { label: 'Mood & Aggression', icon: Heart, description: 'Hyperactivity, emotional dysregulation, and social withdrawal.' },
  Sleep: { label: 'Duration & Quality', icon: Moon, description: 'Circadian rhythms and sleep latency.' },
  Physical: { label: 'BMI & Motor Skills', icon: Activity, description: 'Sedentary behavior, obesity risk, and motor-skill delays.' },
};

// Must match scripts' doseGrid.ts (the precomputed grid is built there).
const AGE_BANDS: [number, number][] = [[0, 2], [2, 5], [5, 9], [9, 18]];
const HOUR_BINS: [number, number][] = [[1, 2], [2, 4], [4, 99]];
const ageBandLabel = ([lo, hi]: [number, number]) => `${lo}–${hi}y`;
const hourBinLabel = ([lo, hi]: [number, number]) => (hi >= 90 ? `${lo}h+` : `${lo}–${hi}h`);

const DESIGN_LABEL: Record<string, string> = {
  rct: 'RCT', cohort: 'Cohort', crossSectional: 'Cross-sectional', caseControl: 'Case-control', review: 'Review', other: '',
};
const CONTENT_LABEL: Record<string, string> = {
  tv: 'TV', tablet: 'Tablet', mobile: 'Mobile', computer: 'Computer', gaming: 'Gaming', educational: 'Educational', mixed: 'Mixed', unspecified: '',
};

// ── AAP guideline ──

type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Very High';
function guidelineStatus(age: number, hours: number): {
  level: RiskLevel; max: number; headline: string; detail: string;
} {
  const max = age < 2 ? 0 : age < 5 ? 1 : 2;
  const ageBand = age < 2 ? 'under age 2' : age < 5 ? 'ages 2–5' : 'ages 6+';
  if (hours <= max) {
    return { level: 'Low', max, headline: 'Within the AAP guideline',
      detail: max === 0 ? 'No recreational screen time is advised under age 2 (video chat aside).' : `At or below the ~${max} h/day guideline for ${ageBand}.` };
  }
  if (age < 2) {
    return { level: hours <= 1 ? 'High' : 'Very High', max, headline: 'Above the AAP guideline',
      detail: `The AAP advises avoiding recreational screen media under age 2. ${hours} h/day is well above that.` };
  }
  const over = hours - max;
  const ratio = hours / max;
  const level: RiskLevel = ratio <= 1.5 ? 'Moderate' : ratio <= 3 ? 'High' : 'Very High';
  return { level, max, headline: 'Above the AAP guideline',
    detail: `${hours} h/day is ${over.toFixed(1)} h over the ~${max} h/day guideline for ${ageBand} (${ratio.toFixed(1)}× the limit).` };
}
const RISK_COLORS: Record<RiskLevel, { fg: string; bg: string }> = {
  'Low': { fg: '#10b981', bg: '#ecfdf5' }, 'Moderate': { fg: '#f59e0b', bg: '#fffbeb' }, 'High': { fg: '#f97316', bg: '#fff7ed' }, 'Very High': { fg: '#ef4444', bg: '#fef2f2' },
};

// ── Responsive hook ──

function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 920px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 920px)');
    const handler = (e: MediaQueryListEvent) => setNarrow(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return narrow;
}

// ── DoseResponseChart ──

type ScatterPoint = { hours: number; variance: number; n: number };

const DoseResponseChart = memo(function DoseResponseChart({ data }: { data: Record<string, ScatterPoint[]> }) {
  const hasData = DOMAINS.some((d) => data[d]?.length > 0);
  if (!hasData) return <div style={s.chartCard}><h2 style={s.cardTitle}>Dose-Response Matrix</h2><p style={s.caption}>No dose data available for current filter.</p></div>;
  return (
    <div style={{ ...s.chartCard, height: 360 }}>
      <h2 style={s.cardTitle}>Dose-Response Matrix: Screen Time vs. Outcome</h2>
      <p style={s.caption}>Each dot = one study. Size reflects citation weight. Color = health domain.</p>
      <p style={{ fontSize: 11, color: '#cbd5e1', margin: '0 0 8px 0', fontStyle: 'italic' }}>
        Exploratory view — not a fitted dose-response curve.
      </p>
      <div style={{ width: '100%', height: 270 }}>
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 8, right: 20, left: 0, bottom: 28 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis type="number" dataKey="hours" unit=" hrs" domain={[0, 10]} tick={{ fontSize: 12, fill: '#64748b' }}
              label={{ value: 'Daily Screen Time (hours)', position: 'bottom', offset: 0, style: { fontSize: 12, fill: '#64748b' } }} />
            <YAxis type="number" dataKey="variance" unit="%" domain={[-100, 60]} tickCount={9} tick={{ fontSize: 12, fill: '#64748b' }}
              label={{ value: 'Outcome Variance (%)', angle: -90, position: 'left', style: { fontSize: 12, fill: '#64748b' } }} />
            <ZAxis type="number" dataKey="n" range={[15, 160]} />
            <ReferenceLine y={0} stroke="#334155" strokeWidth={1.5} />
            <Tooltip cursor={{ strokeDasharray: '3 3' }} content={({ payload }) => {
              if (!payload || payload.length === 0) return null;
              const d = payload[0]?.payload; if (!d) return null;
              return (<div style={s.scatterTooltip}><div style={{ fontSize: 11, color: '#64748b' }}>{d.hours.toFixed(1)} h/day &middot; Variance: {d.variance > 0 ? '+' : ''}{d.variance.toFixed(1)}%</div><div style={{ fontSize: 11, color: '#94a3b8' }}>Citation weight: {d.n}/10</div></div>);
            }} />
            <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
            {DOMAINS.map((domain) => (<Scatter key={domain} name={domain} data={data[domain]} fill={DOMAIN_COLORS[domain]} fillOpacity={0.45} stroke={DOMAIN_COLORS[domain]} strokeWidth={0.3} isAnimationActive={false} />))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

// ── DoseMatrix — 4-panel age×hours heatmap ──

const DoseMatrix = memo(function DoseMatrix({
  gridData, onCellClick, narrow,
}: {
  gridData: NonNullable<typeof grid[string]>;
  onCellClick?: (label: string, ids: string[], total: number) => void;
  narrow: boolean;
}) {
  return (
    <div style={s.chartCard}>
      <h2 style={s.cardTitle}>Screen Time × Age — Outcome Severity by Domain</h2>
      <p style={{ ...s.caption, marginBottom: 4 }}>
        Each cell = the median effect of that screen-time band vs a low-use baseline
        (≤1–2h/day), for studies of children that age. Anchored, n-gated (≥5),
        exploratory — observational, not causal. Grey = too few studies.
      </p>

      <div style={{
        display: 'grid',
        gridTemplateColumns: narrow ? '1fr' : '1fr 1fr',
        gap: 16,
      }}>
        {DOMAINS.map((domain) => {
          const cells = gridData.domains[domain] ?? [];
          const idsGrid = gridData.cellStudyIds?.[domain] ?? [];
          return (
            <div key={domain} style={{ background: '#fff', borderRadius: 12, padding: 12, border: '1px solid #e2e8f0' }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: DOMAIN_COLORS[domain], marginBottom: 8 }}>{domain}</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
                <thead>
                  <tr>
                    <th style={{ ...s.gridHeadCell, textAlign: 'left', fontSize: 10 }}>Age\\h</th>
                    {HOUR_BINS.map((h, ci) => (
                      <th key={ci} style={{ ...s.gridHeadCell, fontSize: 10 }}>{hourBinLabel(h)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cells.map((row, ri) => (
                    <tr key={ri}>
                      <td style={{ ...s.gridCell, textAlign: 'left', fontWeight: 600, color: '#475569', fontSize: 10 }}>
                        {ageBandLabel(AGE_BANDS[ri])}
                      </td>
                      {row.map((cell, ci) => {
                        const cellIds = Array.isArray(idsGrid[ri]?.[ci]) ? idsGrid[ri][ci] as unknown as string[] : [];
                        const hasData = cell.value !== null && cell.source === 'measured';
                        const bg = hasData
                          ? cell.value! <= -30 ? '#dc2626' : cell.value! <= -15 ? '#ef4444' : cell.value! <= -5 ? '#f97316' : cell.value! < 0 ? '#f59e0b' : cell.value! === 0 ? '#94a3b8' : '#10b981'
                          : '#f1f5f9';
                        const textColor = hasData && cell.value! <= -5 ? '#fff' : '#475569';
                        const clickable = hasData && cellIds.length > 0;
                        return (
                          <td
                            key={ci}
                            onClick={() => {
                              if (clickable && onCellClick) onCellClick(
                                `${domain} · ${ageBandLabel(AGE_BANDS[ri])} × ${hourBinLabel(HOUR_BINS[ci])}`,
                                cellIds, cell.n ?? 0,
                              );
                            }}
                            style={{
                              ...s.gridCell, padding: '4px 6px', fontSize: 10,
                              background: bg, color: textColor, borderRadius: 4,
                              cursor: clickable ? 'pointer' : undefined,
                              transition: 'opacity 0.15s',
                            }}
                            onMouseEnter={(e) => { if (clickable) (e.target as HTMLElement).style.opacity = '0.85'; }}
                            onMouseLeave={(e) => { if (clickable) (e.target as HTMLElement).style.opacity = '1'; }}
                          >
                            {!hasData ? '—' : <><span style={{ fontWeight: 700 }}>{cell.value! > 0 ? '+' : ''}{cell.value!.toFixed(0)}%</span><div style={{ fontSize: 8, opacity: 0.7 }}>n={cell.n}</div></>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>

      {/* Color legend */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 10, color: '#94a3b8' }}>
        <span>Worse ←</span>
        {[['#dc2626','≤-30%'],['#ef4444','-30..-15'],['#f97316','-15..-5'],['#f59e0b','-5..0'],['#94a3b8','0'],['#10b981','>0']].map(([color, label]) => (
          <span key={color as string} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 3, background: color as string }} />
            <span>{label}</span>
          </span>
        ))}
        <span>→ Better</span>
        <span style={{ marginLeft: 8 }}>| Grey = insufficient data</span>
      </div>
    </div>
  );
});

// ── Study index row type ──

interface StudyIndexRow {
  id: string; title: string; domain: HealthDomain; meanAge: number; dailyHours: number;
  citationScore: number; publicationYear: number; studyDesign: string; contentType: string;
  significance: string; impact: number | null;
}

// ── App ──

export default function App() {
  const [age, setAge] = useState<number>(3);
  const [screenTime, setScreenTime] = useState<number>(4);
  const [panelOpen, setPanelOpen] = useState(false);
  const [domainFilter, setDomainFilter] = useState<HealthDomain | 'All'>('All');
  const [contentFilter, setContentFilter] = useState<string>('All');
  const [sigFilter, setSigFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [provenance, setProvenance] = useState<{ label: string; ids: string[]; total: number } | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const narrow = useIsNarrow();

  // Lazy-loaded study index
  const [studyIndex, setStudyIndex] = useState<StudyIndexRow[] | null>(null);
  const [indexLoading, setIndexLoading] = useState(false);

  useEffect(() => {
    if (panelOpen && !studyIndex && !indexLoading) {
      setIndexLoading(true);
      fetch('/studyIndex.json')
        .then((res) => res.json())
        .then((data: StudyIndexRow[]) => setStudyIndex(data))
        .catch(() => setStudyIndex([]))
        .finally(() => setIndexLoading(false));
    }
  }, [panelOpen, studyIndex, indexLoading]);

  // Precomputed lookups
  const key = `${contentFilter}|${sigFilter}`;
  const ageKey = `${key}|${age}`;

  const cardEntries = cards[ageKey] ?? [];
  const impactData = cardEntries.map((d) => {
    const domainMeta = DOMAIN_META[d.domain];
    return { ...d, icon: domainMeta.icon, label: domainMeta.label, studyIds: d.studyIds };
  });

  const barBounds: [number, number] = barRange[ageKey] ?? [-20, 10];
  const evidenceBase = evidence[ageKey] ?? { total: meta.totalStudies, usable: 0, doseUsable: 0, designs: [], hasYears: false, yearMin: 0, yearMax: 0 };
  const perHourBreakdown = perHour[String(age)] ?? [];
  const scatterData = scatter[key] ?? {};
  const gridData = grid[String(age)];
  const trendsByAge = trends.byHours[String(age)] ?? {};
  const nB = Math.max(...DOMAINS.map((d) => trends.fit[d]?.modelB?.n ?? 0));

  const guideline = guidelineStatus(age, screenTime);

  // Open provenance
  const showProvenance = (label: string, ids: string[], total: number) => {
    setProvenance({ label, ids, total });
    setPanelOpen(true);
    setTimeout(() => panelRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
  };

  // Panel filtering
  const filteredStudies = useMemo(() => {
    if (!studyIndex) return [];
    let result = studyIndex;
    if (provenance) {
      const idSet = new Set(provenance.ids);
      result = result.filter((s) => idSet.has(s.id.split('/').pop() ?? ''));
    } else {
      if (contentFilter !== 'All') result = result.filter((s) => s.contentType === contentFilter);
      if (sigFilter !== 'All') result = result.filter((s) => s.significance === sigFilter);
    }
    if (domainFilter !== 'All') result = result.filter((s) => s.domain === domainFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter((s) => s.title.toLowerCase().includes(q));
    }
    return result;
  }, [studyIndex, contentFilter, sigFilter, domainFilter, searchQuery, provenance]);

  const formattedDate = meta.generatedAt ? meta.generatedAt.slice(0, 10) : '';

  return (
    <div style={s.page}>
      <style>{`@keyframes skelPulse{0%,100%{opacity:0.3}50%{opacity:0.6}}.skel{animation:skelPulse 1.5s infinite;background:#e2e8f0;border-radius:6px;height:14px;margin:6px 0}`}</style>
      <div style={s.container}>

        {/* Header */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h1 style={s.title}>Pediatric Lifestyle Calculator</h1>
              <p style={s.subtitle}>Median measured effect across {meta.totalStudies.toLocaleString()} studies, pooled by health domain and weighted by study quality.</p>
              <p style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 0 0', fontVariantNumeric: 'tabular-nums' }}>
                {meta.totalStudies.toLocaleString()} studies &middot; 20,440 findings &middot; {(() => { let ci = 0; for (const s of Object.values(cards)) for (const d of s) if (d.pooled?.scope) ci += d.pooled.findingCount; return ci; })()} evidence points &middot; updated {formattedDate}
              </p>
            </div>
            <button onClick={() => { setPanelOpen(!panelOpen); if (provenance) setProvenance(null); }} style={{ ...s.toggleBtn, background: panelOpen ? '#1e293b' : '#fff', color: panelOpen ? '#fff' : '#334155' }}>
              <BookOpen size={18} />{panelOpen ? 'Hide Studies' : 'View Studies'}
            </button>
          </div>
        </div>

        <div style={{ ...s.grid, gridTemplateColumns: narrow ? '1fr' : '1fr 2fr' }}>

          {/* Controls */}
          <div style={{ ...s.controlsCol, position: narrow ? 'static' : 'sticky', top: narrow ? undefined : 24, alignSelf: narrow ? undefined : 'start' }}>
            <div style={s.card}>
              <h2 style={{ ...s.cardTitle, marginBottom: 4 }}><UserCircle size={20} color="#3b82f6" />Child Profile</h2>
              <p style={s.cardHint}>Age and screen time both narrow the studies shown →</p>
              <div style={s.sliderGroup}>
                <div style={s.sliderHeader}><label style={s.sliderLabel}>Age (Years)</label><span style={s.badge}>{age} yrs</span></div>
                <input type="range" min="0" max="12" step="1" value={age} onChange={(e) => setAge(parseInt(e.target.value))} style={s.slider} />
                <div style={s.sliderRange}><span>Infant</span><span>School Age</span></div>
              </div>
              <div style={s.sliderGroup}>
                <div style={s.sliderHeader}><label style={s.sliderLabel}>Daily Screen Time</label><span style={{ ...s.badge, background: '#eef2ff', color: '#4f46e5' }}>{screenTime} hrs</span></div>
                <input type="range" min="0" max="10" step="0.5" value={screenTime} onChange={(e) => setScreenTime(parseFloat(e.target.value))} style={{ ...s.slider, accentColor: '#4f46e5' }} />
                <div style={s.sliderRange}><span>None</span><span>Excessive (10h+)</span></div>
              </div>
              <div style={{ ...s.guidelineBanner, background: RISK_COLORS[guideline.level].bg }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b' }}>Screen-time exposure</span>
                  <span style={{ fontSize: 20, fontWeight: 900, color: RISK_COLORS[guideline.level].fg }}>{guideline.level}</span>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: RISK_COLORS[guideline.level].fg, marginTop: 6 }}>{guideline.headline}</div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 2, lineHeight: 1.4 }}>{guideline.detail}</div>
                <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6 }}>Based on AAP guidance — separate from the study medians on the right.</div>
              </div>
              {perHourBreakdown.some((d: any) => d.n > 0) && (
                <div style={{ ...s.guidelineBanner, background: '#f8fafc' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 6 }}>Per additional hour of screen time (age ~{age}):</div>
                  {perHourBreakdown.map((d: any) => {
                    const color = DOMAIN_COLORS[d.domain];
                    return (<div key={d.domain} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0' }}>
                      <span style={{ color, fontWeight: 600 }}>{d.domain}</span>
                      <span style={{ color: '#475569' }}>{d.label ? `${d.label}` : '—'}<span style={{ color: '#94a3b8', fontSize: 10, marginLeft: 4 }}>({d.n}{d.totalN > d.n ? ` of ${d.totalN}` : ''} stud{d.n === 1 && d.totalN === d.n ? 'y' : 'ies'})</span></span>
                    </div>);
                  })}
                  <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6 }}>Sample-weighted median per additional hour, studies matching age ±3yr.</div>
                </div>
              )}
            </div>

            <div style={s.card}>
              <h2 style={{ ...s.cardTitle, marginBottom: 4 }}><Search size={18} color="#4f46e5" />Evidence Filter</h2>
              <p style={s.cardHint}>Drives the domain effects &amp; charts →</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={s.sliderLabel}>Screen media</span>
                  <select value={contentFilter} onChange={(e) => setContentFilter(e.target.value)} style={s.filterSelect}>
                    <option value="All">All media</option>
                    {Object.entries(CONTENT_LABEL).filter(([, l]) => l).map(([v, l]) => (<option key={v} value={v}>{l}</option>))}
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={s.sliderLabel}>Result</span>
                  <select value={sigFilter} onChange={(e) => setSigFilter(e.target.value)} style={s.filterSelect}>
                    <option value="All">Any result</option><option value="significant">Significant only</option><option value="notSignificant">Not significant</option><option value="unclear">Unclear</option>
                  </select>
                </label>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#94a3b8' }}>
                  <span>{evidenceBase.usable.toLocaleString()} studies in view{evidenceBase.doseUsable > 0 && evidenceBase.doseUsable < evidenceBase.usable ? ` (${evidenceBase.doseUsable.toLocaleString()} with dose data)` : ''}</span>
                  {(contentFilter !== 'All' || sigFilter !== 'All') && (<button onClick={() => { setContentFilter('All'); setSigFilter('All'); }} style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', fontSize: 12, fontWeight: 600, padding: 0 }}>Reset</button>)}
                </div>
              </div>
            </div>

            <div style={s.infoCard}>
              <h3 style={{ ...s.cardTitle, color: '#fff', marginBottom: 8 }}><Info size={20} color="#60a5fa" />What do these numbers mean?</h3>
              <p style={s.infoText}>Each card shows the <strong>median effect</strong> across the matching studies, normalized to a common scale (negative = worse outcomes) and <strong>weighted by study size and design</strong>. The <strong>IQR</strong> and <strong>n</strong> show how much studies disagree. Click any card or cell to see its evidence.</p>
            </div>
          </div>

          {/* Visualization */}
          <div style={s.vizCol}>

            {/* Impact Cards */}
            <div style={s.impactGrid}>
              {impactData.map((data: any) => {
                const Icon = data.icon;
                const { pooled, insufficient } = data;
                const color = insufficient ? '#94a3b8' : severityColor(pooled.median);
                const isSevere = !insufficient && pooled.median <= SEVERE_THRESHOLD;
                const isModerate = !insufficient && pooled.median <= MODERATE_THRESHOLD && pooled.median > SEVERE_THRESHOLD;
                const perHour = perHourBreakdown.find((p: any) => p.domain === data.domain);
                const label = `${data.domain} · age ${age} · ${contentFilter === 'All' ? 'All media' : CONTENT_LABEL[contentFilter] || contentFilter}`;
                return (
                  <div key={data.domain} style={{ ...s.impactCard, cursor: data.studyIds?.length ? 'pointer' : undefined, border: data.studyIds?.length ? '1px solid #e2e8f0' : '1px solid #e2e8f0' }}
                    onClick={() => { if (data.studyIds?.length) showProvenance(label, data.studyIds, pooled.studyCount); }}
                    onMouseEnter={(e) => { if (data.studyIds?.length) (e.currentTarget as HTMLElement).style.borderColor = '#4f46e5'; }}
                    onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.borderColor = '#e2e8f0'; }}
                  >
                    <div style={{ ...s.impactIcon, background: insufficient ? '#f1f5f9' : isSevere ? '#fef2f2' : isModerate ? '#fff7ed' : '#ecfdf5', color }}>
                      <Icon size={24} />
                    </div>
                    <h3 style={s.impactTitle}>{data.domain}</h3>
                    <p style={s.impactLabel}>{data.label}</p>
                    <div style={{ ...s.impactValue, color, fontVariantNumeric: 'tabular-nums' }}>{insufficient ? '—' : `${pooled.median > 0 ? '+' : ''}${pooled.median.toFixed(1)}%`}</div>
                    <p style={s.impactStat}>{insufficient ? 'Limited data' : `IQR ${pooled.p25.toFixed(0)} to ${pooled.p75.toFixed(0)} · ${pooled.studyCount} studies · ${pooled.findingCount} findings`}</p>
                    {perHour && perHour.label && (<p style={{ ...s.impactStat, color: DOMAIN_COLORS[data.domain], fontWeight: 700, marginTop: 4, borderTop: '1px solid #f1f5f9', paddingTop: 4 }}>{perHour.label} /hr ({perHour.n})</p>)}
                  </div>
                );
              })}
            </div>

            {/* Evidence strip */}
            <div style={s.evidenceStrip}>
              <span style={{ fontWeight: 700, color: '#475569' }}>Evidence base:</span>{' '}
              {evidenceBase.usable.toLocaleString()} studies in age band
              {evidenceBase.doseUsable > 0 && evidenceBase.doseUsable < evidenceBase.usable && (<span style={{ color: '#94a3b8' }}>{' · '}{evidenceBase.doseUsable.toLocaleString()} with screen-time data</span>)}
              {evidenceBase.hasYears ? ` · ${evidenceBase.yearMin}–${evidenceBase.yearMax}` : ''}
              {evidenceBase.designs.length > 0 && (<span>{' · '}{evidenceBase.designs.map((d: any, i: number) => (<span key={d.label}>{i > 0 ? ' · ' : ''}<strong style={{ color: '#334155' }}>{d.count}</strong> {d.label}</span>))}</span>)}
              <span style={{ color: '#cbd5e1' }}> — stronger designs weighted higher.</span>
            </div>

            {/* Domain Impact Breakdown */}
            <div style={{ ...s.chartCard, height: 360 }}>
              <h2 style={s.cardTitle}>Domain Impact Breakdown</h2>
              <p style={s.caption}>Pooled median effect per domain. Click a bar to view its evidence.</p>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={impactData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="domain" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontWeight: 600, fontSize: 12 }} />
                    <YAxis domain={barBounds} axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(val) => `${val}%`} />
                    <Tooltip cursor={{ fill: '#f8fafc' }} formatter={(value, _name, item) => {
                      const p = item?.payload; if (p?.insufficient) return ['insufficient data', 'Impact'];
                      return [`${Number(value).toFixed(1)}% (${p?.pooled.studyCount} studies)`, 'Median impact'];
                    }} />
                    <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={2} />
                    <Bar dataKey="impact" radius={[4, 4, 4, 4]} maxBarSize={50} isAnimationActive={false}
                      onClick={(entry: any) => { if (entry?.studyIds?.length) showProvenance(`${entry.domain} · age ${age}`, entry.studyIds, entry.pooled?.studyCount ?? 0); }}
                      cursor="pointer"
                    >
                      {impactData.map((entry: any, index: number) => (<Cell key={`cell-${index}`} fill={entry.insufficient ? '#cbd5e1' : severityColor(entry.impact)} />))}
                      <ErrorBar dataKey="spread" width={5} strokeWidth={1.5} stroke="#475569" />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Exploratory Trends */}
            {Object.keys(trendsByAge).length > 0 && (() => {
              const domainEntries = DOMAINS.filter((d) => trendsByAge[d]).map((d) => ({ domain: d, data: trendsByAge[d], fit: trends.fit[d] }));
              if (domainEntries.length === 0) return null;
              let bandDomain: string | null = null; let maxAbsSlope = 0;
              for (const de of domainEntries) { const slope = Math.abs(de.fit?.modelB?.slopePerHour ?? 0); if (slope > maxAbsSlope) { maxAbsSlope = slope; bandDomain = de.domain; } }
              return (
                <div style={{ ...s.chartCard, height: 420 }}>
                  <h2 style={s.cardTitle}>Exploratory Trends — meta-regression</h2>
                  <p style={s.caption}>Exploratory meta-regression — observational, not causal. The dose trend is fitted on {nB} within-study dose-category contrasts from full-text papers (each vs that paper's own low-exposure reference group). Wide bands and low R² mean the literature does not pin this down.</p>
                  <div style={{ width: '100%', height: 280 }}>
                    <ResponsiveContainer>
                      <ComposedChart margin={{ top: 8, right: 20, left: 0, bottom: 28 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                        <XAxis type="number" dataKey="h" domain={[0, 8]} tickCount={9} tick={{ fontSize: 11, fill: '#64748b' }} label={{ value: 'Daily Screen Time (hours)', position: 'bottom', offset: 0, style: { fontSize: 11, fill: '#64748b' } }} />
                        <YAxis type="number" dataKey="y" domain={[-30, 20]} tickCount={6} tick={{ fontSize: 11, fill: '#64748b' }} label={{ value: 'Predicted effect (%)', angle: -90, position: 'left', style: { fontSize: 11, fill: '#64748b' } }} />
                        <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={1} />
                        <Tooltip formatter={(value) => `${Number(value).toFixed(1)}%`} labelFormatter={(h) => `${Number(h).toFixed(1)} h/day`} />
                        <Legend verticalAlign="top" height={24} wrapperStyle={{ fontSize: 11 }} />
                        {domainEntries.map((de) => (<Line key={de.domain} name={de.domain} data={de.data} type="monotone" dataKey="y" stroke={DOMAIN_COLORS[de.domain]} strokeWidth={2} dot={false} isAnimationActive={false} />))}
                        {bandDomain && (() => { const bd = domainEntries.find((de) => de.domain === bandDomain); if (!bd) return null;
                          return (<><Area name={`${bandDomain} 95% CI`} data={bd.data} type="monotone" dataKey="hi" stroke="none" fill={DOMAIN_COLORS[bandDomain]} fillOpacity={0.08} isAnimationActive={false} legendType="none" /><Area data={bd.data} type="monotone" dataKey="lo" stroke="none" fill={DOMAIN_COLORS[bandDomain]} fillOpacity={0.08} isAnimationActive={false} legendType="none" /></>); })()}
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                  <div style={{ fontSize: 11, color: '#64748b', marginTop: 8, lineHeight: 1.6, fontVariantNumeric: 'tabular-nums' }}>
                    {domainEntries.map((de) => { const mb = de.fit?.modelB; const slopeText = mb ? `${mb.slopePerHour.toFixed(1)}%/h (95% CI ${mb.slopeLo.toFixed(1)} to ${mb.slopeHi.toFixed(1)}) · n=${mb.n} · R²=${mb.r2.toFixed(3)}` : 'insufficient data';
                      return (<div key={de.domain} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}><span style={{ color: DOMAIN_COLORS[de.domain], fontWeight: 600, minWidth: 80 }}>{de.domain}</span><span>{slopeText}</span></div>); })}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
                    Device offsets vs TV:{' '}
                    {(() => { const allOffsets: { device: string; est: number; lo: number; hi: number; domain: string }[] = [];
                      for (const d of DOMAINS) { for (const o of (trends.deviceOffsets[d] ?? [])) { if (o.lo > 0 || o.hi < 0) allOffsets.push({ ...o, domain: d }); } }
                      if (allOffsets.length === 0) return <span style={{ color: '#cbd5e1' }}>none distinguishable</span>;
                      return allOffsets.map((o, i) => (<span key={i} style={{ display: 'inline-block', margin: '2px 4px', padding: '1px 8px', borderRadius: 6, fontSize: 10, fontWeight: 600, background: DOMAIN_COLORS[o.domain] + '18', color: DOMAIN_COLORS[o.domain], fontVariantNumeric: 'tabular-nums' }}>{o.device} {o.est > 0 ? '+' : ''}{o.est.toFixed(1)}%</span>)); })()}
                  </div>
                </div>
              );
            })()}

            {/* Dose Matrix — 4-panel anchored heatmap */}
            {gridData && <DoseMatrix gridData={gridData} onCellClick={showProvenance} narrow={narrow} />}

            {/* Dose-Response scatter */}
            <DoseResponseChart data={scatterData} />

          </div>
        </div>

        {/* Studies Panel */}
        {panelOpen && (
          <div style={s.panel} ref={panelRef}>
            <div style={s.panelHeader}>
              <h2 style={{ ...s.cardTitle, margin: 0 }}><BookOpen size={18} />Included Research ({filteredStudies.length.toLocaleString()} of {studyIndex ? studyIndex.length.toLocaleString() : '…'})</h2>
              <button onClick={() => { setPanelOpen(false); setProvenance(null); }} style={s.closeBtn}><X size={18} /></button>
            </div>

            {provenance && (
              <div style={{ padding: '12px 24px', borderBottom: '1px solid #f1f5f9', background: '#eef2ff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#4f46e5' }}>Evidence for: {provenance.label} — {provenance.ids.length} of {provenance.total} studies shown</span>
                <button onClick={() => setProvenance(null)} style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', fontSize: 12, fontWeight: 600, textDecoration: 'underline' }}>Show all</button>
              </div>
            )}

            {!provenance && (
              <div style={s.panelFilters}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['All', ...DOMAINS] as const).map((d) => (<button key={d} onClick={() => setDomainFilter(d)} style={{ ...s.filterBtn, background: domainFilter === d ? (DOMAIN_COLORS[d] || '#334155') : '#f1f5f9', color: domainFilter === d ? '#fff' : '#64748b' }}>{d}</button>))}
                </div>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: '#94a3b8' }} />
                  <input type="text" placeholder="Search titles..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} style={s.searchInput} />
                </div>
              </div>
            )}

            <div style={s.panelList}>
              {indexLoading ? (
                <div style={{ padding: 24 }}>
                  {[1, 2, 3].map((i) => (<div key={i} style={{ display: 'flex', gap: 16, padding: '14px 24px', borderBottom: '1px solid #f8fafc', alignItems: 'center' }}>
                    <div style={{ flex: 1 }}><div className="skel" style={{ width: '70%' }} /><div className="skel" style={{ width: '40%' }} /></div>
                    <div className="skel" style={{ width: 60, height: 28, borderRadius: 6 }} />
                    <div className="skel" style={{ width: 50 }} />
                  </div>))}
                </div>
              ) : (
                <>
                  {filteredStudies.slice(0, 200).map((study) => {
                    const impact = study.impact;
                    return (<div key={study.id} style={s.studyRow}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <a href={study.id} target="_blank" rel="noopener noreferrer" style={{ ...s.studyTitle, textDecoration: 'none', color: '#1e293b' }} onMouseEnter={(e) => (e.target as HTMLElement).style.color = '#2563eb'} onMouseLeave={(e) => (e.target as HTMLElement).style.color = '#1e293b'}>
                          {study.title} <span style={{ fontSize: 10, verticalAlign: 'super' }}>↗</span>
                        </a>
                        <div style={s.studyMeta}>
                          Age: {study.meanAge.toFixed(1)}y &middot; {study.dailyHours.toFixed(1)}h/day &middot; cited {study.citationScore}/10
                          {study.publicationYear ? ` · ${study.publicationYear}` : ''}
                          {study.studyDesign && DESIGN_LABEL[study.studyDesign] ? ` · ${DESIGN_LABEL[study.studyDesign]}` : ''}
                          {study.contentType && CONTENT_LABEL[study.contentType] ? ` · ${CONTENT_LABEL[study.contentType]}` : ''}
                          {study.significance === 'notSignificant' ? ' · n.s.' : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                        <span style={{ ...s.domainBadge, background: DOMAIN_COLORS[study.domain] + '18', color: DOMAIN_COLORS[study.domain] }}>{study.domain}</span>
                        <span style={{ fontWeight: 700, fontSize: 14, color: impact == null ? '#94a3b8' : impact < 0 ? '#ef4444' : '#10b981', fontVariantNumeric: 'tabular-nums' }}>
                          {impact == null ? 'n/a' : `${impact > 0 ? '+' : ''}${impact.toFixed(1)}%`}
                        </span>
                      </div>
                    </div>);
                  })}
                  {filteredStudies.length > 200 && (<p style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, padding: 16 }}>Showing 200 of {filteredStudies.length.toLocaleString()} matching studies. Narrow your filter or search to see more.</p>)}
                </>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div style={{ textAlign: 'center', padding: '32px 0 16px', color: '#94a3b8', fontSize: 11, borderTop: '1px solid #e2e8f0', marginTop: 32 }}>
          Evidence from OpenAlex · Europe PMC · CORE · open-access full texts<br />
          Exploratory, observational evidence — not medical advice.<br />
          Built {formattedDate}
        </div>

      </div>
    </div>
  );
}

// ── Styles ──

const s: Record<string, React.CSSProperties> = {
  page: { minHeight: '100vh', background: '#f8fafc', padding: '24px', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: '#1e293b' },
  container: { maxWidth: 1100, margin: '0 auto' },
  title: { fontSize: 32, fontWeight: 800, margin: '0 0 4px 0', color: '#0f172a' },
  subtitle: { fontSize: 16, color: '#64748b', margin: '0' },
  caption: { fontSize: 12, color: '#94a3b8', margin: '-12px 0 8px 0' },
  grid: { display: 'grid', gap: 24 },
  controlsCol: { display: 'flex', flexDirection: 'column', gap: 24 },
  card: { background: '#fff', padding: 24, borderRadius: 16, border: '1px solid #e2e8f0' },
  cardTitle: { fontSize: 17, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 20px 0' },
  cardHint: { fontSize: 11, color: '#94a3b8', fontWeight: 600, margin: '0 0 18px 0' },
  sliderGroup: { marginBottom: 28 },
  sliderHeader: { display: 'flex', justifyContent: 'space-between', marginBottom: 8 },
  sliderLabel: { fontSize: 14, fontWeight: 600, color: '#334155' },
  badge: { fontSize: 13, fontWeight: 700, color: '#2563eb', background: '#eff6ff', padding: '2px 10px', borderRadius: 6, fontVariantNumeric: 'tabular-nums' },
  slider: { width: '100%', height: 8, borderRadius: 8, background: '#e2e8f0', appearance: 'none', cursor: 'pointer', accentColor: '#2563eb' },
  sliderRange: { display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11, color: '#94a3b8', fontWeight: 500 },
  infoCard: { background: '#1e293b', padding: 24, borderRadius: 16 },
  infoText: { color: '#cbd5e1', fontSize: 13, lineHeight: 1.7, margin: 0 },
  vizCol: { display: 'flex', flexDirection: 'column', gap: 24 },
  impactGrid: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 },
  impactCard: { background: '#fff', padding: 16, borderRadius: 16, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', transition: 'border-color 0.15s' },
  impactIcon: { padding: 12, borderRadius: '50%', marginBottom: 12 },
  impactTitle: { fontSize: 13, fontWeight: 700, color: '#334155', margin: 0 },
  impactLabel: { fontSize: 11, color: '#64748b', margin: '2px 0 8px 0', height: 32 },
  impactValue: { fontSize: 24, fontWeight: 900 },
  impactStat: { fontSize: 10, color: '#94a3b8', margin: '4px 0 0 0', fontWeight: 600 },
  evidenceStrip: { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: '10px 16px', fontSize: 12, color: '#64748b', lineHeight: 1.5 },
  guidelineBanner: { borderRadius: 10, padding: '12px 14px', marginTop: 4 },
  chartCard: { background: '#fff', padding: 24, borderRadius: 16, border: '1px solid #e2e8f0' },
  gridHeadCell: { padding: '6px 8px', textAlign: 'center', fontSize: 11, fontWeight: 600, color: '#64748b', borderBottom: '1px solid #e2e8f0' },
  gridCell: { padding: '8px', textAlign: 'center', borderBottom: '1px solid #f1f5f9', transition: 'border-color 0.15s' },
  scatterTooltip: { background: '#fff', padding: '10px 14px', borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' },
  toggleBtn: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px', borderRadius: 16, border: '1px solid #e2e8f0', fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', whiteSpace: 'nowrap' },
  panel: { marginTop: 24, background: '#fff', borderRadius: 16, border: '1px solid #e2e8f0', overflow: 'hidden' },
  panelHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px 24px', borderBottom: '1px solid #f1f5f9' },
  closeBtn: { background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 4, borderRadius: 6 },
  panelFilters: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: '14px 24px', borderBottom: '1px solid #f1f5f9' },
  filterBtn: { padding: '5px 14px', borderRadius: 8, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s' },
  searchInput: { padding: '8px 12px 8px 32px', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 13, width: 200, outline: 'none' },
  filterSelect: { padding: '8px 10px', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 13, color: '#475569', background: '#fff', outline: 'none', cursor: 'pointer' },
  panelList: { maxHeight: 500, overflowY: 'auto', padding: '8px 0' },
  studyRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 24px', borderBottom: '1px solid #f8fafc', gap: 16 },
  studyTitle: { fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' },
  studyMeta: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  domainBadge: { padding: '3px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600 },
};
