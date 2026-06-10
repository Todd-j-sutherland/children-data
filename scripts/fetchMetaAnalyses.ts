/**
 * Fetch dose-response meta-analyses from Semantic Scholar.
 * These aggregate per-dose-bin data from dozens of primary studies — far more
 * efficient than scraping individual papers.
 *
 * Usage:
 *   npx tsx scripts/fetchMetaAnalyses.ts
 */

import { writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump-dose-response.md');
const RAW_PATH = resolve(import.meta.dirname, '../study-dump-dose-response-raw.json');
const DELAY_MS = 1000; // Semantic Scholar rate limit: 1 req/s without key

interface SSPaper {
  paperId: string;
  title: string;
  year: number | null;
  citationCount: number;
  abstract: string | null;
  openAccessPdf: { url: string } | null;
  externalIds: { DOI?: string };
}

// Targeted queries for dose-response meta-analyses
const QUERIES = [
  'screen time dose response meta analysis children per hour',
  'screen time dose response systematic review adolescents',
  'screen time per hour meta analysis depression children',
  'screen time dose response obesity meta analysis',
  'screen time dose response sleep meta analysis children',
  'screen time dose response cognitive meta analysis',
  'sedentary behavior dose response children meta analysis',
  'screen time linear non linear dose response adolescent',
  'screen time per additional hour systematic review',
  'screen time duration dose response health outcomes children',
];

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

function existingIds(): Set<string> {
  const ids = new Set<string>();
  if (!existsSync(RAW_PATH)) return ids;
  for (const s of JSON.parse(readFileSync(RAW_PATH, 'utf-8'))) {
    if (s.id) ids.add(s.id);
  }
  return ids;
}

async function main() {
  const seen = existingIds();
  const startSize = seen.size;
  let added = 0;
  let dumpIdx = startSize;

  console.log(`Existing papers: ${startSize}`);
  console.log(`Queries: ${QUERIES.length}\n`);

  for (const query of QUERIES) {
    const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=20&fields=title,year,citationCount,abstract,openAccessPdf,externalIds`;

    console.log(`Query: ${query.slice(0, 60)}...`);
    try {
      const resp = await fetch(url);
      if (!resp.ok) { console.log(`  ⚠ HTTP ${resp.status}`); continue; }

      const data = await resp.json() as { data: SSPaper[] };
      let qAdded = 0;

      for (const paper of data.data ?? []) {
        const id = `https://api.semanticscholar.org/CorpusID:${paper.paperId}`;
        if (seen.has(id)) continue;

        seen.add(id);
        const abstract = paper.abstract || '';
        const oa = paper.openAccessPdf ? ` [OA: ${paper.openAccessPdf.url}]` : '';

        const rawEntry = {
          id,
          title: paper.title,
          citations: paper.citationCount ?? 0,
          year: paper.year,
          abstract,
          doi: paper.externalIds?.DOI || null,
          openAccessUrl: paper.openAccessPdf?.url || null,
        };

        // Append to raw JSON
        const existing = JSON.parse(readFileSync(RAW_PATH, 'utf-8'));
        existing.push(rawEntry);
        writeFileSync(RAW_PATH, JSON.stringify(existing, null, 2), 'utf-8');

        // Append to markdown dump
        dumpIdx++;
        const block = [
          `## ${dumpIdx}. ${paper.title}`,
          '',
          `- **ID:** ${id}`,
          `- **Citations:** ${paper.citationCount ?? 0}`,
          paper.year ? `- **Year:** ${paper.year}` : '',
          paper.externalIds?.DOI ? `- **DOI:** ${paper.externalIds.DOI}` : '',
          paper.openAccessPdf ? `- **OA PDF:** ${paper.openAccessPdf.url}` : '',
          '',
          '```',
          abstract,
          '```',
          '',
        ].filter(l => l !== '').join('\n');

        appendFileSync(DUMP_PATH, block + '\n', 'utf-8');
        added++;
        qAdded++;
      }

      console.log(`  → ${qAdded} new, total: ${added}`);
    } catch (err) {
      console.log(`  ⚠ Error: ${(err as Error).message}`);
    }

    await sleep(DELAY_MS);
  }

  const oaCount = JSON.parse(readFileSync(RAW_PATH, 'utf-8')).filter(
    (s: any) => s.openAccessUrl
  ).length;

  console.log(`\nDone. Added ${added} papers. Total: ${seen.size}`);
  console.log(`With open-access PDFs: ${oaCount}`);
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
