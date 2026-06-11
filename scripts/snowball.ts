/**
 * Citation Snowballing — discover new candidate papers by following references
 * and citers of the live corpus, screen for relevance, and ingest the top
 * candidates through the full-text + extraction pipeline.
 *
 * Usage:
 *   export DEEPSEEK_API_KEY=sk-...          # stage 3 only
 *   SNOWBALL_LIMIT=150 npx tsx scripts/snowball.ts  # sample
 *   SNOWBALL_LIMIT=1000 npx tsx scripts/snowball.ts # full run
 *
 *   SNOWBALL_STAGE=discover npx tsx scripts/snowball.ts  # stage 1 only
 *   SNOWBALL_STAGE=screen npx tsx scripts/snowball.ts    # stage 2 only (needs raw)
 *   SNOWBALL_STAGE=ingest npx tsx scripts/snowball.ts    # stage 3 only (needs candidates)
 *
 * Env:
 *   CONCURRENCY (default 5, max 8) — DeepSeek concurrency
 *   SNOWBALL_LIMIT (default 1000) — how many top candidates to ingest
 */

import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  mapPool,
  withRetry,
  sleep,
  shortId,
  citationsToConfidence,
  reconstructAbstract,
} from './lib/pipeline.ts';
import { resolveMetadata } from './lib/openalexMeta.ts';
import { resolveFullText } from './lib/fulltext.ts';
import type { PaperMeta } from './lib/openalexMeta.ts';
import type { FullTextResult } from './lib/fulltext.ts';
import {
  parseCache,
  truncateFulltext,
  extractFindings,
  pickPrimary,
} from './lib/extraction.ts';
import type { Study, Finding } from '../src/types/research.ts';

// ── Config ──

const CORPUS_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/snowballed.json');
const RAW_PATH = resolve(import.meta.dirname, '../data/snowball-raw.json');
const CANDIDATES_PATH = process.env.CANDIDATES_PATH
  ? resolve(process.cwd(), process.env.CANDIDATES_PATH)
  : resolve(import.meta.dirname, '../data/snowball-candidates.json');
const CHECKPOINT_PATH = process.env.CHECKPOINT_PATH
  ? resolve(process.cwd(), process.env.CHECKPOINT_PATH)
  : resolve(import.meta.dirname, '../data/snowball-checkpoint.json');
const FULLTEXT_DIR = resolve(import.meta.dirname, '../data/fulltext');

const SNOWBALL_LIMIT = Number(process.env.MEGA_LIMIT || process.env.SNOWBALL_LIMIT) || 2000;
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.CONCURRENCY) || 5));
const STAGE = process.env.SNOWBALL_STAGE || 'all'; // discover | screen | ingest | all

// ── Stage 1: Discover ──

interface RawData {
  generatedAt: string;
  fromRefs: number;
  fromCiters: number;
  uniqueNew: number;
  ids: string[];
}

