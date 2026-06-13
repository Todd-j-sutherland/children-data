import { useState, useMemo, useEffect } from 'react';
import {
  XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip,
  ResponsiveContainer, ReferenceLine,
  Scatter, Line, Area, ComposedChart,
} from 'recharts';
import { Activity, Settings2, ShieldAlert } from 'lucide-react';
import type { HealthDomain } from './types/research.ts';
import appData from './data/appData.json';

// ── Typed accessor helpers ──
const evidence = appData.evidence as unknown as Record<string, {
  total: number; usable: number; doseUsable: number;
  designs: { label: string; count: number }[];
  hasYears: boolean; yearMin: number | null; yearMax: number | null;
}>;
const meta = appData.meta as { totalStudies: number; generatedAt: string };
const trends = appData.trends as unknown as {
  byHours: Record<string, Record<string, { h: number; y: number; lo: number; hi: number }[]>>;
  fit: Record<string, {
    modelA: { n: number; r2: number } | null;
    modelB: { n: number; r2: number; slopePerHour: number; slopeLo: number; slopeHi: number } | null;
  }>;
};
const dosePoints = appData.dosePoints as unknown as Record<string, { h: number; y: number; w: number; age: number; studyId: string }[]>;

// ── Types & static data ──
const DOMAINS: HealthDomain[] = ['Cognitive', 'Behavioral', 'Sleep', 'Physical'];
const DOMAIN_COLORS: Record<string, string> = {
  Cognitive: '#38bdf8', // Sky
  Behavioral: '#f43f5e', // Rose
  Sleep: '#a855f7', // Purple
  Physical: '#34d399', // Emerald
};



