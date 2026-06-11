import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { mapPool, shortId } from './lib/pipeline.ts';
import { resolveMetadata } from './lib/openalexMeta.ts';
import { resolveFullText } from './lib/fulltext.ts';
import type { PaperMeta } from './lib/openalexMeta.ts';
import type { FullTextResult } from './lib/fulltext.ts';

// ── Config ──────────────────────────────────────────────────────────

const STUDIES_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const OUTPUT_DIR = resolve(import.meta.dirname, '../data/fulltext');
const MANIFEST_PATH = resolve(OUTPUT_DIR, 'manifest.json');

const FULLTEXT_LIMIT: number | 'all' = (() => {
  const raw = process.env.FULLTEXT_LIMIT;
  if (raw === 'all') return 'all';
  if (raw === undefined) return 50;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 50;
})();

const FULLTEXT_OFFSET = Math.max(0, Number(process.env.FULLTEXT_OFFSET) || 0);
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY) || 5);

// ── Study shape from realStudies.json ───────────────────────────────

interface RealStudy {
  id: string;
  title: string;
}

interface CacheEntry {
  id: string;
  doi: string | null;
  source: FullTextResult['source'];
  downloadedFrom: string | null;
}

// ── Main ────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('Phase 1 — Full-text acquisition\n');

  // Read studies
  const raw = readFileSync(STUDIES_PATH, 'utf-8');
  const allStudies = JSON.parse(raw) as RealStudy[];
  const sliced =
    FULLTEXT_LIMIT === 'all'
      ? allStudies.slice(FULLTEXT_OFFSET)
      : allStudies.slice(FULLTEXT_OFFSET, FULLTEXT_OFFSET + FULLTEXT_LIMIT);

  console.log(
    `Total studies: ${allStudies.length} | Processing: ${sliced.length} ` +
      `(offset ${FULLTEXT_OFFSET}, limit ${FULLTEXT_LIMIT}, concurrency ${CONCURRENCY})\n`,
  );

  // Ensure output dir
  mkdirSync(OUTPUT_DIR, { recursive: true });

  // Filter out already-cached studies (resumable)
  const toProcess: RealStudy[] = [];
  let skippedCached = 0;
  for (const s of sliced) {
    const cachePath = resolve(OUTPUT_DIR, `${shortId(s.id)}.md`);
    if (existsSync(cachePath)) {
      skippedCached++;
    } else {
      toProcess.push(s);
    }
  }
  if (skippedCached > 0) {
    console.log(`Skipped ${skippedCached} already-cached studies.\n`);
  }
  if (toProcess.length === 0) {
    console.log('Nothing to do — all studies already cached.');
    return;
  }

  // Resolve metadata from OpenAlex
  console.log(`Resolving metadata for ${toProcess.length} studies from OpenAlex…`);
  const ids = toProcess.map((s) => s.id);
  const metaMap = await resolveMetadata(ids);
  console.log(`  Got metadata for ${metaMap.size} / ${toProcess.length} studies.\n`);

  // Process each study through the full-text pipeline
  const startTime = Date.now();
  let done = 0;

  const stats = {
    europepmc: 0,
    core: 0,
    pubmed: 0,
    'oa-pdf': 0,
    abstract: 0,
  };

  const manifestEntries: Array<{ id: string; source: string; chars: number }> = [];

  await mapPool(toProcess, CONCURRENCY, async (study) => {
    const sid = shortId(study.id);
    const meta: PaperMeta = metaMap.get(sid) ?? {
      doi: null,
      pmid: null,
      pmcid: null,
      oaPdfUrl: null,
      publicationYear: 0,
    };

    const result: FullTextResult = await resolveFullText({
      doi: meta.doi,
      pmid: meta.pmid,
      pmcid: meta.pmcid,
      oaPdfUrl: meta.oaPdfUrl,
      title: study.title,
      abstract: '', // realStudies.json does not include abstracts
    });

    // Build frontmatter
    const entry: CacheEntry = {
      id: study.id,
      doi: meta.doi,
      source: result.source,
      downloadedFrom: result.downloadedFrom,
    };

    const frontmatter = [
      '---',
      `id: ${entry.id}`,
      `doi: ${entry.doi ?? 'null'}`,
      `source: ${entry.source}`,
      `downloadedFrom: ${entry.downloadedFrom ?? 'null'}`,
      '---',
    ].join('\n');

    const md = `${frontmatter}\n\n${result.text}`;
    const cachePath = resolve(OUTPUT_DIR, `${sid}.md`);
    writeFileSync(cachePath, md, 'utf-8');

    // Accumulate stats (no locking needed — one worker per study, no shared writes except done counter)
    done++;
    if (result.source === 'europepmc') stats.europepmc++;
    else if (result.source === 'core') stats.core++;
    else if (result.source === 'pubmed') stats.pubmed++;
    else if (result.source === 'oa-pdf') stats['oa-pdf']++;
    else stats.abstract++;

    manifestEntries.push({ id: study.id, source: result.source, chars: result.text.length });

    if (done % 10 === 0 || done === toProcess.length) {
      console.log(
        `  …${done}/${toProcess.length} | EPMC:${stats.europepmc} CORE:${stats.core} ` +
          `PUB:${stats.pubmed} PDF:${stats['oa-pdf']} ABS:${stats.abstract}`,
      );
    }
  });

  // Write manifest
  const manifest = {
    generatedAt: new Date().toISOString(),
    total: toProcess.length + skippedCached,
    bySource: stats,
    ids: manifestEntries,
  };
  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf-8');

  // Summary
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\n─ Done in ${elapsed}s ───────────────────────────────────────────────`);
  console.log(`  Europe PMC:  ${stats.europepmc}`);
  console.log(`  CORE:        ${stats.core}`);
  console.log(`  PubMed:      ${stats.pubmed}`);
  console.log(`  OA PDF:      ${stats['oa-pdf']}`);
  console.log(`  Abstract:    ${stats.abstract}`);
  console.log(`  Cached:      ${skippedCached} (skipped, already on disk)`);
  console.log(`  Total:       ${manifest.total}`);
  console.log(`  Manifest:    ${MANIFEST_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
