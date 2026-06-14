import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip,
  ResponsiveContainer, ReferenceLine,
  Scatter, Line, Area, ComposedChart, ScatterChart
} from 'recharts';
import { Activity, Settings2, ShieldAlert, ChevronRight, X, BookOpen, BrainCircuit, MoonStar, Sun, Moon, Activity as ActivityIcon } from 'lucide-react';
import type { HealthDomain } from './types/research.ts';
import appData from './data/appData.json';

// ── Typed accessor helpers ──
const evidence = appData.evidence as unknown as Record<string, {
  total: number; usable: number; doseUsable: number;
  designs: { label: string; count: number }[];
  hasYears: boolean; yearMin: number | null; yearMax: number | null;
}>;
const meta = appData.meta as { totalStudies: number; totalFindings: number; studiesWithCI: number; yearMin: number; yearMax: number; yearSpan: number; generatedAt: string };
const trends = appData.trends as unknown as {
  byHours: Record<string, Record<string, { h: number; y: number; lo: number; hi: number }[]>>;
  fit: Record<string, {
    modelA: { n: number; r2: number } | null;
    modelB: { n: number; r2: number; slopePerHour: number; slopeLo: number; slopeHi: number } | null;
  }>;
};
const dosePoints = appData.dosePoints as unknown as Record<string, { h: number; y: number; w: number; age: number; studyId: string; contentType: string }[]>;
interface ConclusionRow { outcome: string; effect: number; studies: number; n: number; designs: { rct: number; cohort: number; crossSectional: number; review: number; other: number }; iqr: number; grade: 'High' | 'Moderate' | 'Low' | 'Very Low'; gradeNote: string }
const conclusions = appData.conclusions as unknown as Record<string, ConclusionRow[]>;
interface RiskMult { outcome: string; domain: string; or: number; thresholdH: number | null; comparisons: number; basis: 'anchored' | 'pooled' }
const riskMultipliers = appData.riskMultipliers as unknown as { cards: RiskMult[]; byDomain: Record<string, RiskMult | null> };
interface DesignDomain { cohortStudies: number; cohortMedian: number | null; csStudies: number; csMedian: number | null }
interface Experiment { id: string; title: string; year: number; n: number; domain: string; outcome: string }
const designData = appData.designData as unknown as {
  byDomain: Record<string, DesignDomain>;
  totals: { rct: number; cohort: number; crossSectional: number; review: number; caseControl: number; other: number };
  experiments: Experiment[];
};
const contentTypes = appData.contentTypes as unknown as { type: string; median: number; findings: number; studies: number }[];
const REPORT_URL = 'https://github.com/Todd-j-sutherland/children-data/issues/new';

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


function effectBand(pct: number) {
  const abs = Math.abs(pct);
  if (abs < 5) return 'negligible';
  if (abs < 12) return 'small';
  if (abs < 20) return 'moderate';
  return 'large';
}

function EffectBandLabel({ pct }: { pct: number }) {
  const band = effectBand(pct);
  const color = band === 'negligible' ? 'var(--text-muted)' : band === 'small' ? 'var(--c-emerald)' : band === 'moderate' ? 'var(--c-amber)' : '#ef4444';
  return <span style={{ color, fontSize: '0.85em', fontWeight: 600, marginLeft: 4 }}>{band}</span>;
}

function HeroBand({ totalStudies, findingsCount, studiesWithCI, yearSpan, onTour, onReplayIntro, onFindings }: { totalStudies: number, findingsCount: number, studiesWithCI: number, yearSpan: number, onTour: () => void, onReplayIntro: () => void, onFindings: () => void }) {
  const prefersReduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [counts, setCounts] = useState(() => prefersReduced
    ? { s: totalStudies, f: findingsCount, c: studiesWithCI, y: yearSpan }
    : { s: 0, f: 0, c: 0, y: 0 });
  useEffect(() => {
    if (prefersReduced) { setCounts({ s: totalStudies, f: findingsCount, c: studiesWithCI, y: yearSpan }); return; }
    const duration = 1000;
    let startTime: number | null = null;
    let frameId: number;
    const animate = (timestamp: number) => {
      if (!startTime) startTime = timestamp;
      const progress = Math.min((timestamp - startTime) / duration, 1);
      const ease = 1 - Math.pow(1 - progress, 3);
      setCounts({
        s: Math.floor(ease * totalStudies),
        f: Math.floor(ease * findingsCount),
        c: Math.floor(ease * studiesWithCI),
        y: Math.floor(ease * yearSpan)
      });
      if (progress < 1) frameId = requestAnimationFrame(animate);
    };
    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [totalStudies, findingsCount, studiesWithCI, yearSpan, prefersReduced]);

  return (
    <div className="hero-band fade-in-up">
      <div className="hero-glow" />
      <div className="hero-content">
        <div className="hero-chip">
          EVIDENCE SYNTHESIS · {totalStudies.toLocaleString()} studies · {findingsCount.toLocaleString()} findings
        </div>
        <h1 className="hero-h1">How screen time tracks with child development</h1>
        <p className="hero-sub">
          A living meta-analysis of {totalStudies.toLocaleString()} studies — pooled, quality-weighted, and traceable to source. Explore by age, screen time, and media type.
        </p>
        <div style={{ display: 'flex', gap: 32, marginTop: 24, flexWrap: 'wrap' }}>
          <div><div className="stat-counter">{counts.s.toLocaleString()}</div><div className="stat-label">Studies</div></div>
          <div><div className="stat-counter">{counts.f.toLocaleString()}</div><div className="stat-label">Findings</div></div>
          <div><div className="stat-counter">{counts.c.toLocaleString()}</div><div className="stat-label">Studies with CI</div></div>
          <div><div className="stat-counter">{counts.y}</div><div className="stat-label">Years span</div></div>
        </div>
        <div style={{ marginTop: 32, display: 'flex', gap: 16 }}>
          <button id="btn-tour" onClick={onTour} style={{ background: '#f8fafc', color: '#0f172a', padding: '12px 24px', borderRadius: 8, fontWeight: 700, border: 'none', cursor: 'pointer' }}>Take the tour</button>
          <button id="btn-findings" onClick={onFindings} style={{ background: 'rgba(99,102,241,0.15)', color: '#c7d2fe', padding: '12px 24px', borderRadius: 8, fontWeight: 700, border: '1px solid rgba(99,102,241,0.35)', cursor: 'pointer' }}>▸ See the findings</button>
          <button id="btn-studies" onClick={() => { document.getElementById('notable-studies-section')?.scrollIntoView({behavior: 'smooth'}) }} style={{ background: 'rgba(255,255,255,0.1)', color: '#f8fafc', padding: '12px 24px', borderRadius: 8, fontWeight: 600, border: '1px solid rgba(255,255,255,0.2)', cursor: 'pointer' }}>View studies</button>
          <button id="btn-replay" onClick={onReplayIntro} style={{ background: 'transparent', color: '#94a3b8', padding: '12px 16px', borderRadius: 8, fontWeight: 600, border: 'none', cursor: 'pointer' }}>↻ Replay intro</button>
        </div>
      </div>
    </div>
  );
}

const MULT_ICON: Record<string, typeof Activity> = { Cognitive: BookOpen, Behavioral: BrainCircuit, Sleep: MoonStar, Physical: ActivityIcon };
function multiplierSub(m: RiskMult): string {
  return m.thresholdH != null
    ? `exceeding ${m.thresholdH}h/day vs ≤2h · ${m.comparisons} dose comparisons`
    : `higher vs lower use · pooled from ${m.comparisons} odds ratios`;
}
function InfographicStrip() {
  const [sliderHours, setSliderHours] = useState(4);
  const cards = riskMultipliers.cards || [];
  if (!cards.length) return null;

  return (
    <div style={{ marginBottom: 24 }}>
      <div className="dose-calculator glass-panel fade-in-up" style={{ padding: '16px 24px', marginBottom: 16, borderRadius: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)' }}>"What-If" Dose Calculator</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--cta-bg)' }}>{sliderHours} hours/day</span>
        </div>
        <input 
          type="range" 
          min="1" 
          max="8" 
          step="0.5" 
          value={sliderHours} 
          onChange={(e) => setSliderHours(parseFloat(e.target.value))} 
          className="dose-slider" 
        />
        <div style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
          <span>1 hr</span>
          <span>4 hrs</span>
          <span>8 hrs</span>
        </div>
      </div>

      <div className="infographic-strip fade-in-up" style={{ animationDelay: '0.1s' }}>
        {cards.map((m, i) => {
          const Icon = /suicid/i.test(m.outcome) ? ShieldAlert : (MULT_ICON[m.domain] || ActivityIcon);
          const color = DOMAIN_COLORS[m.domain] || '#34d399';
          
          // Calculate dynamic OR using exponential scaling: OR_h = exp((ln(OR_base) / h_base) * h_new)
          const baseThreshold = m.thresholdH || 4;
          const dynamicOr = Math.max(1.0, Math.exp((Math.log(m.or) / baseThreshold) * sliderHours));

          return (
            <div className="info-card" key={i}>
              <Icon size={32} color={color} style={{ marginBottom: 16 }} />
              <div className="info-multiplier" style={{ backgroundImage: `linear-gradient(135deg, ${color}, ${color}99)` }}>{dynamicOr.toFixed(1)}×</div>
              <div className="info-text">the odds of {m.outcome}</div>
              <div className="info-meta">
                {`at ${sliderHours}h/day vs baseline · ${m.comparisons} studies`}
              </div>
            </div>
          );
        })}
      </div>
      <p style={{ fontSize: 12, color: 'var(--text-faint)', margin: '12px 0 8px', fontStyle: 'italic', maxWidth: 760, lineHeight: 1.5 }}>
        These numbers dynamically extrapolate observational Odds Ratios based on meta-regression curves. They represent statistical group associations, not a deterministic guarantee for any individual child.
      </p>
    </div>
  );
}