const CONTENT_LABEL: Record<string, string> = {
  tv: 'TV', tablet: 'Tablet', mobile: 'Mobile', computer: 'Computer', gaming: 'Gaming', educational: 'Educational', mixed: 'Mixed', unspecified: '',
};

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    // Find point vs line data
    const data = payload[0];
    if (data.name && data.name.includes('raw')) {
      return (
        <div className="glass-panel" style={{ padding: '12px 16px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.1)' }}>
          <div style={{ color: '#94a3b8', fontSize: 12, marginBottom: 4 }}>Study Finding ({data.payload?.domain})</div>
          <div style={{ color: '#f8fafc', fontSize: 16, fontWeight: 700 }}>{Number(data.value).toFixed(1)}% effect</div>
          <div style={{ color: '#94a3b8', fontSize: 12, marginTop: 2 }}>at {Number(label).toFixed(1)} h/day</div>
          <div style={{ color: '#64748b', fontSize: 11, marginTop: 6, fontStyle: 'italic' }}>Compared to ≤1-2h baseline</div>
        </div>
      );
    }
    return (
      <div className="glass-panel" style={{ padding: '12px 16px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ color: '#f8fafc', fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{Number(label).toFixed(1)} hours/day</div>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        {payload.filter((p: any) => p.name && !p.name.includes('raw') && !p.dataKey.includes('hi') && !p.dataKey.includes('lo')).map((p: any, i: number) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0', fontSize: 13 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: p.color }} />
            <span style={{ color: '#cbd5e1', width: 80 }}>{p.payload?.domain || p.name}</span>
            <span style={{ color: '#f8fafc', fontWeight: 700, marginLeft: 'auto' }}>{Number(p.value).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    );
  }
  return null;
};

// ── App ──
export default function App() {
  const [age, setAge] = useState<number>(3);
  const [contentFilter, setContentFilter] = useState<string>('All');
  const [activeDomain, setActiveDomain] = useState<HealthDomain | 'All'>('All');

  const narrow = useIsNarrow();

  const key = `${contentFilter}|All`;
  const ageKey = `${key}|${age}`;
  
  const evidenceBase = evidence[ageKey] ?? { total: meta.totalStudies, usable: 0, doseUsable: 0, designs: [], hasYears: false, yearMin: 0, yearMax: 0 };

  const domainEntries = useMemo(() => {
    const trendsByAge = trends.byHours[String(age)] ?? {};
    const entries = DOMAINS.filter((d) => trendsByAge[d]).map((d) => {
      const allRaw = dosePoints[d] ?? [];
      const raw = allRaw.filter(pt => Math.abs(pt.age - age) <= 3);
      return { 
        domain: d, 
        data: trendsByAge[d], 
        fit: trends.fit[d], 
        raw 
      };
    });
    if (activeDomain !== 'All') {
      return entries.filter(e => e.domain === activeDomain);
    }
    return entries;
  }, [age, activeDomain]);

  let bandDomain: string | null = null; 
  let maxAbsSlope = 0;
  for (const de of domainEntries) { 
    const slope = Math.abs(de.fit?.modelB?.slopePerHour ?? 0); 
    if (slope > maxAbsSlope) { 
      maxAbsSlope = slope; 
      bandDomain = de.domain; 
    } 
  }

  const totalRaw = domainEntries.reduce((s, de) => s + de.raw.length, 0);

  return (
    <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', height: '100vh', width: '100vw', overflow: 'hidden' }}>
      
      {/* Sidebar Controls */}
      <div className="glass-panel" style={{ 
        width: narrow ? '100%' : '380px', 
        height: narrow ? 'auto' : '100%', 
        borderRight: narrow ? 'none' : '1px solid rgba(255,255,255,0.1)',
        borderBottom: narrow ? '1px solid rgba(255,255,255,0.1)' : 'none',
        display: 'flex', 
        flexDirection: 'column',
        zIndex: 10,
      }}>
        <div style={{ padding: '32px 32px 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: 'linear-gradient(135deg, #6366f1, #a855f7)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Activity color="#fff" size={24} />
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0, letterSpacing: '-0.5px', background: 'linear-gradient(to right, #f8fafc, #94a3b8)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              Dose-Response
            </h1>
          </div>
          <p style={{ fontSize: 14, color: '#94a3b8', margin: '0 0 24px', lineHeight: 1.6 }}>
            Explore the continuous impact of screen time across major pediatric health domains.
          </p>

          <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 16, padding: 20, border: '1px solid rgba(255,255,255,0.05)' }}>
            
            {/* Age Slider */}
            <div style={{ marginBottom: 28 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 12 }}>
                <label style={{ fontSize: 14, fontWeight: 600, color: '#f8fafc' }}>Child Age</label>
                <span style={{ fontSize: 20, fontWeight: 800, color: '#6366f1' }}>{age} <span style={{ fontSize: 14, fontWeight: 600, color: '#64748b' }}>yrs</span></span>
              </div>
              <input type="range" min="0" max="18" step="1" value={age} onChange={(e) => setAge(parseInt(e.target.value))} style={{ width: '100%' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 12, color: '#64748b', fontWeight: 500 }}>
                <span>Infant</span><span>Teen</span>
              </div>
            </div>

            {/* Filters */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#cbd5e1', marginBottom: 8 }}>Media Type</label>
                <select className="glass-input" value={contentFilter} onChange={(e) => setContentFilter(e.target.value)} style={{ width: '100%', padding: '10px 14px', borderRadius: 10, fontSize: 14, appearance: 'none' }}>
                  <option value="All" style={{ color: '#000' }}>All screen media</option>
                  {Object.entries(CONTENT_LABEL).filter(([, l]) => l).map(([v, l]) => (<option key={v} value={v} style={{ color: '#000' }}>{l}</option>))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#cbd5e1', marginBottom: 8 }}>Highlight Domain</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button onClick={() => setActiveDomain('All')} style={{ padding: '6px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600, border: '1px solid', borderColor: activeDomain === 'All' ? '#f8fafc' : 'rgba(255,255,255,0.2)', background: activeDomain === 'All' ? '#f8fafc' : 'transparent', color: activeDomain === 'All' ? '#0f172a' : '#94a3b8', cursor: 'pointer', transition: 'all 0.2s' }}>All</button>
                  {DOMAINS.map(d => (
                    <button key={d} onClick={() => setActiveDomain(d)} style={{ padding: '6px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600, border: '1px solid', borderColor: activeDomain === d ? DOMAIN_COLORS[d] : 'rgba(255,255,255,0.1)', background: activeDomain === d ? DOMAIN_COLORS[d] + '20' : 'transparent', color: activeDomain === d ? DOMAIN_COLORS[d] : '#64748b', cursor: 'pointer', transition: 'all 0.2s' }}>{d}</button>
                  ))}
                </div>
              </div>
            </div>

          </div>
        </div>

        <div style={{ marginTop: 'auto', padding: '24px 32px', borderTop: '1px solid rgba(255,255,255,0.05)', background: 'rgba(0,0,0,0.2)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#f8fafc', fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
            <Settings2 size={16} color="#6366f1" />
            Evidence Base
          </div>
          <p style={{ fontSize: 13, color: '#94a3b8', lineHeight: 1.6, margin: 0 }}>
            <strong style={{ color: '#e2e8f0' }}>{totalRaw.toLocaleString()}</strong> within-study contrasts anchored to a ≤2h/day baseline, drawn from <strong style={{ color: '#e2e8f0' }}>{evidenceBase.usable.toLocaleString()}</strong> studies for this age.
          </p>
        </div>
      </div>

      {/* Main Chart Area */}
      <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column' }}>
        
        {/* Abstract Background Elements */}
        <div style={{ position: 'absolute', top: '10%', left: '20%', width: '40vw', height: '40vw', background: 'radial-gradient(circle, rgba(99, 102, 241, 0.05) 0%, rgba(0,0,0,0) 70%)', borderRadius: '50%', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', bottom: '-10%', right: '-5%', width: '50vw', height: '50vw', background: 'radial-gradient(circle, rgba(168, 85, 247, 0.03) 0%, rgba(0,0,0,0) 70%)', borderRadius: '50%', pointerEvents: 'none' }} />

        <div style={{ flex: 1, padding: narrow ? '24px 16px' : '48px 64px 48px 32px', minHeight: 0 }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, zIndex: 1, position: 'relative' }}>
            <div>
              <h2 style={{ fontSize: 24, fontWeight: 700, color: '#f8fafc', margin: '0 0 8px 0' }}>Fitted Meta-Regression</h2>
              <p style={{ fontSize: 14, color: '#94a3b8', margin: 0, maxWidth: 600 }}>
                Each dot represents one within-study comparison of a higher-use category vs a low-use baseline. The lines show the weighted least squares trend per domain.
              </p>
            </div>
            {!narrow && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(244, 63, 94, 0.1)', border: '1px solid rgba(244, 63, 94, 0.2)', padding: '8px 16px', borderRadius: 30 }}>
                <ShieldAlert size={16} color="#f43f5e" />
                <span style={{ fontSize: 12, fontWeight: 600, color: '#fda4af' }}>Observational evidence</span>
              </div>
            )}
          </div>

          <div style={{ width: '100%', height: 'calc(100% - 100px)', position: 'relative', zIndex: 1 }}>
            {domainEntries.length === 0 ? (
              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                Insufficient data for this combination.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart margin={{ top: 20, right: 30, left: 0, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                  
                  <XAxis 
                    type="number" 
                    dataKey="h" 
                    domain={[0, 8]} 
                    tickCount={9} 
                    axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                    tickLine={false}
                    tick={{ fontSize: 13, fill: '#94a3b8', fontWeight: 500 }} 
                    label={{ value: 'Daily Screen Time (hours)', position: 'bottom', offset: 0, style: { fontSize: 14, fill: '#64748b', fontWeight: 600 } }} 
                  />
                  
                  <YAxis 
                    type="number" 
                    dataKey="y" 
                    domain={[-35, 20]} 
                    tickCount={9} 
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 13, fill: '#94a3b8', fontWeight: 500 }} 
                    label={{ value: 'Outcome Variance (%)', angle: -90, position: 'insideLeft', offset: -10, style: { fontSize: 14, fill: '#64748b', fontWeight: 600 } }} 
                    tickFormatter={(val) => `${val > 0 ? '+' : ''}${val}%`}
                  />
                  
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" strokeWidth={2} />
                  
                  <RechartsTooltip cursor={{ stroke: 'rgba(255,255,255,0.1)', strokeWidth: 2, strokeDasharray: '5 5' }} content={<CustomTooltip />} />

                  {/* Raw data points */}
                  {domainEntries.map((de) => 
                    de.raw.length > 0 ? (
                      <Scatter 
                        key={`raw-${de.domain}`} 
                        name={`raw-${de.domain}`} 
                        data={de.raw} 
                        fill={DOMAIN_COLORS[de.domain]} 
                        fillOpacity={activeDomain === 'All' || activeDomain === de.domain ? 0.3 : 0.05} 
                        stroke="none"
                        isAnimationActive={true} 
                        animationDuration={1000}
                      />
                    ) : null
                  )}

                  {/* CI bands for the strongest-slope domain or active domain */}
                  {(() => { 
                    const targetDomain = activeDomain !== 'All' ? activeDomain : bandDomain;
                    if (!targetDomain) return null;
                    const bd = domainEntries.find((de) => de.domain === targetDomain); 
                    if (!bd) return null;
                    return (
                      <>
                        <Area data={bd.data} type="monotone" dataKey="hi" stroke="none" fill={DOMAIN_COLORS[targetDomain]} fillOpacity={0.08} isAnimationActive={true} animationDuration={1000} />
                        <Area data={bd.data} type="monotone" dataKey="lo" stroke="none" fill={DOMAIN_COLORS[targetDomain]} fillOpacity={0.08} isAnimationActive={true} animationDuration={1000} />
                      </>
                    ); 
                  })()}

                  {/* Fitted curves */}
                  {domainEntries.map((de) => (
                    <Line 
                      key={de.domain} 
                      name={de.domain} 
                      data={de.data} 
                      type="monotone" 
                      dataKey="y" 
                      stroke={DOMAIN_COLORS[de.domain]} 
                      strokeWidth={activeDomain === 'All' || activeDomain === de.domain ? 4 : 1} 
                      strokeOpacity={activeDomain === 'All' || activeDomain === de.domain ? 1 : 0.2}
                      dot={false} 
                      isAnimationActive={true} 
                      animationDuration={1500}
                      style={{ filter: `drop-shadow(0px 4px 12px ${DOMAIN_COLORS[de.domain]}40)` }}
                    />
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>

          <div style={{ display: 'flex', gap: 24, marginTop: 16, flexWrap: 'wrap' }}>
            {domainEntries.map((de) => { 
              const mb = de.fit?.modelB; 
              if (!mb) return null;
              const isActive = activeDomain === 'All' || activeDomain === de.domain;
              return (
                <div key={de.domain} style={{ display: 'flex', flexDirection: 'column', opacity: isActive ? 1 : 0.4, transition: 'opacity 0.2s' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <div style={{ width: 10, height: 10, borderRadius: '50%', background: DOMAIN_COLORS[de.domain], boxShadow: `0 0 10px ${DOMAIN_COLORS[de.domain]}80` }} />
                    <span style={{ color: '#f8fafc', fontWeight: 600, fontSize: 14 }}>{de.domain}</span>
                  </div>
                  <div style={{ color: '#94a3b8', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                    {mb.slopePerHour.toFixed(1)}%/h (n={mb.n})
                  </div>
                </div>
              ); 
            })}
          </div>

        </div>
      </div>
    </div>
  );
}
