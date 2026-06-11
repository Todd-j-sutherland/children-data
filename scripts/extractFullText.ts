/**
 * Phase 2: Full-text extractor — re-extract enriched study fields + findings[]
 * from the full-text cache (Phase 1) instead of abstracts.
 *
 * Usage:
 *   export DEEPSEEK_API_KEY=sk-...
 *   npx tsx scripts/extractFullText.ts                    # process all studies
 *   EXTRACT_LIMIT=50 npx tsx scripts/extractFullText.ts   # test on 50 studies
 *
 * Env:
 *   CONCURRENCY (default 5)
 *   EXTRACT_LIMIT (default all) — cap number of studies to process
 */

import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  mapPool,
  withRetry,
  shortId,
} from './lib/pipeline.ts';
import type { Study, Finding } from '../src/types/research.ts';
import {
  parseCache,
  truncateFulltext,
  extractFindings,
  pickPrimary,
} from './lib/extraction.ts';

// ── Config ──

const STUDIES_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const OUTPUT_PATH = resolve(
  import.meta.dirname,
  '../src/data/realStudies.enriched.json',
);
const CHECKPOINT_PATH = resolve(
  import.meta.dirname,
  '../data/extract-checkpoint.json',
);
const FULLTEXT_DIR = resolve(import.meta.dirname, '../data/fulltext');
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY) || 5);
const EXTRACT_LIMIT = Number(process.env.EXTRACT_LIMIT) || Infinity;

// ── Checkpoint ──

function loadCheckpoint(): Map<string, Study> {
  if (!existsSync(CHECKPOINT_PATH)) return new Map();
  try {
    const raw = readFileSync(CHECKPOINT_PATH, 'utf-8');
    const data = JSON.parse(raw) as Record<string, Study>;
    return new Map(Object.entries(data));
  } catch {
    return new Map();
  }
}

function saveCheckpoint(checkpoint: Map<string, Study>): void {
  const obj: Record<string, Study> = {};
  for (const [k, v] of checkpoint) obj[k] = v;
  writeFileSync(CHECKPOINT_PATH, JSON.stringify(obj, null, 2), 'utf-8');
}

// ── Main ──