async function stage1Discover(corpusIds: string[]): Promise<RawData> {
  if (existsSync(RAW_PATH)) {
    console.log('Stage 1: snowball-raw.json exists — skipping.\n');
    return JSON.parse(readFileSync(RAW_PATH, 'utf-8')) as RawData;
  }

  console.log('Stage 1: Discover references + citers\n');
  const discovered = new Set<string>();
  let fromRefs = 0;
  let fromCiters = 0;
  const shortCorpusIds = corpusIds.map(shortId);

  // ── 1a: References (batch, 50 ids/request) ──
  console.log('  Fetching references…');
  const CHUNK = 50;
  for (let i = 0; i < shortCorpusIds.length; i += CHUNK) {
    const chunk = shortCorpusIds.slice(i, i + CHUNK);
    const filter = chunk.join('|');
    const url = `https://api.openalex.org/works?filter=openalex_id:${filter}&select=id,referenced_works&per-page=${CHUNK}`;

    try {
      const res = await withRetry(() => fetch(url));
      if (!res.ok) {
        console.warn(`    Ref batch HTTP ${res.status} at offset ${i}`);
        continue;
      }
      const data = (await res.json()) as {
        results?: Array<{ id: string; referenced_works?: string[] }>;
      };
      for (const r of data.results ?? []) {
        for (const refUrl of r.referenced_works ?? []) {
          const refId = shortId(refUrl);
          if (!shortCorpusIds.includes(refId)) {
            if (!discovered.has(refUrl)) {
              discovered.add(refUrl);
              fromRefs++;
            }
          }
        }
      }
    } catch (err) {
      console.warn(`    Ref batch error at offset ${i}: ${(err as Error).message}`);
    }
    if (i + CHUNK < shortCorpusIds.length) await sleep(120);
    if ((i / CHUNK) % 10 === 0 || i + CHUNK >= shortCorpusIds.length) {
      console.log(`    …${Math.min(i + CHUNK, shortCorpusIds.length)}/${shortCorpusIds.length} (${discovered.size} unique so far)`);
    }
  }
  console.log(`  References done: ${fromRefs} new IDs (${discovered.size} unique)\n`);

  // ── 1b: Citers (one request per corpus study) ──
  console.log('  Fetching citers…');
  for (let i = 0; i < shortCorpusIds.length; i++) {
    const sid = shortCorpusIds[i];
    const url = `https://api.openalex.org/works?filter=cites:${sid}&select=id,title,cited_by_count,publication_year&per-page=200&sort=cited_by_count:desc`;

    try {
      const res = await withRetry(() => fetch(url));
      if (!res.ok) {
        if (i % 200 === 0) console.warn(`    Citer HTTP ${res.status} at offset ${i}`);
        continue;
      }
      const data = (await res.json()) as {
        results?: Array<{ id: string }>;
      };
      for (const r of data.results ?? []) {
        const citerId = r.id;
        const citerShort = shortId(citerId);
        if (!shortCorpusIds.includes(citerShort)) {
          if (!discovered.has(citerId)) {
            discovered.add(citerId);
            fromCiters++;
          }
        }
      }
    } catch (err) {
      if (i % 200 === 0) console.warn(`    Citer error at offset ${i}: ${(err as Error).message}`);
    }

    await sleep(120);

    if ((i + 1) % 100 === 0 || i + 1 === shortCorpusIds.length) {
      console.log(`    …${i + 1}/${shortCorpusIds.length} (${discovered.size} unique so far)`);
    }
  }
  console.log(`  Citers done: ${fromCiters} new IDs (${discovered.size} unique)\n`);

  const raw: RawData = {
    generatedAt: new Date().toISOString(),
    fromRefs,
    fromCiters,
    uniqueNew: discovered.size,
    ids: [...discovered],
  };

  writeFileSync(RAW_PATH, JSON.stringify(raw, null, 2), 'utf-8');
  console.log(`  Saved ${discovered.size} unique new IDs to ${RAW_PATH}\n`);
  return raw;
}

// ── Stage 2: Screen + Rank ──

interface Candidate {
  id: string;
  title: string;
  citations: number;
  year: number;
  abstract: string;
}

interface CandidateData {
  generatedAt: string;
  screened: number;
  kept: number;
  candidates: Candidate[];
}

const MEDIA_RE = /screen|television|\btv\b|video ?gam|smartphone|mobile (phone|device)|tablet|internet|social media|digital media|electronic media/i;
const CHILD_RE = /child|adolescen|toddler|infant|preschool|p(a)?ediatric|youth|teen|school-?age|kindergart/i;

async function stage2Screen(raw: RawData): Promise<CandidateData> {
  if (existsSync(CANDIDATES_PATH)) {
    console.log('Stage 2: snowball-candidates.json exists — skipping.\n');
    return JSON.parse(readFileSync(CANDIDATES_PATH, 'utf-8')) as CandidateData;
  }

  console.log(`Stage 2: Screen ${raw.ids.length} candidates\n`);

  const ids = raw.ids;
  const screened = ids.length;
  const kept: Candidate[] = [];
  const CHUNK = 50;

  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const shortIds = chunk.map(shortId);
    const filter = shortIds.join('|');
    const url = `https://api.openalex.org/works?filter=openalex_id:${filter}&select=id,title,cited_by_count,publication_year,abstract_inverted_index&per-page=${CHUNK}`;

    try {
      const res = await withRetry(() => fetch(url));
      if (!res.ok) {
        console.warn(`    Screen batch HTTP ${res.status} at offset ${i}`);
        continue;
      }
      const data = (await res.json()) as {
        results?: Array<{
          id: string;
          title?: string;
          cited_by_count?: number;
          publication_year?: number;
          abstract_inverted_index?: Record<string, number[]> | null;
        }>;
      };
      for (const r of data.results ?? []) {
        const title = r.title ?? '';
        const hasAbstract = r.abstract_inverted_index != null;

        if (!title || !hasAbstract) continue;

        if (MEDIA_RE.test(title) && CHILD_RE.test(title)) {
          const abstract = reconstructAbstract(r.abstract_inverted_index ?? null);
          kept.push({
            id: r.id,
            title,
            citations: r.cited_by_count ?? 0,
            year: r.publication_year ?? 0,
            abstract,
          });
        }
      }
    } catch (err) {
      console.warn(`    Screen batch error at offset ${i}: ${(err as Error).message}`);
    }

    await sleep(120);

    if (i % 500 === 0 || i + CHUNK >= ids.length) {
      console.log(`    …${Math.min(i + CHUNK, ids.length)}/${ids.length} screened, ${kept.length} kept so far`);
    }
  }

  // Sort by citations desc
  kept.sort((a, b) => b.citations - a.citations);

  const result: CandidateData = {
    generatedAt: new Date().toISOString(),
    screened,
    kept: kept.length,
    candidates: kept,
  };

  writeFileSync(CANDIDATES_PATH, JSON.stringify(result, null, 2), 'utf-8');
  console.log(`\n  Screened: ${screened} | Kept: ${kept.length} | Saved to ${CANDIDATES_PATH}\n`);
  return result;
}

