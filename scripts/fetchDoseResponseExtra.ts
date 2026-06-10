/**
 * Supplemental fetch: add more dose-response papers on top of the existing
 * study-dump-dose-response.md, skipping duplicates.
 *
 * Usage:
 *   npx tsx scripts/fetchDoseResponseExtra.ts
 *
 * Env:
 *   MAX_EXTRA (default 500) — stop after this many new unique papers
 */

import { writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const MAX_EXTRA = Number(process.env.MAX_EXTRA) || 500;
const DUMP_PATH = resolve(import.meta.dirname, '../study-dump-dose-response.md');
const RAW_PATH = resolve(import.meta.dirname, '../study-dump-dose-response-raw.json');
const RESULTS_PER_QUERY = 100;
const DELAY_MS = 400;

interface OpenAlexWork {
  id: string;
  title: string;
  cited_by_count: number;
  abstract_inverted_index: Record<string, number[]> | null;
  publication_year: number | null;
}

function reconstructAbstract(inv: Record<string, number[]> | null): string {
  if (!inv) return '';
  const entries: [number, string][] = [];
  for (const [w, ps] of Object.entries(inv)) for (const p of ps) entries.push([p, w]);
  entries.sort((a, b) => a[0] - b[0]);
  return entries.map(([, w]) => w).join(' ');
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// Read existing IDs to skip
function existingIds(): Set<string> {
  const ids = new Set<string>();
  if (!existsSync(DUMP_PATH)) return ids;
  const raw = readFileSync(DUMP_PATH, 'utf-8');
  for (const m of raw.matchAll(/- \*\*ID:\*\* (https:\/\/openalex\.org\/\S+)/g)) {
    ids.add(m[1]);
  }
  return ids;
}

const QUERIES = [
  {
    label: 'screen time daily hours outcome',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('screen time daily hours children outcome')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'television hours per day child',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('television hours per day child development')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'screen duration cognitive behavioral',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('screen time duration children cognitive behavioral')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'digital media adolescent mental',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('digital media hours adolescent mental health')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'screen exposure dose pediatric',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('screen exposure dose pediatric outcome')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'screen time level cognitive academic',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('screen time level cognitive academic children')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'screen time amount obesity physical',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('screen time amount obesity physical activity children')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'screen time quantity sleep child',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('screen time quantity sleep duration child')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
  {
    label: 'media use frequency child behavior',
    url: `https://api.openalex.org/works?filter=has_abstract:true,type:article|review,publication_year:2000-2025&search=${encodeURIComponent('media use frequency child behavior aggression')}&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
  },
];

async function main() {
  const seen = existingIds();
  const startSize = seen.size;
  console.log(`Existing unique IDs: ${startSize}`);
  console.log(`Target additional: ${MAX_EXTRA}\n`);

  let added = 0;
  let dumpIdx = startSize;
  const allNew: any[] = [];

  for (const q of QUERIES) {
    if (added >= MAX_EXTRA) break;

    console.log(`Query: ${q.label}`);
    const resp = await fetch(q.url, {
      headers: { 'User-Agent': 'mailto:parenting-app@example.com' },
    });

    if (!resp.ok) { console.log(`  ⚠ HTTP ${resp.status}`); continue; }

    const data = await resp.json() as { results: OpenAlexWork[] };
    let qAdded = 0;

    for (const work of data.results ?? []) {
      if (seen.has(work.id)) continue;
      if (added >= MAX_EXTRA) break;

      seen.add(work.id);
      const abstract = reconstructAbstract(work.abstract_inverted_index);
      allNew.push({
        id: work.id, title: work.title, citations: work.cited_by_count ?? 0,
        abstract, year: work.publication_year ?? null,
      });

      dumpIdx++;
      const block = [
        `## ${dumpIdx}. ${work.title}`,
        '',
        `- **ID:** ${work.id}`,
        `- **Citations:** ${work.cited_by_count ?? 0}`,
        work.publication_year ? `- **Year:** ${work.publication_year}` : '',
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

    console.log(`  → ${qAdded} new, total added: ${added}/${MAX_EXTRA}`);
    if (added < MAX_EXTRA) await sleep(DELAY_MS);
  }

  // Update raw JSON
  if (existsSync(RAW_PATH)) {
    const existing = JSON.parse(readFileSync(RAW_PATH, 'utf-8'));
    const merged = [...existing, ...allNew];
    writeFileSync(RAW_PATH, JSON.stringify(merged, null, 2), 'utf-8');
  }

  console.log(`\nDone. Added ${added} papers. Total in dump: ${seen.size}`);
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