async function main(): Promise<void> {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error('ERROR: DEEPSEEK_API_KEY not set.');
    console.error('Run: export DEEPSEEK_API_KEY=sk-...');
    process.exit(1);
  }

  // Load studies
  console.log(`Loading: ${STUDIES_PATH}`);
  const allStudies: Study[] = JSON.parse(
    readFileSync(STUDIES_PATH, 'utf-8'),
  ) as Study[];
  console.log(`Loaded ${allStudies.length} studies`);

  // Load checkpoint
  const checkpoint = loadCheckpoint();
  console.log(
    `Checkpoint: ${checkpoint.size} studies already processed (will skip)`,
  );

  // Determine which studies to process
  const toProcess = allStudies.filter((s) => {
    const sid = shortId(s.id);
    return !checkpoint.has(sid);
  });
  const limit = Math.min(EXTRACT_LIMIT, toProcess.length);
  const batch = toProcess.slice(0, limit);

  console.log(
    `To process: ${batch.length} (${allStudies.length - batch.length} already in checkpoint)`,
  );
  console.log(`Concurrency: ${CONCURRENCY}`);
  console.log();

  const startTime = Date.now();
  let done = 0;
  let fulltextCount = 0;
  let totalFindings = 0;
  let ciBefore = 0;
  let ciAfter = 0;

  // Count CI coverage before
  for (const s of allStudies) {
    if (s.ciLow !== null && s.ciLow !== undefined && s.ciHigh !== null && s.ciHigh !== undefined) {
      ciBefore++;
    }
  }

  await mapPool(batch, CONCURRENCY, async (study) => {
    const sid = shortId(study.id);

    try {
      // Load cache if present
      const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
      const cache = parseCache(cachePath);

      let body: string;
      let source: Study['fullTextSource'];

      if (cache && cache.meta.source !== 'abstract') {
        // Real full text — truncate to ~24k tokens
        body = truncateFulltext(cache.body);
        source = cache.meta.source as Study['fullTextSource'];
        fulltextCount++;
      } else if (cache) {
        // Abstract-only cache
        body = cache.body;
        source = 'abstract';
      } else {
        // No cache at all — fall back to title
        body = study.title;
        source = undefined;
      }

      // Call DeepSeek (with retry)
      let findings: Finding[];
      try {
        findings = await withRetry(() => extractFindings(body));
      } catch (err) {
        done++;
        if (done % 10 === 0 || done === batch.length) {
          const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
          console.log(
            `  …${done}/${batch.length} (${elapsed}s) — ERR on ${sid}: ${(err as Error).message}`,
          );
        }
        // On error, keep the study unchanged in checkpoint
        checkpoint.set(sid, { ...study });
        return;
      }

      totalFindings += findings.length;

      // Build enriched study
      const primary = pickPrimary(findings);

      const enriched: Study = {
        // Identity fields from original
        id: study.id,
        title: study.title,
        citationScore: study.citationScore,
        publicationYear: study.publicationYear,
        evaluationConfidence: study.evaluationConfidence,
        meanAge: study.meanAge,
        dailyHours: study.dailyHours,

        // If we have findings, use primary finding for top-line fields
        domain: primary
          ? primary.domain
          : study.domain,
        effectType: primary ? primary.effectType : study.effectType,
        effectValue: primary ? primary.effectValue : study.effectValue,
        effectDirection: primary
          ? primary.effectDirection
          : study.effectDirection,
        variance: primary ? primary.variance : study.variance,
        sampleSize: primary ? primary.sampleSize : study.sampleSize,
        studyDesign: primary ? primary.studyDesign : study.studyDesign,
        significance: primary ? primary.significance : study.significance,
        ciLow: primary ? primary.ciLow : study.ciLow,
        ciHigh: primary ? primary.ciHigh : study.ciHigh,
        contentType: primary ? primary.contentType : study.contentType,
        ageMin: primary ? primary.ageMin : study.ageMin,
        ageMax: primary ? primary.ageMax : study.ageMax,

        // Phase 2 additions
        fullTextSource: source,
        findings: findings.length > 0 ? findings : undefined,
      };

      checkpoint.set(sid, enriched);
      done++;

      if (done % 10 === 0 || done === batch.length) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
        console.log(
          `  …${done}/${batch.length} (${elapsed}s) | fulltext:${fulltextCount} findings:${totalFindings}`,
        );
      }
    } catch (err) {
      done++;
      console.warn(`  WARN ${sid}: ${(err as Error).message}`);
      // Keep original in checkpoint on unexpected error
      checkpoint.set(sid, { ...study });
    }
  });

  // Save final checkpoint
  saveCheckpoint(checkpoint);

  // Build full enriched array preserving all studies
  const enrichedStudies: Study[] = allStudies.map((s) => {
    const sid = shortId(s.id);
    const enriched = checkpoint.get(sid);
    return enriched ?? s;
  });

  // Count CI coverage after
  for (const s of enrichedStudies) {
    if (s.ciLow !== null && s.ciLow !== undefined && s.ciHigh !== null && s.ciHigh !== undefined) {
      ciAfter++;
    }
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(enrichedStudies, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  const ftStudies = enrichedStudies.filter(
    (s) => s.fullTextSource && s.fullTextSource !== 'abstract',
  );
  const totalAllFindings = enrichedStudies.reduce(
    (sum, s) => sum + (s.findings?.length ?? 0),
    0,
  );

  console.log(`\n=== Done in ${elapsed}s ===`);
  console.log(`  Total studies:       ${enrichedStudies.length}`);
  console.log(`  With full text:      ${ftStudies.length}`);
  console.log(`  Total findings:      ${totalAllFindings}`);
  console.log(
    `  Mean findings per full-text study: ${ftStudies.length > 0 ? (totalAllFindings / ftStudies.length).toFixed(1) : 'N/A'}`,
  );
  console.log(`  CI coverage before:  ${ciBefore} / ${enrichedStudies.length}`);
  console.log(`  CI coverage after:   ${ciAfter} / ${enrichedStudies.length}`);
  console.log(`\n  Output: ${OUTPUT_PATH}`);
  console.log(`  Checkpoint: ${CHECKPOINT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
