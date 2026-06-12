/**
 * Build-time aggregation — precomputes every reactive view into appData.json
 * and writes a compact studyIndex.json for lazy panel loading.
 *
 * Usage: npx tsx scripts/buildAppData.ts
 * (called automatically by "npm run build")
 */

import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pooledImpact } from '../src/lib/aggregate.ts';
import { studyImpact } from '../src/lib/effectSize.ts';
import {
  domainGrid,
  nativeUnitNote,
  gridStudyCount,
  measuredBinCount,
  AGE_BANDS,
  HOUR_BINS,
  type CellEstimate,
} from '../src/lib/doseGrid.ts';
import type { Study, HealthDomain } from '../src/types/research.ts';

// ── Config ──

const STUDIES_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const DOSE_PATH = resolve(import.meta.dirname, '../src/data/doseResponseStudies.json');
const APP_DATA_OUT = resolve(import.meta.dirname, '../src/data/appData.json');
const STUDY_INDEX_OUT = resolve(import.meta.dirname, '../public/studyIndex.json');
const PUBLIC_DIR = resolve(import.meta.dirname, '../public');

const DOMAINS: HealthDomain[] = ['Cognitive', 'Behavioral', 'Sleep', 'Physical'];
const CONTENT_KEYS = ['tv', 'tablet', 'mobile', 'computer', 'gaming', 'educational', 'mixed'];
const SIG_KEYS = ['significant', 'notSignificant', 'unclear'];

// ── Load data ──

const allStudies = JSON.parse(readFileSync(STUDIES_PATH, 'utf-8')) as Study[];
const doseRaw = JSON.parse(readFileSync(DOSE_PATH, 'utf-8')) as any[];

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

const allPerHourStudies = doseRaw.filter(
  (s: any) => s.perHourEffect !== null && s.perHourEffect !== undefined,
) as PerHourStudy[];

// ── Helpers ──

function filterStudies(content: string, sig: string): Study[] {
  let result = allStudies;
  if (content !== 'All') result = result.filter((s) => s.contentType === content);
  if (sig !== 'All') result = result.filter((s) => s.significance === sig);
  return result;
}

type ScatterPoint = { hours: number; variance: number; title: string; n: number };
type CompactScatterPoint = { hours: number; variance: number; n: number };

function buildScatter(studies: Study[]): Record<string, CompactScatterPoint[]> {
  const data: Record<string, CompactScatterPoint[]> = {};
  for (const d of DOMAINS) data[d] = [];
  for (const s of studies) {
    if (s.dailyHours <= 0 || s.dailyHours > 10) continue;
    const impact = studyImpact(s);
    if (impact == null) continue;
    if (!data[s.domain]) continue;
    data[s.domain].push({ hours: s.dailyHours, variance: impact, n: s.citationScore });
  }
  return data;
}

// ── Precompute cards, barRange, evidence ──

interface CardEntry {
  domain: HealthDomain;
  label: string;
  pooled: ReturnType<typeof pooledImpact>;
  impact: number;
  spread: number;
  insufficient: boolean;
}

interface EvidenceEntry {
  total: number;
  usable: number;
  doseUsable: number;
  designs: { label: string; count: number }[];
  hasYears: boolean;
  yearMin: number;
  yearMax: number;
}

const DESIGN_LABEL: Record<string, string> = {
  rct: 'RCT', cohort: 'Cohort', crossSectional: 'Cross-sectional',
  caseControl: 'Case-control', review: 'Review', other: '',
};

const cardsMap: Record<string, CardEntry[]> = {};
const barRangeMap: Record<string, [number, number]> = {};
const evidenceMap: Record<string, EvidenceEntry> = {};
const perHourMap: Record<string, Array<{
  domain: HealthDomain; n: number; totalN: number;
  label: string | null;
}>> = {};

// All content + sig combos (including 'All')
const contentValues = ['All', ...CONTENT_KEYS];
const sigValues = ['All', ...SIG_KEYS];