// ── Stage 3: Ingest ──

interface CheckpointEntry {
  id: string;
  status: 'kept' | 'dropped';
  study?: Study;
}

function loadCheckpoint(): Map<string, CheckpointEntry> {
  if (!existsSync(CHECKPOINT_PATH)) return new Map();
  try {
    const arr = JSON.parse(readFileSync(CHECKPOINT_PATH, 'utf-8')) as CheckpointEntry[];
    return new Map(arr.map((e) => [shortId(e.id), e]));
  } catch {
    return new Map();
  }
}

function saveCheckpoint(entries: CheckpointEntry[]): void {
  writeFileSync(CHECKPOINT_PATH, JSON.stringify(entries, null, 2), 'utf-8');
}

function writeCache(sid: string, fullId: string, doi: string | null, result: FullTextResult): string {
  mkdirSync(FULLTEXT_DIR, { recursive: true });
  const frontmatter = [
    '---',
    `id: ${fullId}`,
    `doi: ${doi ?? 'null'}`,
    `source: ${result.source}`,
    `downloadedFrom: ${result.downloadedFrom ?? 'null'}`,
    '---',
  ].join('\n');
  const md = `${frontmatter}\n\n${result.text}`;
  const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
  writeFileSync(cachePath, md, 'utf-8');
  return cachePath;
}

async function fetchAndCache(
  candidate: Candidate,
  metaMap: Map<string, PaperMeta>,
  sid: string,
): Promise<FullTextResult> {
  const meta: PaperMeta = metaMap.get(sid) ?? {
    doi: null,
    pmid: null,
    pmcid: null,
    oaPdfUrl: null,
    publicationYear: 0,
  };

  const result = await resolveFullText({
    doi: meta.doi,
    pmid: meta.pmid,
    pmcid: meta.pmcid,
    oaPdfUrl: meta.oaPdfUrl,
    title: candidate.title,
    abstract: candidate.abstract,
  });

  writeCache(sid, candidate.id, meta.doi, result);
  return result;
}

