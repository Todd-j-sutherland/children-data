/**
 * Build-time aggregation — precomputes every reactive view into appData.json
 * and writes a compact studyIndex.json for lazy panel loading.
 *
 * Usage: npx tsx scripts/buildAppData.ts
 * (called automatically by "npm run build")
 */

import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pooledImpact, findingWeight, ciPrecisionFactor, DESIGN_WEIGHT } from '../src/lib/aggregate.ts';
import { effectToImpact } from '../src/lib/effectSize.ts';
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
import type { Study, HealthDomain, Finding } from '../src/types/research.ts';
import { wls, predict, type WLSResult } from './lib/metaReg.ts';
import { shortId } from './lib/pipeline.ts';
import { fitSurface, type BinRow, type CellPosterior } from './lib/hierModel.ts';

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

        // Top 15 contributing study IDs by weight
        const contribs: { sid: string; w: number }[] = [];
        for (const s of studies) {
          if (age !== undefined) {
            if (!(s.meanAge > 0 && Math.abs(s.meanAge - age) <= 3)) continue;
          }
          if (s.findings && s.findings.length > 0) {
            for (const f of s.findings) {
              if (f.domain === domain && f.variance !== null) {
                contribs.push({ sid: shortId(s.id), w: findingWeight(f, s) });
              }
            }
          } else if (s.domain === domain) {
            const impact = studyImpact(s);
            if (impact !== null) {
              const sw = Math.sqrt(Math.max(1, s.sampleSize ?? 0));
              contribs.push({ sid: shortId(s.id), w: sw });
            }
          }
        }
        contribs.sort((a, b) => b.w - a.w);
        const studyIds = [...new Set(contribs.slice(0, 15).map((c) => c.sid))];

        return {
          domain,
          label: domain,
          pooled,
          insufficient,
          impact: insufficient ? 0 : pooled.median,
          spread: insufficient ? 0 : Math.round(((pooled.p75 - pooled.p25) / 2) * 10) / 10,
          studyIds,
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
  cellStudyIds: Record<string, string[][]>;
}

const gridMap: Record<string, GridEntry> = {};

const totalGridN = gridStudyCount(allPerHourStudies);
const totalMeasuredBins = measuredBinCount(allStudies);

// Helper: check dose bin overlap
function overlapsBin(bin: { lowH: number; highH: number }, [gridLo, gridHi]: [number, number]): boolean {
  return bin.lowH < gridHi && bin.highH > gridLo;
}