console.log('Precomputing cards, barRange, evidence, perHour…');
let comboCount = 0;
for (const content of contentValues) {
  for (const sig of sigValues) {
    const studies = filterStudies(content, sig);
    const key = `${content}|${sig}`;

    // Cards per age
    for (let age = 0; age <= 12; age++) {
      const ageKey = `${key}|${age}`;
      cardsMap[ageKey] = DOMAINS.map((domain) => {
        const pooled = pooledImpact(studies, domain, age);
        const insufficient = pooled.scope === 'insufficient';
        return {
          domain,
          label: domain, // will be filled by DOMAIN_META in App
          pooled,
          insufficient,
          impact: insufficient ? 0 : pooled.median,
          spread: insufficient ? 0 : Math.round(((pooled.p75 - pooled.p25) / 2) * 10) / 10,
        };
      });

      barRangeMap[ageKey] = (() => {
        const vals = cardsMap[ageKey].filter((d) => !d.insufficient);
        if (vals.length === 0) return [-20, 10] as [number, number];
        const lo = Math.min(...vals.map((d) => d.impact - d.spread));
        const hi = Math.max(0, ...vals.map((d) => d.impact + d.spread));
        const lowBound = Math.min(-10, Math.floor((lo - 2) / 5) * 5);
        const highBound = Math.max(5, Math.ceil((hi + 2) / 5) * 5);
        return [lowBound, highBound] as [number, number];
      })();

      evidenceMap[ageKey] = (() => {
        const designCounts: Partial<Record<string, number>> = {};
        let yearMin = Infinity;
        let yearMax = -Infinity;
        let ageBandUsable = 0;
        let doseUsable = 0;
        for (const st of studies) {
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
      })();
    }

    // Scatter (no age)
    const scatterData = buildScatter(studies);
    // Will be stored at the end

    comboCount++;
  }
}

// PerHour by age
for (let age = 0; age <= 12; age++) {
  const band = allPerHourStudies.filter(
    (s) => s.meanAge > 0 && Math.abs(s.meanAge - age) <= 3,
  );
  const byDomain = new Map<HealthDomain, PerHourStudy[]>();
  for (const s of band) {
    const list = byDomain.get(s.domain) || [];
    list.push(s);
    byDomain.set(s.domain, list);
  }
  perHourMap[String(age)] = DOMAINS.map((domain) => {
    const studies = byDomain.get(domain) || [];
    if (studies.length === 0) return { domain, n: 0, totalN: 0, label: null };
    const groups = new Map<string, PerHourStudy[]>();
    for (const st of studies) {
      const gkey = `${st.perHourEffectType}|${st.perHourEffectUnit}`;
      const g = groups.get(gkey) || [];
      g.push(st);
      groups.set(gkey, g);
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
    return { domain, n: best.length, totalN: studies.length, label: formatPerHour(medianVal, best[0].perHourEffectType, best[0].perHourEffectUnit) };
  });
}

// ── Grid by age ──

interface GridEntry {
  domains: Record<string, CellEstimate[][]>;
  nativeNotes: Record<string, string | null>;
  studyCount: number;
  measuredBins: number;
}

const gridMap: Record<string, GridEntry> = {};

const totalGridN = gridStudyCount(allPerHourStudies);
const totalMeasuredBins = measuredBinCount(allStudies);

for (let age = 0; age <= 12; age++) {
  // Find the age band this age falls into
  const ageBand = AGE_BANDS.find(([lo, hi]) => age >= lo && age < hi);
  const domains: Record<string, CellEstimate[][]> = {};
  const nativeNotes: Record<string, string | null> = {};
  for (const domain of DOMAINS) {
    domains[domain] = domainGrid(allPerHourStudies, allStudies, domain);
    if (ageBand) {
      nativeNotes[domain] = nativeUnitNote(allPerHourStudies, domain, ageBand);
    } else {
      nativeNotes[domain] = null;
    }
  }
  gridMap[String(age)] = {
    domains,
    nativeNotes,
    studyCount: totalGridN,
    measuredBins: totalMeasuredBins,
  };
}

// ── Scatter (content|sig) ──

const scatterMap: Record<string, Record<string, CompactScatterPoint[]>> = {};
for (const content of contentValues) {
  for (const sig of sigValues) {
    const studies = filterStudies(content, sig);
    scatterMap[`${content}|${sig}`] = buildScatter(studies);
  }
}

// ── studyIndex.json ──

interface StudyIndexRow {
  id: string;
  title: string;
  domain: HealthDomain;
  meanAge: number;
  dailyHours: number;
  citationScore: number;
  publicationYear: number;
  studyDesign: string;
  contentType: string;
  significance: string;
  impact: number | null;
}

console.log('Writing studyIndex.json…');
const studyIndex: StudyIndexRow[] = allStudies.map((s) => ({
  id: s.id,
  title: s.title,
  domain: s.domain as HealthDomain,
  meanAge: s.meanAge ?? 0,
  dailyHours: s.dailyHours ?? 0,
  citationScore: s.citationScore ?? 3,
  publicationYear: s.publicationYear ?? 0,
  studyDesign: s.studyDesign ?? '',
  contentType: s.contentType ?? '',
  significance: s.significance ?? 'unclear',
  impact: studyImpact(s),
}));

// ── Write output ──

const appData = {
  cards: cardsMap,
  barRange: barRangeMap,
  evidence: evidenceMap,
  scatter: scatterMap,
  grid: gridMap,
  perHour: perHourMap,
  meta: {
    totalStudies: allStudies.length,
    generatedAt: new Date().toISOString(),
  },
};

console.log('Writing appData.json…');
writeFileSync(APP_DATA_OUT, JSON.stringify(appData), 'utf-8');

mkdirSync(PUBLIC_DIR, { recursive: true });
writeFileSync(STUDY_INDEX_OUT, JSON.stringify(studyIndex), 'utf-8');

// ── Report sizes ──

function fileSizeKB(path: string): string {
  try {
    const stats = require('node:fs').statSync(path);
    return (stats.size / 1024).toFixed(0) + ' KB';
  } catch {
    return '?';
  }
}

console.log(`\n=== Build Data Complete ===`);
console.log(`  appData.json:    ${fileSizeKB(APP_DATA_OUT)}`);
console.log(`  studyIndex.json: ${fileSizeKB(STUDY_INDEX_OUT)}`);
console.log(`  Keys: cards=${Object.keys(cardsMap).length} barRange=${Object.keys(barRangeMap).length} evidence=${Object.keys(evidenceMap).length} scatter=${Object.keys(scatterMap).length} grid=${Object.keys(gridMap).length} perHour=${Object.keys(perHourMap).length}`);

// ── formatPerHour helper ──

function formatPerHour(
  val: number,
  type: 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange',
  unit: string,
): string {
  const sign = val < 0 ? '' : '+';
  const num = val.toFixed(type === 'oddsRatio' ? 2 : type === 'beta' ? 2 : 1);
  switch (type) {
    case 'oddsRatio': return `${sign}${num}× odds`;
    case 'percent': return `${sign}${num}%`;
    case 'beta': return `${sign}${num} β`;
    case 'unitChange': return `${sign}${num} ${unit || 'points'}`;
    default: return `${sign}${num}`;
  }
}