async function stage3Ingest(candidates: Candidate[]): Promise<void> {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error('ERROR: DEEPSEEK_API_KEY not set.');
    console.error('Run: export DEEPSEEK_API_KEY=sk-... or set in .env');
    process.exit(1);
  }

  const limit = Math.min(SNOWBALL_LIMIT, candidates.length);
  const batch = candidates.slice(0, limit);
  console.log(`Stage 3: Ingest ${batch.length} top candidates (limit ${SNOWBALL_LIMIT}, concurrency ${CONCURRENCY})\n`);

  // Load checkpoint
  const checkpoint = loadCheckpoint();
  const alreadyDone = new Set(checkpoint.keys());
  const toProcess = batch.filter((c) => !alreadyDone.has(shortId(c.id)));
  console.log(`  ${batch.length - toProcess.length} already in checkpoint (skipping).\n`);

  if (toProcess.length === 0) {
    console.log('Nothing to process — all done.');
    const kept = [...checkpoint.values()].filter((e) => e.status === 'kept').map((e) => e.study!);
    writeFileSync(OUTPUT_PATH, JSON.stringify(kept, null, 2), 'utf-8');
    console.log(`Wrote ${kept.length} snowballed studies to ${OUTPUT_PATH}`);
    return;
  }

  // Resolve metadata
  console.log(`Resolving metadata for ${toProcess.length} candidates…`);
  const ids = toProcess.map((c) => c.id);
  const metaMap = await resolveMetadata(ids);
  console.log(`  Got metadata for ${metaMap.size} / ${toProcess.length}.\n`);

  // Process
  const startTime = Date.now();
  let done = 0;
  const ftSources = { europepmc: 0, core: 0, pubmed: 0, 'oa-pdf': 0, abstract: 0 };
  let keptCount = 0;
  let totalFindings = 0;
  let findingsWithCI = 0;
  let valueVerified = 0;
  let valuePurged = 0;

  await mapPool(toProcess, CONCURRENCY, async (candidate) => {
    const sid = shortId(candidate.id);

    try {
      // Check cache
      const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
      let result: FullTextResult;
      let sourceLabel: string;

      if (existsSync(cachePath)) {
        const cache = parseCache(cachePath);
        if (cache) {
          result = { source: cache.meta.source as FullTextResult['source'], text: cache.body, downloadedFrom: null };
          sourceLabel = cache.meta.source;
        } else {
          result = await fetchAndCache(candidate, metaMap, sid);
          sourceLabel = result.source;
        }
      } else {
        result = await fetchAndCache(candidate, metaMap, sid);
        sourceLabel = result.source;
      }

      // Stats
      if (sourceLabel === 'europepmc') ftSources.europepmc++;
      else if (sourceLabel === 'core') ftSources.core++;
      else if (sourceLabel === 'pubmed') ftSources.pubmed++;
      else if (sourceLabel === 'oa-pdf') ftSources['oa-pdf']++;
      else ftSources.abstract++;

      const body = sourceLabel !== 'abstract'
        ? truncateFulltext(result.text)
        : result.text || candidate.abstract;

      const findings = await withRetry(() => extractFindings(body));

      // Value verification for abstract-sourced studies
      if (sourceLabel === 'abstract' && findings.length > 0) {
        const cachedText = result.text || candidate.abstract;
        // Normalize Unicode minus → hyphen
        const normText = cachedText.replace(/\u2212/g, '-');

        for (const f of findings) {
          // Only verify quantitative findings
          if (f.effectType === 'none' || f.variance === null) continue;

          const valStr = String(f.effectValue);
          const vals = [valStr, f.effectValue.toFixed(2), f.effectValue.toFixed(1)];
          const found = vals.some((v) => normText.includes(v));
          valuePurged++;

          if (!found) {
            // Purge: null out variance and CI
            (f as unknown as Record<string, unknown>).variance = null;
            (f as unknown as Record<string, unknown>).ciLow = null;
            (f as unknown as Record<string, unknown>).ciHigh = null;
            continue;
          }
          valueVerified++;

          // Verify CI bounds
          if (f.ciLow !== null) {
            const ciVals = [String(f.ciLow), f.ciLow.toFixed(2), f.ciLow.toFixed(1)];
            if (!ciVals.some((v) => normText.includes(v))) {
              (f as unknown as Record<string, unknown>).ciLow = null;
            }
          }
          if (f.ciHigh !== null) {
            const ciVals = [String(f.ciHigh), f.ciHigh.toFixed(2), f.ciHigh.toFixed(1)];
            if (!ciVals.some((v) => normText.includes(v))) {
              (f as unknown as Record<string, unknown>).ciHigh = null;
            }
          }
        }
      }

      const primary = pickPrimary(findings);
      const hasUsable = findings.some((f) => f.variance !== null) || primary !== null;

      const entry: CheckpointEntry = { id: candidate.id, status: hasUsable ? 'kept' : 'dropped' };

      if (hasUsable) {
        for (const f of findings) {
          if (f.ciLow !== null && f.ciHigh !== null) findingsWithCI++;
        }
        totalFindings += findings.length;
        keptCount++;

        const meta = metaMap.get(sid);
        const pubYear = meta?.publicationYear ?? candidate.year;

        const study: Study = {
          id: candidate.id,
          title: candidate.title,
          citationScore: citationsToConfidence(candidate.citations),
          publicationYear: pubYear,
          evaluationConfidence: 5,
          meanAge: primary
            ? (primary.ageMin === 0 && primary.ageMax === 0)
              ? 0
              : (primary.ageMin + primary.ageMax) / 2
            : 0,
          dailyHours: 0,
          domain: primary ? primary.domain : 'Cognitive',
          effectType: primary ? primary.effectType : 'none',
          effectValue: primary ? primary.effectValue : 0,
          effectDirection: primary ? primary.effectDirection : 'none',
          variance: primary ? primary.variance : null,
          sampleSize: primary ? primary.sampleSize : 0,
          studyDesign: primary ? primary.studyDesign : 'other',
          significance: primary ? primary.significance : 'unclear',
          ciLow: primary ? primary.ciLow : null,
          ciHigh: primary ? primary.ciHigh : null,
          contentType: primary ? primary.contentType : 'unspecified',
          ageMin: primary ? primary.ageMin : 0,
          ageMax: primary ? primary.ageMax : 0,
          fullTextSource: sourceLabel as Study['fullTextSource'],
          findings: findings.length > 0 ? findings : undefined,
        };
        entry.study = study;
      }

      checkpoint.set(sid, entry);
      done++;

      if (done % 10 === 0 || done === toProcess.length) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
        const keptSoFar = [...checkpoint.values()].filter((e) => e.status === 'kept').length;
        console.log(
          `  …${done}/${toProcess.length} (${elapsed}s) | kept:${keptSoFar} ` +
            `ft: EPMC:${ftSources.europepmc} CORE:${ftSources.core} PUB:${ftSources.pubmed} ` +
            `PDF:${ftSources['oa-pdf']} ABS:${ftSources.abstract}`,
        );
      }

      saveCheckpoint([...checkpoint.values()]);
    } catch (err) {
      done++;
      console.warn(`  WARN ${sid}: ${(err as Error).message}`);
      checkpoint.set(shortId(candidate.id), { id: candidate.id, status: 'dropped' });
    }
  });

  // Write final
  const finalEntries = [...checkpoint.values()];
  const kept = finalEntries.filter((e) => e.status === 'kept').map((e) => e.study!);
  const dropped = finalEntries.length - kept.length;

  writeFileSync(OUTPUT_PATH, JSON.stringify(kept, null, 2), 'utf-8');
  saveCheckpoint(finalEntries);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\n=== Stage 3 Done in ${elapsed}s ===`);
  console.log(`  Candidates processed:   ${finalEntries.length}`);
  console.log(`  Full-text by source:    EPMC:${ftSources.europepmc} CORE:${ftSources.core} PUB:${ftSources.pubmed} PDF:${ftSources['oa-pdf']} ABS:${ftSources.abstract}`);
  console.log(`  Kept (usable findings): ${kept.length}`);
  console.log(`  Dropped (no usable):    ${dropped}`);
  console.log(`  Total findings:         ${totalFindings}`);
  console.log(`  Findings with CI:       ${findingsWithCI}`);
  console.log(`  Value verified:         ${valueVerified}`);
  console.log(`  Value purged:           ${valuePurged}`);
  console.log(`  Output:                 ${OUTPUT_PATH}`);
  console.log(`  Checkpoint:             ${CHECKPOINT_PATH}`);
}

// ── Main ──

async function main(): Promise<void> {
  // Load corpus
  console.log(`Loading corpus: ${CORPUS_PATH}`);
  const corpus: Study[] = JSON.parse(readFileSync(CORPUS_PATH, 'utf-8')) as Study[];
  const corpusIds = corpus.map((s) => s.id);
  console.log(`  ${corpusIds.length} studies in corpus.\n`);

  // Stage 1
  let raw: RawData;
  if (STAGE === 'discover' || STAGE === 'all') {
    raw = await stage1Discover(corpusIds);
    if (STAGE === 'discover') return;
  } else {
    console.log('Stage 1: skipped (SNOWBALL_STAGE set).\n');
    raw = JSON.parse(readFileSync(RAW_PATH, 'utf-8')) as RawData;
  }

  // Stage 2
  let candidates: CandidateData;
  if (STAGE === 'screen' || STAGE === 'all') {
    candidates = await stage2Screen(raw);
    if (STAGE === 'screen') return;
  } else {
    console.log('Stage 2: skipped (SNOWBALL_STAGE set).\n');
    candidates = JSON.parse(readFileSync(CANDIDATES_PATH, 'utf-8')) as CandidateData;
  }

  // Stage 3
  if (STAGE === 'ingest' || STAGE === 'all') {
    await stage3Ingest(candidates.candidates);
  } else {
    console.log('Stage 3: skipped (SNOWBALL_STAGE set).\n');
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