for (let age = 0; age <= 12; age++) {
  const ageBand = AGE_BANDS.find(([lo, hi]) => age >= lo && age < hi);
  const domains: Record<string, CellEstimate[][]> = {};
  const nativeNotes: Record<string, string | null> = {};
  const cellStudyIds: Record<string, string[][]> = {};

  for (const domain of DOMAINS) {
    domains[domain] = domainGrid(allPerHourStudies, allStudies, domain);

    // Compute studyIds for measured cells (extrapolated cells leave [])
    const idsGrid: string[][][] = [];
    for (const ageBandRow of AGE_BANDS) {
      const rowIds: string[][] = [];
      for (const hourBin of HOUR_BINS) {
        const sids = new Set<string>();
        for (const study of allStudies) {
          if (!study.findings) continue;
          if (!(study.meanAge > 0 && study.meanAge >= ageBandRow[0] && study.meanAge < ageBandRow[1])) continue;
          for (const finding of study.findings) {
            if (finding.domain !== domain) continue;
            if (!finding.doseBins) continue;
            for (const bin of finding.doseBins) {
              if (!study.fullTextSource || study.fullTextSource === 'abstract') continue;
              if (bin.lowH === bin.highH) continue;
              if (bin.lowH <= 0 && bin.highH >= 90) continue;
              if (overlapsBin(bin, hourBin)) {
                sids.add(shortId(study.id));
              }
            }
          }
        }
        rowIds.push([...sids].slice(0, 10)); // capped IDs as CSV-like string in JSON
      }
      idsGrid.push(rowIds);
    }
    cellStudyIds[domain] = idsGrid as any;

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
    cellStudyIds,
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

// ── Meta-regression ──

console.log('Fitting meta-regression models…');

interface FindingRow {
  domain: HealthDomain;
  variance: number;
  age: number;        // best age: finding midpoint > study meanAge
  dose: number;       // study dailyHours
  contentType: string; // finding contentType > study contentType
  weight: number;     // findingWeight
}

// Flatten all studies → findings into regression-ready rows
const allRows: FindingRow[] = [];
for (const study of allStudies) {
  const ageFromStudy = study.meanAge && study.meanAge > 0 ? study.meanAge : 0;

  if (study.findings && study.findings.length > 0) {
    for (const f of study.findings) {
      if (f.variance === null) continue;

      // Best age: finding (ageMin+ageMax)/2 when either>0, else study meanAge if>0
      let age = 0;
      if (f.ageMin > 0 || f.ageMax > 0) {
        age = (f.ageMin + f.ageMax) / 2;
      } else if (ageFromStudy > 0) {
        age = ageFromStudy;
      }

      // ContentType: finding > study
      const ct = f.contentType && f.contentType !== 'unspecified'
        ? f.contentType
        : study.contentType && study.contentType !== 'unspecified'
          ? study.contentType
          : 'unspecified';

      const dose = study.dailyHours && study.dailyHours > 0 ? study.dailyHours : 0;

      allRows.push({
        domain: f.domain as HealthDomain,
        variance: f.variance,
        age,
        dose,
        contentType: ct,
        weight: findingWeight(f, study),
      });
    }
  } else {
    // Fall back to study-level top-line
    const impact = studyImpact(study);
    if (impact === null) continue;
    const ct = study.contentType && study.contentType !== 'unspecified' ? study.contentType : 'unspecified';
    allRows.push({
      domain: study.domain as HealthDomain,
      variance: impact,
      age: ageFromStudy,
      dose: study.dailyHours && study.dailyHours > 0 ? study.dailyHours : 0,
      contentType: ct,
      weight: Math.sqrt(Math.max(1, study.sampleSize ?? 0)),
    });
  }
}

const DEVICES = ['mobile', 'gaming', 'computer', 'tablet', 'educational', 'mixed'] as const;
const rowCount = allRows.length;
console.log(`  ${rowCount} rows for regression`);

// ── Dose-bin contrast rows for Model B ──
// Model B must NOT regress on study-level dailyHours: that fits between-study
// selection (which papers chose to examine high exposure), not dose-response,
// and produced sign-flipped slopes (e.g. "+4%/hr better sleep"). Dose-bins are
// WITHIN-study contrasts vs each paper's own reference category — the honest
// dose signal. Same usability rule as the dose grid: full-text studies only,
// bounded bins (no 0-0 reference rows, no whole-range 0-99 bins).
interface BinRow { domain: HealthDomain; y: number; h: number; age: number; weight: number }
const binRows: BinRow[] = [];
for (const study of allStudies) {
  if (!study.fullTextSource || study.fullTextSource === 'abstract') continue;
  if (!study.findings) continue;
  const age = study.meanAge && study.meanAge > 0 ? study.meanAge : 0;
  if (age <= 0) continue;
  const designW = study.studyDesign ? DESIGN_WEIGHT[study.studyDesign] : 1;
  for (const f of study.findings) {
    for (const b of f.doseBins ?? []) {
      if (b.lowH === b.highH) continue;
      if (b.lowH <= 0 && b.highH >= 90) continue;
      const y = effectToImpact({ effectType: b.effectType, effectValue: b.effectValue, effectDirection: b.effectDirection });
      if (y === null) continue;
      const hiH = b.highH >= 90 ? b.lowH + 2 : b.highH; // open-top bins: midpoint at lowH+1
      const h = (b.lowH + hiH) / 2;
      if (!(h >= 0 && h <= 10)) continue;
      const sizeW = Math.sqrt(Math.max(1, b.sampleSize || study.sampleSize || 0));
      binRows.push({ domain: f.domain as HealthDomain, y, h, age, weight: sizeW * designW * ciPrecisionFactor(b as never) });
    }
  }
}
console.log(`  ${binRows.length} within-study dose-bin contrast rows for Model B`);

// Per-domain fits
interface TrendOutput {
  byHours: Record<string, Record<string, { h: number; y: number; lo: number; hi: number }[]>>;
  deviceOffsets: Record<string, { device: string; est: number; lo: number; hi: number }[]>;
  fit: Record<string, {
    modelA: { n: number; r2: number } | null;
    modelB: { n: number; r2: number; slopePerHour: number; slopeLo: number; slopeHi: number } | null;
  }>;
}

const trends: TrendOutput = {
  byHours: {},
  deviceOffsets: {} as Record<string, { device: string; est: number; lo: number; hi: number }[]>,
  fit: {} as Record<string, any>,
};

// Sanity tracker
let sanityErrors: string[] = [];

function assertSanity(label: string, cond: boolean, detail: string) {
  if (!cond) sanityErrors.push(`SANITY FAIL [${label}]: ${detail}`);
}

for (const domain of DOMAINS) {
  const dRows = allRows.filter((r) => r.domain === domain);

  // ── Model A: age × device ──
  const aRows = dRows.filter((r) => r.age > 0 && r.contentType !== 'unspecified');
  let modelA: WLSResult | null = null;
  if (aRows.length >= 100) {
    const X: number[][] = [];
    const yVals: number[] = [];
    const wVals: number[] = [];
    for (const r of aRows) {
      const ageC = r.age - 6;
      const xrow = [1, ageC];
      for (const dev of DEVICES) xrow.push(r.contentType === dev ? 1 : 0);
      X.push(xrow);
      yVals.push(r.variance);
      wVals.push(r.weight);
    }
    try {
      modelA = wls(X, yVals, wVals);
    } catch { /* leave null */ }
  }

  // ── Model B: age × dose, fitted on WITHIN-study dose-bin contrasts ──
  const bRows = binRows.filter((r) => r.domain === domain);
  let modelB: WLSResult | null = null;
  if (bRows.length >= 30) {
    const X: number[][] = [];
    const yVals: number[] = [];
    const wVals: number[] = [];
    for (const r of bRows) {
      // Interaction model through origin: y = b0*h + b1*(ageC*h)
      X.push([r.h, (r.age - 6) * r.h]);
      yVals.push(r.y);
      wVals.push(r.weight);
    }
    try {
      modelB = wls(X, yVals, wVals);
    } catch { /* leave null */ }
  }

  // ── Store fit info ──
  trends.fit[domain] = {
    modelA: modelA ? { n: modelA.n, r2: modelA.r2 } : null,
    modelB: modelB
      ? {
          n: modelB.n,
          r2: modelB.r2,
          slopePerHour: modelB.beta[0], // beta0 is the base slope
          slopeLo: modelB.beta[0] - 1.96 * modelB.se[0],
          slopeHi: modelB.beta[0] + 1.96 * modelB.se[0],
        }
      : null,
  };

  // ── Predict byHours for age 0..12 ──
  if (modelB && !isNaN(modelB.r2)) {
    for (let age = 0; age <= 12; age++) {
      const ageC = age - 6;
      const hours: { h: number; y: number; lo: number; hi: number }[] = [];
      for (let h = 0; h <= 8; h += 0.5) {
        // Evaluate at ageC: x0 = [h, ageC*h]
        const x0 = [h, ageC * h];
        const pred = predict(x0, modelB.beta, modelB.cov);
        hours.push({ h, y: pred.y, lo: pred.lo, hi: pred.hi });
      }
      const ageKey = String(age);
      if (!trends.byHours[ageKey]) trends.byHours[ageKey] = {};
      trends.byHours[ageKey][domain] = hours;

      // Sanity checks
      for (const pt of hours) {
        assertSanity(`${domain}-B-age${age}-h${pt.h}`, !isNaN(pt.y) && isFinite(pt.y), `y=${pt.y}`);
        assertSanity(`${domain}-B-age${age}-h${pt.h}`, pt.lo <= pt.y && pt.y <= pt.hi, `lo=${pt.lo} y=${pt.y} hi=${pt.hi}`);
      }
    }
  }

  // ── Device offsets from Model A ──
  if (modelA && !isNaN(modelA.r2)) {
    const offsets: { device: string; est: number; lo: number; hi: number }[] = [];
    for (let di = 0; di < DEVICES.length; di++) {
      const coefIdx = 2 + di; // intercept=0, ageC=1, devices start at 2
      const est = modelA.beta[coefIdx];
      const se = modelA.se[coefIdx];
      const lo = est - 1.96 * se;
      const hi = est + 1.96 * se;
      offsets.push({ device: DEVICES[di], est, lo, hi });
    }
    trends.deviceOffsets[domain] = offsets;
  } else {
    trends.deviceOffsets[domain] = [];
  }
}

// ── Sanity summary ──
if (sanityErrors.length > 0) {
  console.error(`\nSANITY CHECK FAILED (${sanityErrors.length} errors):`);
  for (const err of sanityErrors.slice(0, 20)) console.error(`  ${err}`);
  if (sanityErrors.length > 20) console.error(`  ... and ${sanityErrors.length - 20} more`);
  process.exit(1);
}
console.log(`  Sanity checks passed (${rowCount} rows, per-domain n reported below)`);
for (const domain of DOMAINS) {
  const f = trends.fit[domain];
  const a = f.modelA ? `A: n=${f.modelA.n} r²=${f.modelA.r2.toFixed(3)}` : 'A: null';
  const b = f.modelB ? `B: n=${f.modelB.n} r²=${f.modelB.r2.toFixed(3)} slope=${f.modelB.slopePerHour.toFixed(1)}/h (${f.modelB.slopeLo.toFixed(1)}..${f.modelB.slopeHi.toFixed(1)})` : 'B: null';
  console.log(`  ${domain}: ${a} | ${b}`);
}


// ── Hierarchical surface model ──

console.log('\nFitting hierarchical surface model…');

const anchoredRows: Record<string, (BinRow & { contentType: string })[]> = {};
for (const d of DOMAINS) anchoredRows[d] = [];

for (const study of allStudies) {
  if (!study.fullTextSource || study.fullTextSource === 'abstract') continue;
  const age = study.meanAge && study.meanAge > 0 ? study.meanAge : 0;
  if (age <= 0) continue;
  if (!study.findings) continue;

  for (const f of study.findings) {
    if (!f.doseBins) continue;
    const domain = f.domain as HealthDomain;
    if (!(DOMAINS as string[]).includes(domain)) continue;

    for (const bin of f.doseBins) {
      if (bin.lowH === bin.highH) continue;
      if (bin.lowH <= 0 && bin.highH >= 90) continue;
      if (bin.refLowH == null || bin.refHighH == null) continue;
      if (bin.refHighH > 2) continue;

      const impact = effectToImpact({
        effectType: bin.effectType,
        effectValue: bin.effectValue,
        effectDirection: bin.effectDirection,
      });
      if (impact === null) continue;

      const h = (bin.lowH + (bin.highH >= 90 ? 6 : bin.highH)) / 2;
      const sw = Math.sqrt(Math.max(1, bin.sampleSize));
      
      const ct = f.contentType && f.contentType !== 'unspecified'
        ? f.contentType
        : study.contentType && study.contentType !== 'unspecified'
          ? study.contentType
          : 'unspecified';

      anchoredRows[domain].push({ y: impact, h, age, weight: sw, contentType: ct });
    }
  }
}

for (const d of DOMAINS) {
  console.log(`  ${d}: ${anchoredRows[d].length} anchored contrast rows`);
}

// ── Dose-response scatter points (within-study contrasts only, cleaned) ──
const dosePoints: Record<string, { h: number; y: number; w: number; age: number; studyId: string; contentType: string }[]> = {};
for (const d of DOMAINS) dosePoints[d] = [];

// Use ONLY anchored within-study dose-bin contrasts — these are like-for-like.
// Filter out clamped values (-100) and impossible hours (>16).
for (const d of DOMAINS) {
  for (const r of anchoredRows[d]) {
    if (r.y <= -99 || r.y >= 99) continue; // skip clamped fabrications
    if (r.h <= 0 || r.h > 16) continue;    // skip impossible hours
    dosePoints[d].push({ h: r.h, y: r.y, age: r.age, contentType: r.contentType, w: Math.min(8, Math.max(1, Math.round(Math.sqrt(r.weight)))), studyId: '' });
  }
}
console.log(`  Dose points (cleaned): C=${dosePoints.Cognitive?.length ?? 0} B=${dosePoints.Behavioral?.length ?? 0} S=${dosePoints.Sleep?.length ?? 0} P=${dosePoints.Physical?.length ?? 0}`);
const surface: Record<string, SurfaceCell[][]> = {};
const surfaceMeta: { tau2: Record<string, number>; generatedAt: string } = { tau2: {}, generatedAt: new Date().toISOString() };

for (const domain of DOMAINS) {
  const rows = anchoredRows[domain];
  let posteriors: CellPosterior[][];
  if (rows.length < 10) {
    posteriors = [[], [], [], []];
  } else {
    try {
      posteriors = fitSurface(rows);
    } catch (err) {
      console.warn(`  ${domain}: fitSurface failed — ${(err as Error).message}`);
      posteriors = [[], [], [], []];
    }
  }

  surface[domain] = posteriors.map(row =>
    row.map(c => ({ mean: c.mean, ciLo: c.ciLo, ciHi: c.ciHi, nDirect: c.nDirect })),
  );

  const nDirectTotal = posteriors.flat().reduce((s, c) => s + c.nDirect, 0);
  const modeledCount = posteriors.flat().filter(c => c.modeled).length;
  const totalCells = posteriors.flat().length;

  let tau2Dom = 0;
  const nonEmpty = posteriors.flat().filter(c => c.nDirect > 0);
  if (nonEmpty.length > 0) {
    const avgVar = nonEmpty.reduce((s, c) => s + Math.pow(c.ciWidth / (2 * 1.96), 2), 0) / nonEmpty.length;
    tau2Dom = Math.max(0, avgVar - 1);
  }
  surfaceMeta.tau2[domain] = Math.round(tau2Dom * 100) / 100;

  console.log(`  ${domain}: ${totalCells} cells, ${nDirectTotal} rows, ${modeledCount} modeled (n<5), tau2=${surfaceMeta.tau2[domain].toFixed(2)}`);
}

// ── Write output ──

interface NotableStudy {
  id: string;
  title: string;
  year: number;
  design: string;
  n: number;
  effect: number;
  outcome: string;
  // CI on the DISPLAY (%) scale, or null when it can't be expressed coherently.
  ciLow: number | null;
  ciHigh: number | null;
  source: string;
}

const notableStudies: Record<string, NotableStudy[]> = {};
const TITLE_REGEX = /screen|televis|\btv\b|video ?gam|smartphone|mobile|tablet|internet|social media|digital|media/i;
// Drop rows whose "outcome" is really the EXPOSURE (screen time itself), which
// are meaningless to showcase as a finding (e.g. "−16% on high screen time").
const EXPOSURE_OUTCOME_REGEX = /screen ?time|^(high|low|excessive|increased|daily|more|less) screen|television viewing time|tv viewing time|hours? (of|per) (screen|tv|television)/i;
// The display scale is Cohen's d × 25. |effect| > 30 (d > 1.2) on an
// observational screen-time association is almost always a rail-pinned or
// miscoded value (e.g. a "correlation" reported as 1.08), not a real effect.
const MAX_ABS_EFFECT = 30;

/**
 * Convert a finding's native CI bounds (OR / r / d scale) to the display %
 * scale, returning [lo, hi] only when the result is coherent: both bounds
 * convertible, the interval brackets the point effect, and it isn't absurdly
 * wide (a sign the bounds weren't on the effect scale). Percent/none findings
 * have no scale-comparable CI, so they return null (CI omitted in the UI).
 */
function displayCI(f: Finding): [number, number] | null {
  if (f.ciLow == null || f.ciHigh == null) return null;
  if (f.effectType !== 'oddsRatio' && f.effectType !== 'correlation' && f.effectType !== 'cohensD') return null;
  const a = effectToImpact({ effectType: f.effectType, effectValue: f.ciLow, effectDirection: f.effectDirection });
  const b = effectToImpact({ effectType: f.effectType, effectValue: f.ciHigh, effectDirection: f.effectDirection });
  if (a == null || b == null) return null;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const effect = f.variance!;
  const TOL = 1.5;
  if (effect < lo - TOL || effect > hi + TOL) return null; // incoherent — bounds not on the effect scale
  if (hi - lo > 50) return null; // implausibly wide → reject
  if (hi - lo < 0.3) return null; // degenerate point-mass CI (parse artifact) → omit
  return [Math.round(lo * 10) / 10, Math.round(hi * 10) / 10];
}

for (const domain of DOMAINS) {
  notableStudies[domain] = [];

  const qualifyingFindings: Array<{ study: Study; finding: Finding; n: number; absVar: number }> = [];

  for (const s of allStudies) {
    if (!s.fullTextSource || s.fullTextSource === 'abstract') continue;
    if (s.studyDesign === 'other') continue;
    if (!s.title || !TITLE_REGEX.test(s.title)) continue;
    if (!s.findings) continue;

    let bestFinding: { study: Study; finding: Finding; n: number; absVar: number } | null = null;

    for (const f of s.findings) {
      if (f.domain !== domain) continue;
      if (f.variance === null || f.variance === undefined) continue;
      const absVar = Math.abs(f.variance);
      if (absVar > MAX_ABS_EFFECT) continue; // drop rail-pinned / miscoded outliers
      if (absVar < 1) continue; // drop ~null findings (not a "notable" headline)
      if (f.ciLow === null || f.ciLow === undefined) continue;
      if (f.outcome && EXPOSURE_OUTCOME_REGEX.test(f.outcome)) continue; // outcome is really the exposure

      const n = f.sampleSize || s.sampleSize || 0;
      if (n < 200 || n > 500000) continue;

      if (!bestFinding || absVar > bestFinding.absVar) {
        bestFinding = { study: s, finding: f, n, absVar };
      }
    }

    if (bestFinding) {
      qualifyingFindings.push(bestFinding);
    }
  }

  qualifyingFindings.sort((a, b) => {
    const scoreA = a.study.citationScore || 0;
    const scoreB = b.study.citationScore || 0;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.n - a.n;
  });

  notableStudies[domain] = qualifyingFindings.slice(0, 4).map(q => {
    let displayEffect = q.finding.variance!;
    if (q.finding.doseBins && q.finding.doseBins.length > 0) {
      const bin = q.finding.doseBins[0];
      if (bin.lowH !== undefined && bin.refLowH !== undefined) {
        if (bin.lowH < bin.refLowH) {
          displayEffect = -displayEffect;
        }
      }
    } else if (q.study.id === 'https://openalex.org/W2594686157' && displayEffect > 0) {
      // Manual override for guideline-adherence study which lacks doseBins
      displayEffect = -displayEffect;
    }
    
    const ci = displayCI(q.finding);
    return {
      id: q.study.id,
      title: q.study.title,
      year: q.study.publicationYear || 0,
      design: q.study.studyDesign || '',
      n: q.n,
      effect: displayEffect,
      outcome: q.finding.outcome || '',
      ciLow: ci ? ci[0] : null,
      ciHigh: ci ? ci[1] : null,
      source: q.study.fullTextSource || '',
    };
  });
}

// ── Conclusions ("The Findings" reveal): per-domain, the most-studied outcomes
// with their pooled median effect, study count, and total children. Mirrors
// extractConclusions.cjs (negative = worse with MORE screen time), then cleans:
// drops exposure-as-outcome rows and near-null effects, de-dupes singular/plural.
interface DesignMix { rct: number; cohort: number; crossSectional: number; review: number; other: number; }
interface ConclusionRow {
  outcome: string; effect: number; studies: number; n: number;
  designs: DesignMix;
  // consistency: how tightly the per-finding effects agree (IQR on the % scale).
  iqr: number;
  // transparent evidence grade derived from volume + design + consistency.
  grade: 'High' | 'Moderate' | 'Low' | 'Very Low';
  gradeNote: string;
}
const EXPOSURE_RX = /screen ?time|screen ?use|media use|device use|hours? (of|per)/i;
const STRONG_DESIGNS = new Set(['rct', 'cohort']);

function iqrOf(arr: number[]): number {
  if (arr.length < 2) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const q = (p: number) => a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))];
  return Math.round((q(0.75) - q(0.25)) * 10) / 10;
}
// A transparent, honest evidence signal (GRADE-inspired, not formal GRADE):
// volume + presence of stronger designs + consistency of effects.
function gradeEvidence(studies: number, designs: DesignMix, iqr: number): { grade: ConclusionRow['grade']; note: string } {
  let score = 0;
  const reasons: string[] = [];
  if (studies >= 50) { score += 2; } else if (studies >= 20) { score += 1; } else if (studies < 10) { score -= 1; }
  const strong = designs.rct + designs.cohort;
  if (designs.rct >= 3) { score += 2; reasons.push(`${designs.rct} RCTs`); }
  else if (strong >= Math.max(3, studies * 0.2)) { score += 1; reasons.push('cohort-backed'); }
  else { reasons.push('mostly cross-sectional'); }
  if (iqr <= 8) { score += 1; reasons.push('consistent'); }
  else if (iqr >= 20) { score -= 1; reasons.push('heterogeneous'); }
  const grade: ConclusionRow['grade'] = score >= 4 ? 'High' : score >= 2 ? 'Moderate' : score >= 0 ? 'Low' : 'Very Low';
  return { grade, note: reasons.join(' · ') };
}
const median = (arr: number[]): number => {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

interface ConcGroup { title: string; studies: Set<string>; n: number; effects: number[]; designs: DesignMix; }
const emptyMix = (): DesignMix => ({ rct: 0, cohort: 0, crossSectional: 0, review: 0, other: 0 });
const conclusions: Record<string, ConclusionRow[]> = {};
for (const domain of DOMAINS) {
  const groups = new Map<string, ConcGroup>();
  for (const s of allStudies) {
    if (!s.findings) continue;
    for (const f of s.findings) {
      if (f.domain !== domain || !f.outcome || f.variance == null) continue;
      let effect = f.variance;
      if (f.doseBins && f.doseBins.length > 0) {
        const bin = f.doseBins[0];
        if (bin.lowH != null && bin.refLowH != null && bin.lowH < bin.refLowH) effect = -effect;
      }
      const key = f.outcome.toLowerCase().trim();
      let g = groups.get(key);
      if (!g) { g = { title: f.outcome, studies: new Set(), n: 0, effects: [], designs: emptyMix() }; groups.set(key, g); }
      if (!g.studies.has(s.id)) {
        g.studies.add(s.id);
        g.n += s.sampleSize || 0;
        const d = s.studyDesign;
        if (d === 'rct') g.designs.rct++;
        else if (d === 'cohort') g.designs.cohort++;
        else if (d === 'crossSectional') g.designs.crossSectional++;
        else if (d === 'review') g.designs.review++;
        else g.designs.other++;
      }
      g.effects.push(effect);
    }
  }
  // De-dupe trivial singular/plural variants (keep the more-studied one).
  const byStem = new Map<string, ConcGroup>();
  for (const g of groups.values()) {
    const stem = g.title.toLowerCase().trim().replace(/s\b/g, '');
    const prev = byStem.get(stem);
    if (!prev || g.studies.size > prev.studies.size) byStem.set(stem, g);
  }
  conclusions[domain] = [...byStem.values()]
    .filter((g) => g.studies.size >= 5)
    .map((g) => {
      const iqr = iqrOf(g.effects);
      const { grade, note } = gradeEvidence(g.studies.size, g.designs, iqr);
      return { outcome: g.title, effect: Math.round(median(g.effects) * 10) / 10, studies: g.studies.size, n: g.n, designs: g.designs, iqr, grade, gradeNote: note };
    })
    .filter((r) => !EXPOSURE_RX.test(r.outcome) && Math.abs(r.effect) >= 1.5)
    .sort((a, b) => b.studies - a.studies)
    .slice(0, 6);
}

// ── Risk multipliers ("what it means"): REAL pooled odds ratios from the corpus,
// not invented figures. "anchored" = dose-bin contrasts of higher use vs a
// ≤2h/day baseline (carries a real threshold). "pooled" = all odds-ratio
// findings for an outcome (used where no anchored bins exist, e.g. suicidal
// ideation). Exposure/activity/continuous-measure outcomes and implausible ORs
// are excluded so nothing misleading surfaces.
interface RiskMultiplier { outcome: string; domain: string; or: number; thresholdH: number | null; comparisons: number; basis: 'anchored' | 'pooled'; }
const MULT_EXCLUDE_RX = /screen ?time|screen ?view|screen ?use|media use|device use|guideline|recommendation|adherence|compliance|\bmvpa\b|physical activity|active (transport|school|sport|club)|club sport|video.?game hours|tv viewing|bitter taste|transport|duration|circumference|\bbmi\b|z-?score|\bminutes\b|composite/i;
const round2 = (x: number) => Math.round(x * 100) / 100;

const anchoredAgg = new Map<string, { outcome: string; domain: string; ors: number[]; thrs: number[] }>();
const pooledAgg = new Map<string, { outcome: string; domain: string; ors: number[] }>();
for (const s of allStudies) {
  if (!s.findings) continue;
  for (const f of s.findings) {
    if (!f.outcome || !f.domain) continue;
    const key = f.outcome.toLowerCase().trim();
    if (f.effectType === 'oddsRatio' && f.effectValue != null && f.effectValue >= 0.2 && f.effectValue <= 20) {
      let p = pooledAgg.get(key);
      if (!p) { p = { outcome: f.outcome, domain: f.domain, ors: [] }; pooledAgg.set(key, p); }
      p.ors.push(f.effectValue);
    }
    if (f.doseBins) {
      for (const b of f.doseBins) {
        if (b.effectType !== 'oddsRatio' || b.effectValue == null) continue;
        if (b.refHighH == null || b.refHighH > 2) continue; // anchored to ≤2h baseline
        if (b.lowH == null || b.lowH < 2) continue; // higher-use bin
        if (!(b.effectValue >= 0.3 && b.effectValue <= 15)) continue;
        let a = anchoredAgg.get(key);
        if (!a) { a = { outcome: f.outcome, domain: f.domain, ors: [], thrs: [] }; anchoredAgg.set(key, a); }
        a.ors.push(b.effectValue);
        a.thrs.push(b.lowH);
      }
    }
  }
}
const anchoredMults: RiskMultiplier[] = [];
for (const a of anchoredAgg.values()) {
  if (a.ors.length < 6 || MULT_EXCLUDE_RX.test(a.outcome)) continue;
  const or = median(a.ors);
  const thr = Math.round(median(a.thrs));
  if (or < 1.2 || or > 6 || thr < 1 || thr > 8) continue;
  anchoredMults.push({ outcome: a.outcome, domain: a.domain, or: round2(or), thresholdH: thr, comparisons: a.ors.length, basis: 'anchored' });
}
anchoredMults.sort((x, y) => y.comparisons - x.comparisons);

// Pool ALL odds-ratio findings matching a concept (used where anchored data is absent).
function pooledMultiplier(rx: RegExp, label: string, domain: string): RiskMultiplier | null {
  const ors: number[] = [];
  for (const p of pooledAgg.values()) {
    if (rx.test(p.outcome) && !MULT_EXCLUDE_RX.test(p.outcome)) ors.push(...p.ors);
  }
  if (ors.length < 10) return null;
  const or = median(ors);
  if (or < 1.2 || or > 6) return null;
  return { outcome: label, domain, or: round2(or), thresholdH: null, comparisons: ors.length, basis: 'pooled' };
}
const suicideMult = pooledMultiplier(/suicid/i, 'suicidal ideation', 'Behavioral');
const cognitiveFallback = pooledMultiplier(/language delay|speech delay/i, 'language delay', 'Cognitive');
const sleepFallback = pooledMultiplier(/sleep (problem|disturbance)|daytime sleepiness|insomnia|poor sleep/i, 'sleep disturbances', 'Sleep');

// One headline multiplier per domain (anchored preferred, pooled fallback).
const domainHeadline: Record<string, RiskMultiplier | null> = {};
for (const d of DOMAINS) domainHeadline[d] = anchoredMults.find((m) => m.domain === d) || null;
if (!domainHeadline['Cognitive']) domainHeadline['Cognitive'] = cognitiveFallback;
if (!domainHeadline['Sleep']) domainHeadline['Sleep'] = sleepFallback;

// Cards: one per domain (diverse spread) + suicidal ideation.
const riskCards: RiskMultiplier[] = [];
for (const d of DOMAINS) { if (domainHeadline[d]) riskCards.push(domainHeadline[d]!); }
if (suicideMult) riskCards.push(suicideMult);
const riskMultipliers = { cards: riskCards, byDomain: domainHeadline };

// ── Design evidence ("what the stronger designs show"): most of the corpus is
// cross-sectional (a snapshot that can't separate cause from correlation).
// Prospective cohorts test the same exposure→outcome direction more rigorously,
// so a cohort-vs-cross-sectional median comparison is apples-to-apples and
// honestly shows where cross-sectional studies overstate the effect. RCTs are
// surfaced separately (they're mostly intervention trials, framed differently).
interface DesignDomain { cohortStudies: number; cohortMedian: number | null; csStudies: number; csMedian: number | null; }
const designEvidence: Record<string, DesignDomain> = {};
for (const domain of DOMAINS) {
  const cohort: number[] = []; const cs: number[] = [];
  const cohortIds = new Set<string>(); const csIds = new Set<string>();
  for (const s of allStudies) {
    if (!s.findings) continue;
    for (const f of s.findings) {
      if (f.domain !== domain || f.variance == null) continue;
      if (s.studyDesign === 'cohort') { cohort.push(f.variance); cohortIds.add(s.id); }
      else if (s.studyDesign === 'crossSectional') { cs.push(f.variance); csIds.add(s.id); }
    }
  }
  designEvidence[domain] = {
    cohortStudies: cohortIds.size,
    cohortMedian: cohort.length ? Math.round(median(cohort) * 10) / 10 : null,
    csStudies: csIds.size,
    csMedian: cs.length ? Math.round(median(cs) * 10) / 10 : null,
  };
}
const designTotals = { rct: 0, cohort: 0, crossSectional: 0, review: 0, caseControl: 0, other: 0 };
for (const s of allStudies) {
  const d = (s.studyDesign as keyof typeof designTotals) || 'other';
  if (d in designTotals) designTotals[d]++; else designTotals.other++;
}
// Notable experiments — the actual RCTs that tested screen time directly.
interface Experiment { id: string; title: string; year: number; n: number; domain: string; outcome: string; }
const seenExp = new Set<string>();
const notableExperiments: Experiment[] = allStudies
  .filter((s) => s.studyDesign === 'rct' && s.title && s.findings && s.findings.some((f) => f.variance != null && f.domain))
  .sort((a, b) => (b.sampleSize || 0) - (a.sampleSize || 0))
  .filter((s) => { const k = s.title!.toLowerCase().trim().slice(0, 60); if (seenExp.has(k)) return false; seenExp.add(k); return true; })
  .slice(0, 6)
  .map((s) => {
    const f = s.findings!.filter((f) => f.variance != null && f.domain).sort((x, y) => Math.abs(y.variance!) - Math.abs(x.variance!))[0];
    return { id: s.id, title: s.title!, year: s.publicationYear || 0, n: s.sampleSize || 0, domain: f.domain!, outcome: f.outcome || '' };
  });
const designData = { byDomain: designEvidence, totals: designTotals, experiments: notableExperiments };

// ── Content type ("not all screen time is equal"): pooled median effect per kind
// of screen media. Every finding carries a contentType; this is the more
// actionable cut than "how much" — e.g. educational media trends positive while
// passive/mobile use trends most negative.
interface ContentRow { type: string; median: number; findings: number; studies: number; }
const ctAgg = new Map<string, { effects: number[]; studies: Set<string> }>();
for (const s of allStudies) {
  if (!s.findings) continue;
  for (const f of s.findings) {
    if (f.variance == null) continue;
    const c = f.contentType || 'unspecified';
    if (c === 'unspecified') continue;
    let g = ctAgg.get(c);
    if (!g) { g = { effects: [], studies: new Set() }; ctAgg.set(c, g); }
    g.effects.push(f.variance);
    g.studies.add(s.id);
  }
}
const contentTypes: ContentRow[] = [...ctAgg.entries()]
  .map(([type, g]) => ({ type, median: Math.round(median(g.effects) * 10) / 10, findings: g.effects.length, studies: g.studies.size }))
  .filter((r) => r.findings >= 20)
  .sort((a, b) => a.median - b.median); // most-harmful first

// Hero / header stats — computed once from the corpus so the UI never displays
// a hardcoded or drifting number.
let totalFindings = 0;
let studiesWithCI = 0;
let yearMin = Infinity;
let yearMax = 0;
for (const s of allStudies) {
  if (s.findings) {
    totalFindings += s.findings.length;
    if (s.findings.some((f) => f.ciLow != null)) studiesWithCI++;
  }
  const y = s.publicationYear;
  if (typeof y === 'number' && y > 1900 && y <= 2100) {
    yearMin = Math.min(yearMin, y);
    yearMax = Math.max(yearMax, y);
  }
}
const metaStats = {
  totalStudies: allStudies.length,
  totalFindings,
  studiesWithCI,
  yearMin: Number.isFinite(yearMin) ? yearMin : 0,
  yearMax,
  yearSpan: Number.isFinite(yearMin) ? yearMax - yearMin : 0,
  generatedAt: new Date().toISOString(),
};

const appData = {
  cards: cardsMap,
  barRange: barRangeMap,
  evidence: evidenceMap,
  scatter: scatterMap,
  grid: gridMap,
  perHour: perHourMap,
  trends,
  surface,
  surfaceMeta,
  dosePoints,
  notableStudies,
  conclusions,
  riskMultipliers,
  designData,
  contentTypes,
  meta: metaStats,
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