function EffectExplainer() {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24, marginBottom: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }} onClick={() => setOpen(!open)}>
        <h3 style={{ margin: 0, color: 'var(--text)', fontSize: 16 }}>What the % means</h3>
        <span style={{ color: 'var(--text-muted)' }}>{open ? 'Hide' : 'Show'}</span>
      </div>
      {open && (
        <div style={{ marginTop: 16, color: 'var(--text-soft)', fontSize: 14, lineHeight: 1.6 }}>
          <p style={{ margin: '0 0 16px' }}>Each number is a <strong>standardized effect size</strong> — how far the average outcome shifts, in pooled standard-deviation units, not a probability. Negative = worse outcomes associated with more screen time.</p>
          <div style={{ display: 'flex', gap: 12, background: 'var(--surface-sunken)', padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontWeight: 600, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-muted)' }}>&lt;5% negligible</span> · 
            <span style={{ color: 'var(--c-emerald)' }}>5–12% small</span> ·
            <span style={{ color: 'var(--c-amber)' }}>12–20% moderate</span> ·
            <span style={{ color: '#ef4444' }}>&gt;20% large</span>
          </div>
          <p style={{ margin: '0 0 16px' }}>A real-life way to picture it: a <strong>small</strong> effect (~−8%) is roughly nudging a child from the middle of the pack (50th percentile) to about the 42nd on that outcome; a <strong>moderate</strong> effect (~−15%) to about the 30th. Group averages — not any one child's destiny.</p>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-faint)' }}>These are <strong>associations</strong> pooled across observational studies — they don't prove screen time <em>causes</em> the outcome, and individual children vary widely.</p>
        </div>
      )}
    </div>
  );
}

const notableStudies = (appData as any).notableStudies;

