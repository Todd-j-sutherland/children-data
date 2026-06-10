/**
 * Fetch dose-response papers from Semantic Scholar — meta-analyses + top papers.
 *
 * Handles rate limiting with 1.5s delays and retry logic. Targets:
 *   - Dose-response meta-analyses (per-dose-bin tables)
 *   - Top papers by relevance across 12 queries
 *
 * Usage:
 *   npx tsx scripts/fetchSemanticScholar.ts
 *
 * Env:
 *   S2_API_KEY — optional, raises rate limit from 1/s to 100/s
 */

import { writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const DUMP_PATH = resolve(import.meta.dirname, '../study-dump-dose-response.md');
const RAW_PATH = resolve(import.meta.dirname, '../study-dump-dose-response-raw.json');
const PAPERS_PER_QUERY = 15;
const DELAY_MS = 1500; // 1.5s between requests (Semantic Scholar free tier: ~1/s)

interface SSPaper {
  paperId: string;
  title: string;
  year: number | null;
  citationCount: number;
  abstract: string | null;
  openAccessPdf: { url: string } | null;
  externalIds: { DOI?: string };
}

// 12 queries covering all domains + dose-response patterns
const QUERIES = [
  'screen time dose response meta analysis children per hour',
  'screen time dose response systematic review adolescents behavior',
  'screen time per additional hour depression anxiety meta analysis',
  'screen time dose response obesity BMI children adolescents',
  'screen time dose response sleep duration quality children',
  'screen time dose response cognitive academic performance children',
  'screen time per hour odds ratio behavioral problems children',
  'sedentary screen time dose response cardiometabolic children',
  'screen time dose response myopia vision children',
  'screen time dose response physical activity motor children',
  'screen time linear non-linear dose response meta analysis',
  'screen time duration threshold health outcomes children systematic review',
];

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

function existingIds(): Set<string> {
  const ids = new Set<string>();
  if (!existsSync(RAW_PATH)) return ids;
  try {
    for (const s of JSON.parse(readFileSync(RAW_PATH, 'utf-8'))) {
      if (s.id) ids.add(s.id);
    }
  } catch {}
  return ids;
}

async function fetchWithRetry(url: string, retries = 3): Promise<any> {
  for (let i = 0; i < retries; i++) {
    const resp = await fetch(url);
    if (resp.status === 429) {
      const wait = (i + 1) * 3000;
      console.log(`  Rate limited, waiting ${wait / 1000}s...`);
      await sleep(wait);
      continue;
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }
  throw new Error('Rate limited after retries');
}

async function main() {
  const apiKey = process.env.S2_API_KEY;
  const headers: Record<string, string> = {};
  if (apiKey) headers['x-api-key'] = apiKey;

  const seen = existingIds();
  const startSize = seen.size;
  let added = 0;
  let oaAdded = 0;
  let dumpIdx = startSize;

  console.log(`Existing papers: ${startSize}`);
  console.log(`Queries: ${QUERIES.length} × ${PAPERS_PER_QUERY} papers each`);
  console.log(`API key: ${apiKey ? 'yes (' + apiKey.slice(0,4) + '...)' : 'no (free tier, 1/s)'}`);
  console.log('');

  for (const query of QUERIES) {
    const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${PAPERS_PER_QUERY}&fields=title,year,citationCount,abstract,openAccessPdf,externalIds`;

    console.log(`${query.slice(0, 60)}...`);
    try {
      const data = await fetchWithRetry(url) as { data: SSPaper[]; total: number };
      let qAdded = 0;

      for (const paper of data.data ?? []) {
        const id = `ss:${paper.paperId}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const abstract = paper.abstract || '';
        const isOA = !!paper.openAccessPdf;

        const entry = {
          id,
          title: paper.title,
          citations: paper.citationCount ?? 0,
          year: paper.year,
          abstract,
          doi: paper.externalIds?.DOI || null,
          openAccessUrl: paper.openAccessPdf?.url || null,
        };

        // Update raw JSON
        const existing = JSON.parse(readFileSync(RAW_PATH, 'utf-8'));
        existing.push(entry);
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
        if (isOA) oaAdded++;
        qAdded++;
      }

      console.log(`  → ${qAdded} new (${oaAdded} OA so far, ${added} total)`);
    } catch (err) {
      console.log(`  ⚠ ${(err as Error).message}`);
    }

    await sleep(DELAY_MS);
  }

  console.log(`\nDone. Added ${added} papers (${oaAdded} open-access). Total: ${seen.size}`);
  console.log(`Dump: ${DUMP_PATH}`);
  console.log(`\nNext: set DEEPSEEK_API_KEY and run extractDoseResponse.ts`);
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
