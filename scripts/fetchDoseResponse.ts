/**
 * Fetch ~600 papers from OpenAlex that are likely to report per-hour /
 * dose-response effects of screen time on child outcomes.
 *
 * Strategy: multiple targeted queries that surface studies with per-unit
 * statistics (regression betas, "per hour", "dose-response" language) across
 * all four health domains.
 *
 * Phase 1 (this script): fetch abstracts → study-dump-dose-response.md
 * Phase 2 (existing): ingestLocalDump.ts with INGEST_LIMIT=all →
 *   src/data/doseResponseStudies.json
 *
 * Usage:
 *   npx tsx scripts/fetchDoseResponse.ts
 *
 * Env:
 *   RESULTS_PER_QUERY (default 75) — papers per OpenAlex query
 *   MAX_TOTAL (default 600)        — stop after this many unique papers
 */

import { writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ── Configuration ──

const RESULTS_PER_QUERY = Number(process.env.RESULTS_PER_QUERY) || 75;
const MAX_TOTAL = Number(process.env.MAX_TOTAL) || 600;
const DUMP_PATH = resolve(import.meta.dirname, '../study-dump-dose-response.md');
const RAW_PATH = resolve(import.meta.dirname, '../study-dump-dose-response-raw.json');

const DELAY_MS = 300; // polite delay between OpenAlex requests

// ── Types ──

interface OpenAlexWork {
  id: string;
  title: string;
  cited_by_count: number;
  abstract_inverted_index: Record<string, number[]> | null;
  publication_year: number | null;
}

interface OpenAlexResponse {
  meta: { count: number; page: number; per_page: number };
  results: OpenAlexWork[];
}

interface ParsedStudy {
  id: string;
  title: string;
  citations: number;
  abstract: string;
  year: number | null;
}

// ── Helpers ──

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null,
): string {
  if (!invertedIndex) return '';
  const entries: [number, string][] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) entries.push([pos, word]);
  }
  entries.sort((a, b) => a[0] - b[0]);
  return entries.map(([, w]) => w).join(' ');
}

/** Check if an abstract contains language hinting at a per-unit / dose-response effect. */
function hasDoseResponseLanguage(abstract: string): boolean {
  return /per (additional )?hour|each (additional )?hour|per unit|dose.response|β\s*[=]\s*[-]?\d|beta\s*[=]\s*[-]?\d|per 1.hour|hourly|for every hour|regression coefficient|linear regression.*hour/i.test(abstract);
}

// ── OpenAlex queries ──

/**
 * Each query targets a different angle for finding dose-response studies.
 * We use `default.search` for full-text, plus concept filters for
 * child/pediatric (C2777267654) and screen time/media (C138815147).
 *
 * OpenAlex concept IDs used:
 *   C138815147 = screen time
 *   C2777267654 = child
 */
interface QueryDef {
  label: string;
  url: string;
}