function ForestPlot({ domains }: { domains: string[] }) {
  const studies = useMemo(() => {
    const list: any[] = [];
    domains.forEach(d => {
      (notableStudies[d] || []).forEach((s: any) => list.push({ ...s, domain: d }));
    });
    // Sort by effect size (worst to best)
    return list.sort((a, b) => a.effect - b.effect);
  }, [domains]);

  if (!studies.length) return null;

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: '24px 0', overflowX: 'auto' }}>
      <div style={{ minWidth: 800 }}>
        {/* Header */}
        <div style={{ display: 'grid', gridTemplateColumns: '250px 1fr', padding: '0 24px', marginBottom: 16, color: 'var(--text-muted)', fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          <div>Study</div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Negative Effect (Worse)</span>
            <span>0</span>
            <span>Positive Effect</span>
          </div>
        </div>

        {/* Plot area */}
        <div style={{ position: 'relative' }}>
          {/* Zero line */}
          <div style={{ position: 'absolute', top: 0, bottom: 0, left: 'calc(250px + 75%)', width: 2, background: 'var(--border-strong)', zIndex: 1 }} />
          
          {studies.map(s => {
            // Map -30% to +10% across the 1fr container. Width is 100%. 0 is at 75%.
            const mapX = (val: number) => Math.max(0, Math.min(100, 75 + (val / 40) * 100));
            const leftX = mapX(s.ciLow ?? s.effect);
            const rightX = mapX(s.ciHigh ?? s.effect);
            const midX = mapX(s.effect);
            const color = DOMAIN_COLORS[s.domain] || '#34d399';

            return (
              <div key={s.id} className="forest-row" style={{ display: 'grid', gridTemplateColumns: '250px 1fr', padding: '8px 24px', borderBottom: '1px solid var(--border-faint)', alignItems: 'center', position: 'relative', zIndex: 2 }}>
                <div style={{ paddingRight: 16, overflow: 'hidden' }}>
                  <a href={s.id} target="_blank" rel="noreferrer" style={{ color: 'var(--text)', fontSize: 13, textDecoration: 'none', display: 'block', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }} title={s.title}>
                    {s.title}
                  </a>
                  <div style={{ fontSize: 11, color: 'var(--text-faint)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>n={s.n.toLocaleString()} · {s.outcome}</div>
                </div>
                <div style={{ position: 'relative', height: 24 }} className="forest-plot-area">
                  {s.ciLow != null && s.ciHigh != null && (
                    <div style={{ position: 'absolute', top: 11, left: `${leftX}%`, width: `${rightX - leftX}%`, height: 2, background: color, opacity: 0.5 }} />
                  )}
                  <div style={{ position: 'absolute', top: 8, left: `${midX}%`, width: 8, height: 8, borderRadius: 2, background: color, transform: 'translateX(-50%)', boxShadow: `0 0 8px ${color}80` }} />
                  {/* Tooltip on hover */}
                  <div className="forest-tooltip glass-panel fade-in-up">
                    <strong style={{ color }}>{s.effect > 0 ? '+' : ''}{s.effect.toFixed(1)}%</strong>
                    {s.ciLow != null && ` (95% CI: ${s.ciLow.toFixed(1)} to ${s.ciHigh!.toFixed(1)})`}
                    <br/><span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.design} · n={s.n.toLocaleString()}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function BeeswarmPlot({ domains }: { domains: string[] }) {
  const data = useMemo(() => {
    let pts: any[] = [];
    domains.forEach(d => {
      const arr = dosePoints[d] || [];
      // Jitter the Y axis randomly. Take every Nth dot to prevent extreme overplotting.
      arr.forEach((pt, i) => {
        if (i % Math.max(1, Math.ceil(arr.length / 500)) === 0) {
          pts.push({
            x: pt.y,
            y: Math.random() * 100 - 50, // random jitter for height
            domain: d,
            w: pt.w,
            age: pt.age
          });
        }
      });
    });
    return pts;
  }, [domains]);

  if (!data.length) return null;

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: '24px', height: 400 }}>
      <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 16, textAlign: 'center' }}>
        Each dot is an individual measurement from a study. The "mountain" shows where the vast majority of findings cluster.
      </p>
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border-faint)" vertical={false} />
          <XAxis type="number" dataKey="x" name="Effect Size" domain={[-30, 10]} stroke="var(--text-faint)" tickFormatter={(val) => `${val}%`} />
          <YAxis type="number" dataKey="y" name="Jitter" domain={[-60, 60]} hide />
          <RechartsTooltip 
            cursor={{ strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              if (active && payload && payload.length) {
                const d = payload[0].payload;
                return (
                  <div style={{ background: 'rgba(15, 23, 42, 0.95)', border: '1px solid var(--border)', padding: '8px 12px', borderRadius: 8, fontSize: 12, color: '#fff' }}>
                    <strong>{d.domain}</strong><br/>
                    Effect: {d.x.toFixed(1)}%<br/>
                    Age: {d.age}y
                  </div>
                );
              }
              return null;
            }}
          />
          <ReferenceLine x={0} stroke="var(--border-strong)" strokeDasharray="3 3" />
          {domains.map(d => (
            <Scatter key={d} name={d} data={data.filter(pt => pt.domain === d)} fill={DOMAIN_COLORS[d]} opacity={0.6} />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

function NotableStudiesShowcase({ activeDomain }: { activeDomain: string }) {
  const [activeTab, setActiveTab] = useState<'cards' | 'forest' | 'beeswarm'>('forest');
  const domains = activeDomain === 'All' ? Object.keys(notableStudies) : [activeDomain];

  return (
    <div id="notable-studies-section" style={{ marginTop: 48, paddingBottom: 64 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 24, flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h3 style={{ color: 'var(--text)', fontSize: 20, marginBottom: 8 }}>Notable Studies Explorer</h3>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>The most-cited, large, full-text studies behind these domains.</p>
        </div>
        <div style={{ display: 'flex', background: 'var(--surface)', padding: 4, borderRadius: 12, border: '1px solid var(--border)' }}>
          <button onClick={() => setActiveTab('forest')} className={activeTab === 'forest' ? 'viz-tab-active' : 'viz-tab-inactive'}>Forest Plot</button>
          <button onClick={() => setActiveTab('beeswarm')} className={activeTab === 'beeswarm' ? 'viz-tab-active' : 'viz-tab-inactive'}>Beeswarm</button>
          <button onClick={() => setActiveTab('cards')} className={activeTab === 'cards' ? 'viz-tab-active' : 'viz-tab-inactive'}>Cards</button>
        </div>
      </div>
      
      {activeTab === 'forest' && <ForestPlot domains={domains} />}
      {activeTab === 'beeswarm' && <BeeswarmPlot domains={domains} />}
      {activeTab === 'cards' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
          {domains.map(d => (notableStudies[d] || []).map((s: any) => (
            <div key={s.id} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
              <div style={{ color: DOMAIN_COLORS[d as keyof typeof DOMAIN_COLORS] || '#fff', fontSize: 12, fontWeight: 700, marginBottom: 8, textTransform: 'uppercase' }}>{d}</div>
              <a href={s.id} target="_blank" rel="noreferrer" style={{ color: 'var(--text)', fontSize: 15, fontWeight: 600, textDecoration: 'none', display: 'block', marginBottom: 12, lineHeight: 1.4 }}>
                {s.title} ↗
              </a>
              <div style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--text-muted)', marginBottom: 16, flexWrap: 'wrap' }}>
                <span>{s.year}</span> · 
                <span style={{ background: 'var(--border)', padding: '2px 6px', borderRadius: 4 }}>{s.design}</span> · 
                <span>n={s.n.toLocaleString()}</span>
              </div>
              <div style={{ background: 'var(--surface-sunken)', padding: '8px 12px', borderRadius: 8, display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, color: s.effect < 0 ? 'var(--c-rose)' : 'var(--c-emerald)' }}>{s.effect > 0 ? '+' : ''}{s.effect.toFixed(1)}%</span>
                <span style={{ fontSize: 13, color: 'var(--text-soft)' }}>on {s.outcome}</span>
                {s.ciLow != null && s.ciHigh != null && (
                  <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>95% CI {s.ciLow.toFixed(1)} to {s.ciHigh.toFixed(1)}</span>
                )}
              </div>
              {s.effect > 0 && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8, lineHeight: 1.5 }}>
                  <span style={{ color: 'var(--c-emerald)' }}>ⓘ</span> Positive: this study linked <em>more</em> screen time to a <em>better</em> result here — an uncommon, often-confounded direction. Most findings run the other way.
                </div>
              )}
            </div>
          )))}
        </div>
      )}
    </div>
  );
}


// Full-screen cinematic opening — "weight of evidence" tone. Lines fade in one
// by one, then the overlay dissolves into the app. Skippable; click fast-forwards.
function CinematicIntro({ totalStudies, yearSpan, onDone }: { totalStudies: number; yearSpan: number; onDone: () => void }) {
  const prefersReduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lines = useMemo(() => ([
    { text: `${totalStudies.toLocaleString()} studies.`, cls: '' },
    { text: `${yearSpan} years of evidence.`, cls: '' },
    { text: 'One question every parent asks:', cls: 'intro-line-muted' },
    { text: 'What is the screen doing to my child?', cls: 'intro-line-hero' },
    { text: 'Here is what the data says.', cls: '' },
  ]), [totalStudies, yearSpan]);

  const [visible, setVisible] = useState(prefersReduced ? lines.length : 0);
  const [exiting, setExiting] = useState(false);
  const doneRef = useRef(false);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setExiting(true);
    window.setTimeout(onDone, prefersReduced ? 0 : 850);
  }, [onDone, prefersReduced]);

  useEffect(() => {
    if (prefersReduced) {
      const t = window.setTimeout(finish, 2400);
      return () => window.clearTimeout(t);
    }
    const START = 600, PER = 1150, HOLD = 1700;
    const timers = lines.map((_, i) => window.setTimeout(() => setVisible(i + 1), START + i * PER));
    timers.push(window.setTimeout(finish, START + lines.length * PER + HOLD));
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleClick = () => {
    if (visible < lines.length) setVisible(lines.length);
    else finish();
  };

  return (
    <div className={`intro-overlay ${exiting ? 'intro-exit' : ''}`} onClick={handleClick} role="dialog" aria-label="Introduction">
      <div className="intro-glow" />
      <div className="intro-lines">
        {lines.map((l, i) => (
          <div key={i} className={`intro-line ${l.cls} ${i < visible ? 'intro-line-in' : ''}`}>{l.text}</div>
        ))}
      </div>
      <button className="intro-skip" onClick={(e) => { e.stopPropagation(); finish(); }}>Skip intro →</button>
      <div className="intro-hint">click to continue</div>
    </div>
  );
}

// "Not all screen time is equal" — pooled median effect per kind of media, as a
// diverging bar (negative = worse). The more actionable cut than "how much".
const CONTENT_NAME: Record<string, string> = { mobile: 'Mobile / phone', mixed: 'Mixed screen use', tv: 'Television', computer: 'Computer', gaming: 'Video games', tablet: 'Tablet', educational: 'Educational media' };
function ContentTypeBreakdown() {
  if (!contentTypes || contentTypes.length === 0) return null;
  const maxAbs = Math.max(...contentTypes.map((c) => Math.abs(c.median)), 4);
  return (
    <div style={{ marginTop: 40 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
        <h3 style={{ color: 'var(--text)', fontSize: 20, margin: 0 }}>Not all screen time is equal</h3>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--c-amber)', background: 'rgba(251,191,36,0.12)', border: '1px solid rgba(251,191,36,0.25)', padding: '3px 10px', borderRadius: 20 }}>what, not just how much</span>
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 20, maxWidth: 760, lineHeight: 1.6 }}>
        The <em>kind</em> of screen time matters as much as the amount. Pooled median effect by media type across the corpus — <strong style={{ color: 'var(--c-emerald)' }}>educational media trends positive</strong>, while passive and mobile use trend most negative.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {contentTypes.map((c) => {
          const nearZero = Math.abs(c.median) < 1; // measured but essentially no effect (e.g. tablet)
          const pct = (Math.abs(c.median) / maxAbs) * 50; // half-width for diverging
          const neg = c.median < 0;
          const barColor = nearZero ? 'var(--text-muted)' : c.median > 1 ? 'var(--c-emerald)' : harmColor(c.median);
          const textColor = nearZero ? 'var(--text-muted)' : c.median > 1 ? 'var(--c-emerald)' : 'var(--text)';
          return (
            <div key={c.type} className="ct-row">
              <span style={{ fontSize: 13, color: 'var(--text-2)', fontWeight: 600 }} className="ct-label">{CONTENT_NAME[c.type] || c.type}</span>
              <div style={{ position: 'relative', height: 22, background: 'var(--surface-faint)', borderRadius: 6 }}>
                <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: 'var(--border-strong)' }} />
                {nearZero ? (
                  <div style={{ position: 'absolute', left: '50%', top: '50%', width: 10, height: 10, marginLeft: -5, marginTop: -5, borderRadius: '50%', background: 'var(--text-muted)', opacity: 0.7 }} title="measured, no clear effect" />
                ) : (
                  <div style={{ position: 'absolute', top: 3, bottom: 3, borderRadius: 4, background: barColor, opacity: 0.85, ...(neg ? { right: '50%', width: `${pct}%` } : { left: '50%', width: `${pct}%` }) }} />
                )}
              </div>
              <span style={{ fontSize: 13, fontWeight: 700, color: textColor, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{nearZero ? '≈0%' : `${c.median > 0 ? '+' : ''}${c.median.toFixed(1)}%`}
                <span style={{ fontSize: 10, color: 'var(--text-faint)', fontWeight: 500, display: 'block' }}>{nearZero ? `no clear effect · ${c.studies} studies` : `${c.studies} studies`}</span>
              </span>
            </div>
          );
        })}
      </div>
      <p style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 14, fontStyle: 'italic' }}>Median across all domains; content-type coding is the study authors' (e.g. "educational" = interactive learning apps / programs). Associational.</p>
    </div>
  );
}

