/**
 * Readmit Discarded Studies — push the ~1,545 studies the original abstract-based
 * ingest dropped through the full-text pipeline and keep the ones that yield
 * usable findings.
 *
 * Usage:
 *   export DEEPSEEK_API_KEY=sk-...
 *   READMIT_LIMIT=150 npx tsx scripts/readmitDiscarded.ts   # sample run
 *   READMIT_LIMIT=all npx tsx scripts/readmitDiscarded.ts   # full run
 *
 * Env:
 *   CONCURRENCY (default 5)
 *   READMIT_LIMIT (default all)
 *   READMIT_OFFSET (default 0)
 */

import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  mapPool,
  withRetry,
  shortId,
  citationsToConfidence,
} from './lib/pipeline.ts';
import { parseStudyDump, type ParsedStudy } from './lib/dumpParser.ts';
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

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump.md');
const CORPUS_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/data/readmitted.json');
const CHECKPOINT_PATH = resolve(import.meta.dirname, '../data/readmit-checkpoint.json');
const FULLTEXT_DIR = resolve(import.meta.dirname, '../data/fulltext');

const READMIT_LIMIT: number | 'all' = (() => {
  const raw = process.env.READMIT_LIMIT;
  if (raw === 'all' || raw === undefined) return 'all';
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : Infinity;
})();
const READMIT_OFFSET = Math.max(0, Number(process.env.READMIT_OFFSET) || 0);
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.CONCURRENCY) || 5));

// ── Checkpoint ──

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

// ── Cache writer (same format as fetchFullText.ts) ──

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

// ── Main ──

interface StudyCandidate extends ParsedStudy {
  // (id, title, citations, abstract from ParsedStudy)
}

async function main(): Promise<void> {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error('ERROR: DEEPSEEK_API_KEY not set.');
    console.error('Run: export DEEPSEEK_API_KEY=sk-...');
    process.exit(1);
  }

  // 1. Parse dump & load existing corpus
  console.log('Parsing study dump…');
  const allParsed = parseStudyDump(DUMP_PATH);
  console.log(`  Parsed ${allParsed.length} studies from dump.`);

  console.log('Loading existing corpus…');
  const existingIds = new Set<string>();
  const existing: Study[] = JSON.parse(readFileSync(CORPUS_PATH, 'utf-8')) as Study[];
  for (const s of existing) existingIds.add(s.id);
  console.log(`  ${existingIds.size} studies already in corpus.`);

  // 2. Find discarded candidates
  const candidates = allParsed.filter((p) => !existingIds.has(p.id));
  console.log(`  ${candidates.length} discarded candidates.`);

  // Apply offset + limit
  let batch: StudyCandidate[];
  if (READMIT_LIMIT === 'all') {
    batch = candidates.slice(READMIT_OFFSET);
  } else {
    batch = candidates.slice(READMIT_OFFSET, READMIT_OFFSET + READMIT_LIMIT);
  }
  console.log(
    `Processing ${batch.length} candidates (offset ${READMIT_OFFSET}, ` +
      `limit ${READMIT_LIMIT}, concurrency ${CONCURRENCY})\n`,
  );

  // 3. Load checkpoint
  const checkpoint = loadCheckpoint();
  const alreadyProcessed = new Set(checkpoint.keys());
  const toProcess = batch.filter((c) => !alreadyProcessed.has(shortId(c.id)));
  console.log(
    `  ${batch.length - toProcess.length} already in checkpoint (skipping).\n`,
  );

  if (toProcess.length === 0) {
    console.log('Nothing to process.');
    // Write output from checkpoint
    const kept = [...checkpoint.values()].filter((e) => e.status === 'kept').map((e) => e.study!);
    writeFileSync(OUTPUT_PATH, JSON.stringify(kept, null, 2), 'utf-8');
    console.log(`Wrote ${kept.length} readmitted studies to ${OUTPUT_PATH}`);
    return;
  }

  // 4. Resolve metadata
  console.log(`Resolving metadata for ${toProcess.length} candidates…`);
  const ids = toProcess.map((c) => c.id);
  const metaMap = await resolveMetadata(ids);
  console.log(`  Got metadata for ${metaMap.size} / ${toProcess.length}.\n`);

  // 5. Process: fetch full text, extract findings, filter
  const startTime = Date.now();
  let done = 0;
  let ftSources = { europepmc: 0, core: 0, pubmed: 0, 'oa-pdf': 0, abstract: 0 };
  let keptCount = 0;
  let totalFindings = 0;
  let findingsWithCI = 0;

  await mapPool(toProcess, CONCURRENCY, async (candidate) => {
    const sid = shortId(candidate.id);

    try {
      // Check if already cached
      const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
      let result: FullTextResult;
      let sourceLabel: string;

      if (existsSync(cachePath)) {
        // Already cached — parse from cache
        const cache = parseCache(cachePath);
        if (cache) {
          result = { source: cache.meta.source as FullTextResult['source'], text: cache.body, downloadedFrom: null };
          sourceLabel = cache.meta.source;
        } else {
          // Corrupt cache — refetch
          result = await fetchAndCache(candidate, metaMap, sid);
          sourceLabel = result.source;
        }
      } else {
        // Not cached — fetch
        result = await fetchAndCache(candidate, metaMap, sid);
        sourceLabel = result.source;
      }

      // Track source stats
      if (sourceLabel === 'europepmc') ftSources.europepmc++;
      else if (sourceLabel === 'core') ftSources.core++;
      else if (sourceLabel === 'pubmed') ftSources.pubmed++;
      else if (sourceLabel === 'oa-pdf') ftSources['oa-pdf']++;
      else ftSources.abstract++;

      // Prepare body for extraction
      const body = sourceLabel !== 'abstract'
        ? truncateFulltext(result.text)
        : result.text || candidate.abstract;

      // Extract findings
      const findings = await withRetry(() => extractFindings(body));

      // Decide: keep if ≥1 finding with variance !== null OR a non-null primary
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
        const pubYear = meta?.publicationYear ?? 0;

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

      // Save checkpoint incrementally
      saveCheckpoint([...checkpoint.values()]);
    } catch (err) {
      done++;
      console.warn(`  WARN ${sid}: ${(err as Error).message}`);
      checkpoint.set(shortId(candidate.id), { id: candidate.id, status: 'dropped' });
    }
  });

  // 6. Write final output
  const finalEntries = [...checkpoint.values()];
  const kept = finalEntries.filter((e) => e.status === 'kept').map((e) => e.study!);
  const dropped = finalEntries.length - kept.length;

  writeFileSync(OUTPUT_PATH, JSON.stringify(kept, null, 2), 'utf-8');
  saveCheckpoint(finalEntries);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\n=== Done in ${elapsed}s ===`);
  console.log(`  Candidates processed:  ${finalEntries.length}`);
  console.log(`  Full-text by source:   EPMC:${ftSources.europepmc} CORE:${ftSources.core} PUB:${ftSources.pubmed} PDF:${ftSources['oa-pdf']} ABS:${ftSources.abstract}`);
  console.log(`  Kept (usable findings): ${kept.length}`);
  console.log(`  Dropped (no usable):    ${dropped}`);
  console.log(`  Total findings:         ${totalFindings}`);
  console.log(`  Findings with CI:       ${findingsWithCI}`);
  console.log(`  Output:                 ${OUTPUT_PATH}`);
  console.log(`  Checkpoint:             ${CHECKPOINT_PATH}`);
}

// ── Helper: fetch full text and write to cache ──

async function fetchAndCache(
  candidate: StudyCandidate,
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

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