function buildQueries(): QueryDef[] {
  const baseFilter =
    'has_abstract:true,type:article|review,publication_year:2000-2025';

  return [
    // 1. Explicit per-hour language in text search
    {
      label: 'per-hour explicit',
      url: `https://api.openalex.org/works?filter=${baseFilter},concepts.id:C15744967|C2777267654,default.search:"per hour"+"screen time"&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 2. Dose-response explicit
    {
      label: 'dose-response',
      url: `https://api.openalex.org/works?filter=${baseFilter},concepts.id:C15744967,default.search:"dose response"+"screen time"+children&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 3. Cognitive + hours
    {
      label: 'cognitive + hours',
      url: `https://api.openalex.org/works?filter=${baseFilter},default.search:screen+time+cognitive+children+hours+per+day&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 4. Behavioral + hours
    {
      label: 'behavioral + hours',
      url: `https://api.openalex.org/works?filter=${baseFilter},default.search:screen+time+behavior+children+aggression+hours&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 5. Sleep + screen time + hours
    {
      label: 'sleep + hours',
      url: `https://api.openalex.org/works?filter=${baseFilter},default.search:screen+time+sleep+children+duration+hours&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 6. Physical/BMI + screen time + dose
    {
      label: 'physical + dose',
      url: `https://api.openalex.org/works?filter=${baseFilter},default.search:screen+time+obesity+BMI+children+hours+per+day&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 7. "each additional hour" — very specific per-unit language
    {
      label: 'each additional hour',
      url: `https://api.openalex.org/works?filter=${baseFilter},default.search:"each additional hour"+screen+time+children&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
    // 8. Regression / beta coefficient in screen time studies
    {
      label: 'regression + hours',
      url: `https://api.openalex.org/works?filter=${baseFilter},default.search:screen+time+children+regression+coefficient+hours&per_page=${RESULTS_PER_QUERY}&select=id,title,cited_by_count,abstract_inverted_index,publication_year`,
    },
  ];
}

// ── Main ──

async function fetchQuery(q: QueryDef): Promise<ParsedStudy[]> {
  console.log(`\n  Query: ${q.label}`);
  console.log(`  URL:   ${q.url.slice(0, 120)}...`);

  const resp = await fetch(q.url, {
    headers: { 'User-Agent': 'mailto:parenting-app-research@example.com' },
  });

  if (!resp.ok) {
    console.log(`  ⚠ HTTP ${resp.status} — skipping`);
    return [];
  }

  const data: OpenAlexResponse = await resp.json();
  const studies: ParsedStudy[] = [];

  for (const work of data.results) {
    const abstract = reconstructAbstract(work.abstract_inverted_index);
    studies.push({
      id: work.id,
      title: work.title,
      citations: work.cited_by_count ?? 0,
      abstract,
      year: work.publication_year ?? null,
    });
  }

  // Tag studies that have dose-response language
  const withDR = studies.filter((s) => hasDoseResponseLanguage(s.abstract));
  console.log(
    `  → ${studies.length} results, ${withDR.length} with dose-response language`,
  );

  return studies;
}

async function main(): Promise<void> {
  console.log('=== fetchDoseResponse.ts ===');
  console.log(
    `Target: ${MAX_TOTAL} unique papers across ${buildQueries().length} queries`,
  );
  console.log(`Results per query: ${RESULTS_PER_QUERY}\n`);

  // Clear the dump file
  writeFileSync(DUMP_PATH, '# Dose-Response Study Dump\n\n', 'utf-8');
  writeFileSync(RAW_PATH, '[]', 'utf-8');

  const seen = new Set<string>();
  const allStudies: ParsedStudy[] = [];
  let dumpIndex = 0;

  const queries = buildQueries();

  for (const q of queries) {
    if (seen.size >= MAX_TOTAL) {
      console.log(`\nReached ${MAX_TOTAL} unique papers — stopping.`);
      break;
    }

    const results = await fetchQuery(q);

    for (const study of results) {
      if (seen.has(study.id)) continue;
      if (seen.size >= MAX_TOTAL) break;

      seen.add(study.id);
      allStudies.push(study);
      dumpIndex++;

      // Append to markdown dump (format matching ingestLocalDump expectations)
      const block = [
        `## ${dumpIndex}. ${study.title}`,
        '',
        `- **ID:** ${study.id}`,
        `- **Citations:** ${study.citations}`,
        study.year ? `- **Year:** ${study.year}` : '',
        '',
        '```',
        study.abstract,
        '```',
        '',
      ]
        .filter((line) => line !== '')
        .join('\n');

      appendFileSync(DUMP_PATH, block + '\n', 'utf-8');
    }

    console.log(
      `  Total unique: ${seen.size}/${MAX_TOTAL} (${dumpIndex} written to dump)`,
    );

    if (seen.size < MAX_TOTAL) {
      await sleep(DELAY_MS);
    }
  }

  // Write raw JSON for inspection
  writeFileSync(RAW_PATH, JSON.stringify(allStudies, null, 2), 'utf-8');

  // ── Summary ──
  console.log('\n=== SUMMARY ===');
  console.log(`Unique papers fetched:  ${allStudies.length}`);
  console.log(`Dump file:              ${DUMP_PATH}`);
  console.log(`Raw JSON:               ${RAW_PATH}`);

  // Dose-response language stats
  const withDR = allStudies.filter((s) =>
    hasDoseResponseLanguage(s.abstract),
  );
  console.log(
    `\nPapers with dose-response language in abstract: ${withDR.length}/${allStudies.length}`,
  );

  if (withDR.length > 0) {
    console.log('\nSample abstracts with dose-response language:');
    const samples = withDR.slice(0, 5);
    for (const s of samples) {
      const match = s.abstract.match(
        /.{0,80}(per (additional )?hour|dose.response|each (additional )?hour|per unit|β\s*=).{0,80}/i,
      );
      const snippet = match
        ? match[0].slice(0, 160)
        : s.abstract.slice(0, 160);
      console.log(`\n  "${s.title.slice(0, 80)}"`);
      console.log(`  …${snippet}…`);
    }
  }

  // Year distribution
  const years: Record<number, number> = {};
  for (const s of allStudies) {
    if (s.year) years[s.year] = (years[s.year] || 0) + 1;
  }
  console.log('\nYear distribution:');
  for (const [year, count] of Object.entries(years).sort()) {
    console.log(`  ${year}: ${count}`);
  }

  console.log('\nNext step: set DEEPSEEK_API_KEY and run:');
  console.log(
    '  INGEST_LIMIT=all DUMP_PATH=study-dump-dose-response.md INGEST_OUTPUT=src/data/doseResponseStudies.json npx tsx scripts/ingestLocalDump.ts',
  );
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