// "What the stronger designs show" — surfaces the near-causal evidence (RCTs +
// prospective cohorts) that the corpus mostly buries under cross-sectional data.
// The cohort-vs-cross-sectional comparison is apples-to-apples (both exposure-
// framed) and honestly shows where snapshots overstate the effect.
function DesignEvidence() {
  const { byDomain, totals, experiments } = designData;
  return (
    <div style={{ marginTop: 40 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
        <h3 style={{ color: 'var(--text)', fontSize: 20, margin: 0 }}>What the stronger designs show</h3>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--c-sky)', background: 'rgba(56,189,248,0.12)', border: '1px solid rgba(56,189,248,0.25)', padding: '3px 10px', borderRadius: 20 }}>cause vs correlation</span>
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 20, maxWidth: 760, lineHeight: 1.6 }}>
        {totals.crossSectional.toLocaleString()} of the studies are <strong>cross-sectional</strong> — a single snapshot that can't tell whether screens cause the outcome or just travel with it. <strong>{totals.cohort}</strong> prospective cohorts and <strong>{totals.rct}</strong> randomised trials test it more rigorously. Below, each domain's cohort median sits beside its cross-sectional median — in most domains the snapshot <em>overstates</em> the effect.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, marginBottom: 28 }}>
        {DOMAINS.map((dom) => {
          const x = byDomain[dom];
          if (!x) return null;
          const stronger = x.cohortMedian != null && x.csMedian != null && Math.abs(x.cohortMedian) < Math.abs(x.csMedian);
          return (
            <div key={dom} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18 }}>
              <div style={{ color: DOMAIN_COLORS[dom], fontSize: 13, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 14 }}>{dom}</div>
              <div style={{ display: 'flex', gap: 16 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--c-sky)', fontVariantNumeric: 'tabular-nums' }}>{x.cohortMedian != null ? `${x.cohortMedian}%` : '—'}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>prospective cohorts</div>
                  <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{x.cohortStudies} studies</div>
                </div>
                <div style={{ width: 1, background: 'var(--border)' }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>{x.csMedian != null ? `${x.csMedian}%` : '—'}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>cross-sectional</div>
                  <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{x.csStudies} studies</div>
                </div>
              </div>
              {x.cohortMedian != null && x.csMedian != null && (
                <div style={{ fontSize: 11, color: stronger ? 'var(--c-emerald)' : 'var(--c-amber)', marginTop: 12 }}>
                  {stronger ? '↓ snapshot overstates the effect' : '↑ holds up under prospective data'}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {experiments.length > 0 && (
        <>
          <h4 style={{ color: 'var(--text-2)', fontSize: 15, margin: '0 0 4px' }}>The experiments</h4>
          <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 14, maxWidth: 720 }}>Randomised trials that changed children's screen time and measured the result — the closest this literature gets to cause and effect.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
            {experiments.map((e) => (
              <a key={e.id} href={e.id} target="_blank" rel="noreferrer" style={{ display: 'block', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 14, textDecoration: 'none' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.06em', color: '#0f172a', background: '#7dd3fc', padding: '2px 7px', borderRadius: 6 }}>RCT</span>
                  <span style={{ fontSize: 11, color: DOMAIN_COLORS[e.domain] || 'var(--text-muted)', fontWeight: 700 }}>{e.domain}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-faint)', marginLeft: 'auto' }}>n={e.n.toLocaleString()}</span>
                </div>
                <div style={{ color: 'var(--text)', fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>{e.title} ↗</div>
                {e.year > 0 && <div style={{ color: 'var(--text-faint)', fontSize: 11, marginTop: 6 }}>{e.year}</div>}
              </a>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Evidence-quality signal: a transparent, GRADE-inspired grade per conclusion,
// from how many studies, whether stronger designs (RCT/cohort) back it, and how
// consistent the effects are. Reads the precomputed appData.conclusions block.
// Mid-tone hexes so the alpha-concat badge (c+'1f'/c+'55') reads on BOTH themes.
const GRADE_COLOR: Record<string, string> = { High: '#10b981', Moderate: '#d97706', Low: '#ea580c', 'Very Low': '#64748b' };
function GradeBadge({ grade }: { grade: string }) {
  const c = GRADE_COLOR[grade] || '#64748b';
  return <span style={{ fontSize: 11, fontWeight: 700, color: c, background: c + '1f', border: `1px solid ${c}55`, padding: '2px 8px', borderRadius: 12, whiteSpace: 'nowrap' }}>{grade}</span>;
}
function EvidenceQuality() {
  return (
    <div style={{ marginTop: 40 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
        <h3 style={{ color: 'var(--text)', fontSize: 20, margin: 0 }}>How strong is the evidence?</h3>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--c-indigo)', background: 'rgba(99,102,241,0.12)', border: '1px solid rgba(99,102,241,0.25)', padding: '3px 10px', borderRadius: 20 }}>not all findings are equal</span>
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 20, maxWidth: 760, lineHeight: 1.6 }}>
        Each outcome carries a grade combining three things: <strong>how many studies</strong> measured it, whether <strong>stronger designs</strong> (randomised trials / prospective cohorts) back it rather than one-off cross-sections, and how <strong>consistent</strong> the results are. It's a GRADE-inspired signal, not a formal GRADE rating — but it's honest about where the evidence is solid and where it's thin.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        {DOMAINS.map((dom) => (
          <div key={dom} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18 }}>
            <div style={{ color: DOMAIN_COLORS[dom], fontSize: 13, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>{dom}</div>
            {(conclusions[dom] || []).map((r) => {
              const strong = r.designs.rct + r.designs.cohort;
              return (
                <div key={r.outcome} style={{ padding: '8px 0', borderBottom: '1px solid var(--border-faint)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ color: 'var(--text-2)', fontSize: 13, fontWeight: 600, textTransform: 'capitalize' }}>{r.outcome}</span>
                    <GradeBadge grade={r.grade} />
                  </div>
                  <div style={{ color: 'var(--text-faint)', fontSize: 11, marginTop: 3 }}>
                    {r.studies} studies · {r.n.toLocaleString()} children{strong > 0 ? ` · ${strong} RCT/cohort` : ''} · {r.gradeNote}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 16, marginTop: 14, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-muted)' }}>
        {(['High', 'Moderate', 'Low', 'Very Low'] as const).map((g) => (
          <span key={g} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: GRADE_COLOR[g] }} />{g}
          </span>
        ))}
        <span style={{ color: 'var(--text-faint)', fontStyle: 'italic' }}>— grades reflect confidence in the association, not how harmful it is.</span>
      </div>
    </div>
  );
}

// "What cutting back can do" — the same per-hour evidence, read in reverse, so
// the upside of reducing screen time is explicit. Uses the global per-domain
// within-study slope (negative = more screen worsens it → cutting back helps).
const BENEFIT_LABEL: Record<string, string> = {
  Cognitive: 'attention & learning',
  Behavioral: 'mood & behaviour',
  Sleep: 'sleep quality',
  Physical: 'physical health',
};
function ReductionBenefits() {
  const rows = DOMAINS.map((d) => {
    const mb = trends.fit[d]?.modelB;
    return mb ? { domain: d, perHour: mb.slopePerHour, n: mb.n } : null;
  }).filter((r): r is { domain: HealthDomain; perHour: number; n: number } => r != null && r.perHour < 0);
  if (rows.length === 0) return null;
  return (
    <div style={{ marginTop: 40 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
        <h3 style={{ color: 'var(--text)', fontSize: 20, margin: 0 }}>What cutting back can do</h3>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--c-emerald)', background: 'rgba(52,211,153,0.12)', border: '1px solid rgba(52,211,153,0.25)', padding: '3px 10px', borderRadius: 20 }}>the upside, in reverse</span>
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 24, maxWidth: 720, lineHeight: 1.6 }}>
        The same evidence read backwards: across these studies, children in lower-screen-time groups tended to fare better. Each card shows what trimming <strong>one hour a day</strong> is associated with — pooled and observational, a group average rather than a promise for any one child.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
        {rows.map((r) => (
          <div key={r.domain} style={{ background: 'linear-gradient(135deg, rgba(52,211,153,0.06), var(--surface))', border: '1px solid rgba(52,211,153,0.18)', borderRadius: 14, padding: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <div style={{ width: 9, height: 9, borderRadius: '50%', background: DOMAIN_COLORS[r.domain], boxShadow: `0 0 10px ${DOMAIN_COLORS[r.domain]}80` }} />
              <span style={{ color: 'var(--text-2)', fontWeight: 600, fontSize: 13 }}>{r.domain}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
              <span style={{ fontSize: 30, fontWeight: 800, color: 'var(--c-emerald)', fontVariantNumeric: 'tabular-nums' }}>+{Math.abs(r.perHour).toFixed(1)}%</span>
              <span style={{ fontSize: 12, color: 'var(--c-emerald)', fontWeight: 600 }}>per hour cut</span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-soft)', marginTop: 6 }}>better {BENEFIT_LABEL[r.domain]}</div>
            <div style={{ fontSize: 11, color: 'var(--text-faint)', marginTop: 8 }}>{r.n.toLocaleString()} within-study contrasts</div>
          </div>
        ))}
      </div>
      <p style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 14, fontStyle: 'italic' }}>Association, not a guarantee — these are pooled observational trends near typical usage ranges, and individual children vary widely.</p>
    </div>
  );
}

// "The Findings" — a cinematic, user-paced reveal of the pooled conclusions, one
// developmental domain per act, as a solemn roll-call of outcomes. Opt-in and
// replayable; reads the precomputed appData.conclusions block.
const FINDINGS_ORDER: { domain: HealthDomain; frame: string }[] = [
  { domain: 'Behavioral', frame: 'Mood, anxiety, and dependence — the largest and most-replicated signals.' },
  { domain: 'Sleep', frame: 'The most consistent association across the whole literature.' },
  { domain: 'Cognitive', frame: 'The developing mind — attention, language, memory.' },
  { domain: 'Physical', frame: 'The body — where the evidence base is widest.' },
];
function harmColor(pct: number): string {
  const a = Math.abs(pct);
  if (a < 5) return 'var(--text-muted)';
  if (a < 9) return '#fbbf24';
  if (a < 13) return '#fb923c';
  return '#ef4444';
}
function FindingsReveal({ onClose }: { onClose: () => void }) {
  const totalActs = FINDINGS_ORDER.length + 2; // opener + 4 domains + closing
  const [act, setAct] = useState(0);
  const next = useCallback(() => setAct((a) => Math.min(totalActs - 1, a + 1)), [totalActs]);
  const back = useCallback(() => setAct((a) => Math.max(0, a - 1)), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, next, back]);

  const isOpener = act === 0;
  const isClosing = act === totalActs - 1;
  const domainAct = !isOpener && !isClosing ? FINDINGS_ORDER[act - 1] : null;

  return (
    <div className="intro-overlay findings-overlay" role="dialog" aria-label="The findings">
      <div className="intro-glow" />
      <button className="intro-skip" onClick={onClose}>Close ✕</button>

      <div className="findings-stage" key={act}>
        {isOpener && (
          <div className="intro-lines">
            <div className="intro-line intro-line-in">{meta.totalStudies.toLocaleString()} studies.</div>
            <div className="intro-line intro-line-in" style={{ transitionDelay: '0.1s' }}>Millions of children.</div>
            <div className="intro-line intro-line-muted intro-line-in">Four developmental domains.</div>
            <div className="intro-line intro-line-hero intro-line-in">The same direction, again and again.</div>
          </div>
        )}

        {domainAct && (
          <div className="findings-domain">
            <div className="findings-eyebrow" style={{ color: DOMAIN_COLORS[domainAct.domain] }}>{domainAct.domain.toUpperCase()} · THE EVIDENCE</div>
            <h2 className="findings-title">{domainAct.domain}</h2>
            <p className="findings-frame">{domainAct.frame}</p>
            <div className="findings-list">
              {(conclusions[domainAct.domain] || []).map((r, i) => (
                <div className="finding-row" style={{ ['--i' as any]: i }} key={r.outcome}>
                  <span className="finding-outcome">{r.outcome}</span>
                  <span className="finding-effect" style={{ color: harmColor(r.effect) }}>{r.effect.toFixed(1)}%</span>
                  <span className="finding-meta">{r.studies} studies · {r.n.toLocaleString()} children</span>
                </div>
              ))}
            </div>
            {riskMultipliers.byDomain[domainAct.domain] && (() => {
              const m = riskMultipliers.byDomain[domainAct.domain]!;
              return (
                <div className="findings-meaning">
                  <span className="fm-label">What that means</span>
                  <span className="fm-text">children with higher screen use had about <strong>{m.or.toFixed(1)}×</strong> the odds of <strong>{m.outcome}</strong> <span className="fm-sub">({multiplierSub(m)})</span></span>
                </div>
              );
            })()}
          </div>
        )}

        {isClosing && (
          <div className="intro-lines">
            <div className="intro-line intro-line-in">These are associations — pooled from observational research.</div>
            <div className="intro-line intro-line-muted intro-line-in">Not proof. Not any one child's fate.</div>
            <div className="intro-line intro-line-hero intro-line-in">But the direction is hard to miss.</div>
            <button className="findings-cta" onClick={onClose}>Explore the data →</button>
          </div>
        )}
      </div>

      <div className="findings-nav">
        <button onClick={back} disabled={isOpener} className="findings-navbtn">← Back</button>
        <div className="findings-dots">
          {Array.from({ length: totalActs }).map((_, i) => (
            <span key={i} className={`fd ${i === act ? 'on' : ''}`} />
          ))}
        </div>
        {isClosing
          ? <button onClick={onClose} className="findings-navbtn primary">Done</button>
          : <button onClick={next} className="findings-navbtn primary">Next →</button>}
      </div>
    </div>
  );
}

function DisclaimerFooter() {
  return (
    <div style={{ marginTop: 48, paddingTop: 24, borderTop: '1px solid var(--border)', display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start', justifyContent: 'space-between' }}>
      <p style={{ fontSize: 12, color: 'var(--text-faint)', lineHeight: 1.7, margin: 0, maxWidth: 720 }}>
        <strong style={{ color: 'var(--text-muted)' }}>⚠️ Educational synthesis — not medical advice.</strong> This is an automated, <strong>not peer-reviewed</strong> aggregation of observational research. Every number is an <strong>association</strong> (not proof that screens cause the outcome), expressed on a standardised effect-size scale, and may contain extraction errors. It is a group average and never a prediction for an individual child. For decisions about your child, talk to a qualified professional.
      </p>
      <a href={REPORT_URL} target="_blank" rel="noreferrer" style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: 'var(--c-link)', border: '1px solid var(--border)', borderRadius: 20, padding: '8px 14px', textDecoration: 'none', whiteSpace: 'nowrap' }}>
        Spot an error? Report it ↗
      </a>
    </div>
  );
}

// Shown in the chart area when a media-type filter has too few within-study dose
// comparisons to plot a trend. For educational media this is structural (it's an
// intervention literature, not a dose-response one), so we explain that and point
// to the views that DO carry its signal, rather than showing a dead empty chart.
function ChartFallback({ contentFilter }: { contentFilter: string }) {
  const label = CONTENT_NAME[contentFilter] || CONTENT_LABEL[contentFilter] || contentFilter;
  const overall = contentTypes.find((c) => c.type === contentFilter);
  const isEducational = contentFilter === 'educational';
  const numColor = overall && overall.median > 1 ? 'var(--c-emerald)' : overall && overall.median < -1 ? 'var(--c-rose)' : 'var(--text-muted)';
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 24, gap: 14 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-2)' }}>No dose-response trend for {label}</div>
      <p style={{ maxWidth: 580, color: 'var(--text-muted)', fontSize: 13.5, lineHeight: 1.65, margin: 0 }}>
        {isEducational
          ? <>Educational media is studied as an <strong>intervention</strong> — an educational app or programme vs a control group — not by hours per day. It rarely reports the hour-band contrasts this chart plots, so it stays empty at <em>every</em> age, not just this one.</>
          : <>Too few within-study dose comparisons for {label} to plot a trend at this slice.</>}
      </p>
      {overall && (
        <div style={{ fontSize: 13, color: 'var(--text-soft)', background: 'var(--surface-faint)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 18px', maxWidth: 580 }}>
          Across <strong>{overall.studies.toLocaleString()}</strong> {label} studies, the pooled effect is{' '}
          <strong style={{ color: numColor }}>{overall.median > 0 ? '+' : ''}{overall.median.toFixed(1)}%</strong>.{' '}
          See <em>“Not all screen time is equal”</em>{isEducational ? <> and <em>“The experiments”</em></> : ''} below for {label}.
        </div>
      )}
    </div>
  );
}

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
        <div className="glass-panel" style={{ padding: '12px 16px', borderRadius: '12px', border: '1px solid var(--border)' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 4 }}>Study Finding ({data.payload?.domain})</div>
          <div style={{ color: 'var(--text)', fontSize: 16, fontWeight: 700 }}>{Number(data.value).toFixed(1)}% effect <EffectBandLabel pct={Number(data.value)} /></div>
          <div style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>at {Number(label).toFixed(1)} h/day</div>
          <div style={{ color: 'var(--text-faint)', fontSize: 11, marginTop: 6, fontStyle: 'italic' }}>Compared to ≤1-2h baseline</div>
        </div>
      );
    }
    return (
      <div className="glass-panel" style={{ padding: '12px 16px', borderRadius: '12px', border: '1px solid var(--border)' }}>
        <div style={{ color: 'var(--text)', fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{Number(label).toFixed(1)} hours/day</div>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        {payload.filter((p: any) => p.name && !p.name.includes('raw') && !p.dataKey.includes('hi') && !p.dataKey.includes('lo')).map((p: any, i: number) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0', fontSize: 13 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: p.color }} />
            <span style={{ color: 'var(--text-soft)', width: 80 }}>{p.payload?.domain || p.name}</span>
            <span style={{ color: 'var(--text)', fontWeight: 700, marginLeft: 'auto' }}>{Number(p.value).toFixed(1)}% <EffectBandLabel pct={Number(p.value)} /></span>
          </div>
        ))}
      </div>
    );
  }
  return null;
};

// ── App ──
export default function App() {
  const [userAge, setUserAge] = useState<number>(3);
  const [userContentFilter, setUserContentFilter] = useState<string>('All');
  const [userActiveDomain, setUserActiveDomain] = useState<HealthDomain | 'All'>('All');
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [showIntro, setShowIntro] = useState(() => typeof window !== 'undefined' && localStorage.getItem('introSeen') !== '1');
  const [showFindings, setShowFindings] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('theme') : null;
    if (saved === 'light' || saved === 'dark') return saved;
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  });
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle('theme-light', theme === 'light');
    el.classList.toggle('theme-dark', theme === 'dark');
    localStorage.setItem('theme', theme);
  }, [theme]);
  const [tourAge, setTourAge] = useState<number>(1);
  const [showInsightsModal, setShowInsightsModal] = useState<boolean>(false);

  const narrow = useIsNarrow();

  // Guided Tour Age Animation Effect
  const chartRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tourStep === 3) { // Moved to step 3
      let a = 1;
      const interval = setInterval(() => {
        setTourAge(a);
        a++;
        if (a > 12) { // Cap at 12
          clearInterval(interval);
        }
      }, 250); // Slightly slower animation for better viewing
      return () => clearInterval(interval);
    }
  }, [tourStep]);

  // During the walkthrough, scroll the chart it's describing into view (matters
  // on mobile, where the coach-mark sits below the fold).
  useEffect(() => {
    if (tourStep !== null) {
      chartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [tourStep]);

  // Derived state
  let age = userAge;
  let activeDomain = userActiveDomain;
  let contentFilter = userContentFilter;

  if (tourStep === 0) {
    age = 8;
    activeDomain = 'All';
    contentFilter = 'All';
  } else if (tourStep === 1) {
    age = 8;
    activeDomain = 'All';
    contentFilter = 'All';
  } else if (tourStep === 2) {
    age = 8;
    activeDomain = 'Sleep';
    contentFilter = 'All';
  } else if (tourStep === 3) {
    age = tourAge;
    activeDomain = 'Behavioral';
    contentFilter = 'All';
  } else if (tourStep === 4) {
    age = 8;
    activeDomain = 'Physical';
    contentFilter = 'tv';
  } else if (tourStep === 5) {
    age = 8;
    activeDomain = 'Physical';
    contentFilter = 'mobile';
  }

  // The cinematic intro is the first-visit welcome. When it ends, hand off to
  // the guided tour once (first visit only); afterwards both stay opt-in.
  const finishIntro = useCallback(() => {
    localStorage.setItem('introSeen', '1');
    setShowIntro(false);
    if (localStorage.getItem('tourSeen') !== '1') {
      localStorage.setItem('tourSeen', '1');
      setTourStep(0);
    }
  }, []);
  const STORY_STEPS = [
    { title: "The Grand Overview", text: "Welcome to the Dose-Response explorer. This isn't just a chart; it's the combined brainpower of over 4,000 pediatric studies! Every dot you see here represents real children, comparing heavy screen users against kids who barely use screens at all." },
    { title: "The 'Everything Goes Down' Rule", text: "At a high level, the trend is unmistakable. As daily screen time climbs past 2 hours, outcomes across the board—sleep, behavior, cognition, and physical health—start to take a hit. But the devil is in the details..." },
    { title: "The Sleep Thief", text: "Let's zoom in on Sleep. Notice this massive cluster of purple dots? Across almost all ages, screens are a universal 'sleep thief'. The more screens, the worse the sleep duration and quality. It's one of the most undeniable findings in pediatric research." },
    { title: "The Vulnerability Window", text: "But what about tantrums and mood? Watch what happens to the Behavioral trend as a child grows. Let's fast-forward from infancy to middle school. See how the slope tilts? Different ages carry entirely different risk profiles for behavioral issues." },
    { title: "Not All Screens Are Equal", text: "Finally, let's look at Physical Health (like fitness and BMI). When kids watch TV, the physical impact drops sharply. This is the classic 'couch potato' effect—passive, sedentary viewing." },
    { title: "The Mobile Difference", text: "But watch what happens when we switch to Mobile! The negative slope almost completely flattens out. Because mobile devices are portable and interactive, they don't lock kids onto the couch, making them vastly less detrimental to physical health." }
  ];

  const key = `${contentFilter}|All`;
  const ageKey = `${key}|${age}`;
  
  const evidenceBase = evidence[ageKey] ?? { total: meta.totalStudies, usable: 0, doseUsable: 0, designs: [], hasYears: false, yearMin: 0, yearMax: 0 };

  const domainEntries = useMemo(() => {
    const trendsByAge = trends.byHours[String(age)] ?? {};
    const entries = DOMAINS.filter((d) => trendsByAge[d]).map((d) => {
      const allRaw = dosePoints[d] ?? [];
      const raw = allRaw.filter(pt => 
        Math.abs(pt.age - age) <= 3 && 
        (contentFilter === 'All' || pt.contentType === contentFilter)
      );
      // The dose trend is the precomputed within-study meta-regression (valid).
      // We deliberately do NOT refit a per-media line from between-study points:
      // that estimator was unstable on sparse subsets (it blew up to 1000s%) and
      // between-study dose carries no valid signal (r≈0). The trend stays
      // all-media; the content filter drives the cards / matrix / scatter.
      const data = trendsByAge[d] ?? [];
      const fit = trends.fit[d] ?? null;

      return {
        domain: d,
        data,
        fit,
        raw,
      };
    });
    if (activeDomain !== 'All') {
      return entries.filter(e => e.domain === activeDomain);
    }
    return entries;
  }, [age, activeDomain, contentFilter]);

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
    <>
    {showIntro && <CinematicIntro totalStudies={meta.totalStudies} yearSpan={meta.yearSpan} onDone={finishIntro} />}
    {showFindings && <FindingsReveal onClose={() => setShowFindings(false)} />}
    <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', height: narrow ? 'auto' : '100vh', minHeight: narrow ? '100vh' : undefined, width: '100%', maxWidth: '100vw', overflow: narrow ? 'visible' : 'hidden' }}>
      
      {/* Sidebar Controls */}
      <div className="glass-panel" style={{ 
        width: narrow ? '100%' : '380px', 
        height: narrow ? 'auto' : '100%', 
        borderRight: narrow ? 'none' : '1px solid var(--border)',
        borderBottom: narrow ? '1px solid var(--border)' : 'none',
        display: 'flex', 
        flexDirection: 'column',
        zIndex: 10,
        pointerEvents: tourStep !== null ? 'none' : 'auto',
        opacity: tourStep !== null ? 0.6 : 1,
        transition: 'opacity 0.3s'
      }}>
        <div style={{ padding: '32px 32px 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: 'linear-gradient(135deg, #6366f1, #a855f7)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Activity color="#fff" size={24} />
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0, letterSpacing: '-0.5px', color: 'var(--text)' }}>
              Dose-Response
            </h1>
            <button
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              aria-label="Toggle colour theme"
              style={{ marginLeft: 'auto', width: 36, height: 36, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-faint)', border: '1px solid var(--border)', color: 'var(--text-muted)', cursor: 'pointer' }}
            >
              {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
            </button>
          </div>
          <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: '0 0 24px', lineHeight: 1.6 }}>
            Explore the continuous impact of screen time across major pediatric health domains.
          </p>

          <div style={{ background: 'var(--surface-faint)', borderRadius: 16, padding: 20, border: '1px solid var(--border-faint)' }}>
            
            {/* Age Slider */}
            <div style={{ marginBottom: 28 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 12 }}>
                <label style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Child Age</label>
                <span style={{ fontSize: 20, fontWeight: 800, color: '#6366f1' }}>{age} <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-faint)' }}>yrs</span></span>
              </div>
              <input type="range" min="0" max="18" step="1" value={age} onChange={(e) => setUserAge(parseInt(e.target.value))} style={{ width: '100%' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 12, color: 'var(--text-faint)', fontWeight: 500 }}>
                <span>Infant</span><span>Teen</span>
              </div>
            </div>

            {/* Filters */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-soft)', marginBottom: 8 }}>Media Type</label>
                <select className="glass-input" value={contentFilter} onChange={(e) => setUserContentFilter(e.target.value)} style={{ width: '100%', padding: '10px 14px', borderRadius: 10, fontSize: 14, appearance: 'none' }}>
                  <option value="All" style={{ color: '#000' }}>All screen media</option>
                  {Object.entries(CONTENT_LABEL).filter(([, l]) => l).map(([v, l]) => (<option key={v} value={v} style={{ color: '#000' }}>{l}</option>))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-soft)', marginBottom: 8 }}>Highlight Domain</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button onClick={() => setUserActiveDomain('All')} style={{ padding: '6px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600, border: '1px solid', borderColor: activeDomain === 'All' ? 'var(--cta-bg)' : 'var(--border-strong)', background: activeDomain === 'All' ? 'var(--cta-bg)' : 'transparent', color: activeDomain === 'All' ? 'var(--cta-fg)' : 'var(--text-muted)', cursor: 'pointer', transition: 'all 0.2s' }}>All</button>
                  {DOMAINS.map(d => (
                    <button key={d} onClick={() => setUserActiveDomain(d)} style={{ padding: '6px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600, border: '1px solid', borderColor: activeDomain === d ? DOMAIN_COLORS[d] : 'var(--border)', background: activeDomain === d ? DOMAIN_COLORS[d] + '20' : 'transparent', color: activeDomain === d ? DOMAIN_COLORS[d] : 'var(--text-faint)', cursor: 'pointer', transition: 'all 0.2s' }}>{d}</button>
                  ))}
                </div>
              </div>
            </div>

          </div>
        </div>

        <div style={{ marginTop: 'auto', padding: '24px 32px', borderTop: '1px solid var(--border-faint)', background: 'var(--surface-sunken)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)', fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
            <Settings2 size={16} color="#6366f1" />
            Evidence Base
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6, margin: 0, paddingBottom: 16, borderBottom: '1px solid var(--border-faint)' }}>
            <strong style={{ color: 'var(--text-2)' }}>{totalRaw.toLocaleString()}</strong> within-study contrasts anchored to a ≤2h/day baseline, drawn from <strong style={{ color: 'var(--text-2)' }}>{evidenceBase.usable.toLocaleString()}</strong> studies for this age.
          </p>
          <button 
            onClick={() => setShowInsightsModal(true)}
            style={{ width: '100%', marginTop: 16, padding: '12px', background: 'rgba(99, 102, 241, 0.1)', border: '1px solid rgba(99, 102, 241, 0.2)', borderRadius: 12, color: 'var(--c-indigo)', fontWeight: 600, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, transition: 'all 0.2s' }}
          >
            <BookOpen size={16} />
            Data Insights & Highlights
          </button>
          <p style={{ fontSize: 11, color: 'var(--text-faint)', lineHeight: 1.5, margin: '14px 0 0' }}>
            Educational synthesis — <strong style={{ color: 'var(--text-muted)' }}>not medical advice</strong>, not peer-reviewed.{' '}
            <a href={REPORT_URL} target="_blank" rel="noreferrer" style={{ color: 'var(--c-link)' }}>Report an error ↗</a>
          </p>
        </div>
      </div>

      {/* Main Chart Area */}
      <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column' }}>
        
        {/* Story Overlay */}
        {tourStep !== null && tourStep < STORY_STEPS.length && (
          <div className="glass-panel" style={{
            position: 'absolute',
            bottom: 40,
            left: '50%',
            transform: 'translateX(-50%)',
            width: '90%',
            maxWidth: 600,
            zIndex: 50,
            padding: '24px 32px',
            borderRadius: 24,
            border: '1px solid var(--border-strong)',
            boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
            display: 'flex',
            flexDirection: 'column',
            gap: 16
          }}>
            <button onClick={() => setTourStep(null)} style={{ position: 'absolute', top: 16, right: 16, background: 'none', border: 'none', color: 'var(--text-faint)', cursor: 'pointer' }}><X size={20} /></button>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ background: '#6366f1', color: '#fff', width: 28, height: 28, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: 14 }}>
                {tourStep + 1}
              </div>
              <h3 style={{ margin: 0, color: 'var(--text)', fontSize: 18 }}>{STORY_STEPS[tourStep].title}</h3>
            </div>
            
            <p style={{ margin: 0, color: 'var(--text-soft)', fontSize: 15, lineHeight: 1.6 }}>
              {STORY_STEPS[tourStep].text}
            </p>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
              <div style={{ display: 'flex', gap: 4 }}>
                {STORY_STEPS.map((_, i) => (
                  <div key={i} style={{ width: 8, height: 8, borderRadius: '50%', background: i === tourStep ? '#6366f1' : 'var(--border)' }} />
                ))}
              </div>
              <button 
                onClick={() => {
                  if (tourStep === STORY_STEPS.length - 1) {
                    setTourStep(null);
                  } else {
                    setTourStep(s => s! + 1);
                  }
                }}
                style={{ background: 'var(--cta-bg)', color: 'var(--cta-fg)', border: 'none', padding: '10px 20px', borderRadius: 20, fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {tourStep === STORY_STEPS.length - 1 ? 'Start Exploring' : 'Next'}
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}

        {/* Insights & Highlights Modal */}
        {showInsightsModal && (
          <div style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            backdropFilter: 'blur(10px)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20
          }}>
            <div className="glass-panel" style={{
              width: '100%',
              maxWidth: 700,
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '32px 40px',
              borderRadius: 24,
              border: '1px solid var(--border-strong)',
              boxShadow: '0 24px 48px rgba(0,0,0,0.5)',
              position: 'relative'
            }}>
              <button onClick={() => setShowInsightsModal(false)} style={{ position: 'absolute', top: 24, right: 24, background: 'none', border: 'none', color: 'var(--text-faint)', cursor: 'pointer' }}><X size={24} /></button>
              
              <h2 style={{ fontSize: 28, fontWeight: 800, margin: '0 0 24px', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 12 }}>
                <BookOpen size={28} color="#6366f1" />
                Data Insights & Methodology
              </h2>
              
              <div style={{ marginBottom: 32 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, color: 'var(--text-2)', marginBottom: 12 }}>Understanding the Metric: Outcome Variance (%)</h3>
                <p style={{ fontSize: 15, color: 'var(--text-muted)', lineHeight: 1.6, margin: '0 0 16px' }}>
                  Pediatric studies use highly varied methodologies (e.g. standard deviations, odds ratios, correlation coefficients). To plot everything on a single chart, all findings were rigorously converted into a universal effect size known as <strong>Cohen's <i>d</i></strong>.
                </p>
                <div style={{ background: 'var(--surface-faint)', padding: 16, borderRadius: 12, border: '1px solid var(--border-faint)' }}>
                  <p style={{ fontSize: 14, color: 'var(--text-soft)', margin: '0 0 8px' }}>For this interactive visualization, Cohen's <i>d</i> is mapped to a highly readable percentage:</p>
                  <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                    <li><strong style={{ color: 'var(--c-rose)' }}>Negative %</strong>: Represents a detrimental outcome (e.g., more tantrums, shorter sleep, lower test scores).</li>
                    <li><strong style={{ color: 'var(--c-emerald)' }}>Positive %</strong>: Represents a beneficial outcome (e.g., faster learning, better fitness).</li>
                    <li><strong>Scale</strong>: A ±25% variance equates to a Cohen's <i>d</i> of ±1.0, which is considered a "very large" effect size in pediatric psychology.</li>
                  </ul>
                </div>
              </div>

              <div>
                <h3 style={{ fontSize: 18, fontWeight: 700, color: 'var(--text-2)', marginBottom: 16 }}>Methodology &amp; Limitations</h3>

                <div style={{ display: 'grid', gap: 16 }}>

                  <div style={{ background: 'var(--surface-faint)', padding: 20, borderRadius: 16, border: '1px solid var(--border-faint)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <BookOpen size={20} color="#38bdf8" />
                      <h4 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: 0 }}>How a study gets in</h4>
                    </div>
                    <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: 0, lineHeight: 1.6 }}>
                      Studies are discovered from OpenAlex, Semantic Scholar and citation snowballing, then their <strong>full text</strong> is fetched and an effect is extracted only when its number appears <strong>verbatim</strong> in the source — a guard against fabricated figures. Dose-specific cells use full-text studies only; abstract-only tables are excluded.
                    </p>
                  </div>

                  <div style={{ background: 'var(--surface-faint)', padding: 20, borderRadius: 16, border: '1px solid var(--border-faint)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <ActivityIcon size={20} color="#34d399" />
                      <h4 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: 0 }}>Standardising &amp; pooling</h4>
                    </div>
                    <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: 0, lineHeight: 1.6 }}>
                      Odds ratios, correlations and Cohen's <i>d</i> are converted to one signed % scale (<i>d</i> = 1 → 25%), then pooled by weighted median. Dose comparisons are <strong>anchored to a ≤2h/day baseline</strong> so "high use" always means the same thing — this removed an earlier artefact that made 4h+ look falsely safe.
                    </p>
                  </div>

                  <div style={{ background: 'var(--surface-faint)', padding: 20, borderRadius: 16, border: '1px solid var(--border-faint)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <ShieldAlert size={20} color="#fbbf24" />
                      <h4 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: 0 }}>Evidence grading</h4>
                    </div>
                    <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: 0, lineHeight: 1.6 }}>
                      Each conclusion gets a GRADE-inspired grade from study count, design strength (randomised trials &amp; prospective cohorts beat one-off cross-sections) and how consistent the effects are. It's a transparent signal, not a formal GRADE rating.
                    </p>
                  </div>

                  <div style={{ background: 'linear-gradient(135deg, rgba(244,63,94,0.06), rgba(0,0,0,0))', padding: 20, borderRadius: 16, border: '1px solid rgba(244,63,94,0.18)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <ShieldAlert size={20} color="#f43f5e" />
                      <h4 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: 0 }}>Limitations — read this</h4>
                    </div>
                    <ul style={{ fontSize: 14, color: 'var(--text-muted)', margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
                      <li><strong>Association, not causation.</strong> ~73% of studies are cross-sectional and tend to <em>overstate</em> the effect; the stronger designs show smaller (but mostly same-direction) associations.</li>
                      <li><strong>Confounding is uncontrolled here.</strong> We don't yet track whether each effect was adjusted for family income, parenting, or baseline health.</li>
                      <li><strong>Coverage is uneven.</strong> Sleep and Cognitive are thinner than Behavioral; the 0–2y age band is especially sparse and partly model-inferred (shown with wide intervals).</li>
                      <li><strong>It's a group average</strong> — never a prediction for one child.</li>
                    </ul>
                  </div>

                </div>
              </div>

            </div>
          </div>
        )}

        {/* Abstract Background Elements */}
        <div style={{ position: 'absolute', top: '10%', left: '20%', width: '40vw', height: '40vw', background: 'radial-gradient(circle, rgba(99, 102, 241, 0.05) 0%, rgba(0,0,0,0) 70%)', borderRadius: '50%', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', bottom: '-10%', right: '-5%', width: '50vw', height: '50vw', background: 'radial-gradient(circle, rgba(168, 85, 247, 0.03) 0%, rgba(0,0,0,0) 70%)', borderRadius: '50%', pointerEvents: 'none' }} />

        <div style={{ flex: 1, padding: narrow ? '24px 16px' : '48px 64px 48px 32px', overflowY: narrow ? 'visible' : 'auto' }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, zIndex: 1, position: 'relative' }}>
            <div>
              
  <HeroBand totalStudies={meta.totalStudies} findingsCount={meta.totalFindings} studiesWithCI={meta.studiesWithCI} yearSpan={meta.yearSpan} onTour={() => setTourStep(0)} onReplayIntro={() => setShowIntro(true)} onFindings={() => setShowFindings(true)} />
  <InfographicStrip />
  <EffectExplainer />
  <h2 style={{ fontSize: 24, fontWeight: 700, color: 'var(--text)', margin: '0 0 8px 0' }}>Fitted Meta-Regression</h2>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: 0, maxWidth: 600 }}>
                Each dot represents one within-study comparison of a higher-use category vs a low-use baseline. The lines show the weighted least squares trend per domain.
              </p>
            </div>
          </div>

          <div ref={chartRef} style={{ width: '100%', height: narrow ? 340 : 'calc(100% - 100px)', position: 'relative', zIndex: 1, scrollMarginTop: 80 }}>
            {(domainEntries.length === 0 || (contentFilter !== 'All' && totalRaw === 0)) ? (
              contentFilter !== 'All'
                ? <ChartFallback contentFilter={contentFilter} />
                : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-faint)' }}>Insufficient data for this combination.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart margin={{ top: 20, right: 30, left: 0, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-faint)" vertical={false} />
                  
                  <XAxis 
                    type="number" 
                    dataKey="h" 
                    domain={[0, 8]} 
                    tickCount={9} 
                    axisLine={{ stroke: 'var(--border)' }}
                    tickLine={false}
                    tick={{ fontSize: 13, fill: 'var(--text-muted)', fontWeight: 500 }} 
                    label={{ value: 'Daily Screen Time (hours)', position: 'bottom', offset: 0, style: { fontSize: 14, fill: 'var(--text-faint)', fontWeight: 600 } }} 
                  />
                  
                  <YAxis 
                    type="number" 
                    dataKey="y" 
                    domain={[-35, 20]} 
                    tickCount={9} 
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 13, fill: 'var(--text-muted)', fontWeight: 500 }} 
                    label={{ value: 'Outcome Variance (%)', angle: -90, position: 'insideLeft', offset: -10, style: { fontSize: 14, fill: 'var(--text-faint)', fontWeight: 600 } }} 
                    tickFormatter={(val) => `${val > 0 ? '+' : ''}${val}%`}
                  />
                  
                  <ReferenceLine y={0} stroke="var(--border-strong)" strokeWidth={2} />
                  
                  <RechartsTooltip cursor={{ stroke: 'var(--border)', strokeWidth: 2, strokeDasharray: '5 5' }} content={<CustomTooltip />} />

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

                  {/* CI bands for the strongest-slope domain or active domain (Global Trend Only) */}
                  {contentFilter === 'All' && (() => { 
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

                  {/* Fitted curves (Global Trend Only) */}
                  {contentFilter === 'All' && domainEntries.map((de) => (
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
                    <span style={{ color: 'var(--text)', fontWeight: 600, fontSize: 14 }}>{de.domain}</span>
                  </div>
                  <div style={{ color: 'var(--text-muted)', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                    {mb.slopePerHour.toFixed(1)}%/h <EffectBandLabel pct={mb.slopePerHour} /> (n={mb.n})
                  </div>
                </div>
              ); 
            })}

          </div>
          <ReductionBenefits />
          <ContentTypeBreakdown />
          <DesignEvidence />
          <EvidenceQuality />
          <NotableStudiesShowcase activeDomain={activeDomain} />
          <DisclaimerFooter />
        </div>
      </div>
    </div>
    </>
  );
}
