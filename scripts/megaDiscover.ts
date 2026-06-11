/**
 * Mega-Discovery — broad discovery + abstract-level screen to surface the full
 * screen-media × child/adolescent literature.
 *
 * Stage D1: Gather IDs from concept queries, search queries, previous snowball
 * raw IDs, and snowball round-2 references.
 *
 * Stage D2: Batch-fetch metadata for all discovered IDs, keep iff title OR
 * reconstructed abstract matches both regexes, sort by citations desc.
 *
 * Usage:
 *   MEGA_STAGE=discover npx tsx scripts/megaDiscover.ts  # D1 only
 *   MEGA_STAGE=screen npx tsx scripts/megaDiscover.ts    # D2 only (needs raw)
 *   npx tsx scripts/megaDiscover.ts                      # D1 + D2
 *
 * Env:
 *   MEGA_STAGE (discover | screen | unset=all)
 */

import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { sleep, shortId, reconstructAbstract, fetchOpenAlexJson } from './lib/pipeline.ts';

// ── Config ──

const CORPUS_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const PREV_RAW_PATH = resolve(import.meta.dirname, '../data/snowball-raw.json');
const PREV_CHECKPOINT_PATH = resolve(import.meta.dirname, '../data/snowball-checkpoint.json');
const RAW_OUT = resolve(import.meta.dirname, '../data/mega-raw.json');
const CANDIDATES_OUT = resolve(import.meta.dirname, '../data/mega-candidates.json');
const SCREEN_CHECKPOINT_PATH = resolve(import.meta.dirname, '../data/mega-screen-checkpoint.json');

const STAGE = process.env.MEGA_STAGE || 'all';

// ── Regexes ──

const MEDIA_RE = /screen|television|\btv\b|video ?gam|smartphone|mobile (phone|device)|tablet|internet|social media|digital media|electronic media|media use/i;
const CHILD_RE = /child|adolescen|toddler|infant|preschool|p(a)?ediatric|youth|teen|school-?age|kindergart|young people/i;

// ── Helpers ──

function existingIds(path: string): Set<string> {
  if (!existsSync(path)) return new Set();
  const data = JSON.parse(readFileSync(path, 'utf-8'));
  const ids = Array.isArray(data) ? data.map((e: { id: string }) => shortId(e.id)) : [];
  return new Set(ids);
}

async function cursorFetchAll(
  baseUrl: string,
  label: string,
  maxResults = Infinity,
): Promise<Set<string>> {
  const ids = new Set<string>();
  let cursor = '*';
  let pages = 0;
  let consecutiveErrors = 0;

  while (pages * 200 < maxResults) {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const url = `${baseUrl}${sep}cursor=${encodeURIComponent(cursor)}`;
    try {
      const data = await fetchOpenAlexJson<{
        results?: Array<{ id: string }>;
        meta?: { next_cursor?: string; count?: number };
      }>(url);
      consecutiveErrors = 0;
      for (const r of data.results ?? []) {
        ids.add(r.id);
      }
      const next = data.meta?.next_cursor;
      if (!next) break;
      cursor = next;
      pages++;
      if (pages % 20 === 0) {
        console.log(`  ${label}: page ${pages}, ${ids.size} ids so far`);
      }
      await sleep(120);
    } catch (err) {
      consecutiveErrors++;
      if (consecutiveErrors >= 5) {
        console.warn(`  ${label}: aborting after ${consecutiveErrors} consecutive errors`);
        break;
      }
      console.warn(`  ${label}: error at page ${pages + 1}: ${(err as Error).message}`);
    }
  }

  if (ids.size >= maxResults) {
    console.log(`  ${label}: capped at ${maxResults} ids`);
  }
  return ids;
}

// ── Stage D1: Discover ──

interface DiscoveryResult {
  generatedAt: string;
  bySource: {
    concept: number;
    search: number;
    prevRaw: number;
    snowball2: number;
  };
  ids: string[];
}

async function stageD1Discover(): Promise<DiscoveryResult> {
  if (existsSync(RAW_OUT)) {
    console.log('Stage D1: mega-raw.json exists — skipping.\n');
    return JSON.parse(readFileSync(RAW_OUT, 'utf-8')) as DiscoveryResult;
  }

  console.log('Stage D1: Broad discovery\n');

  // Dedupe set to exclude
  const excludeSet = new Set<string>();

  // Corpus ids
  const corpus: Array<{ id: string }> = JSON.parse(readFileSync(CORPUS_PATH, 'utf-8'));
  for (const s of corpus) excludeSet.add(shortId(s.id));

  // Previous checkpoint-processed ids
  const prevCheckpointIds = existingIds(PREV_CHECKPOINT_PATH);
  const prevCheckpointCount = prevCheckpointIds.size;
  for (const id of prevCheckpointIds) excludeSet.add(id);

  console.log(`Excluding ${corpus.length} corpus + ${prevCheckpointCount} prev-checkpoint ids.\n`);

  // Keep dedupe within this run
  const allIds = new Set<string>();
  const bySource = { concept: 0, search: 0, prevRaw: 0, snowball2: 0 };

  const addUnique = (ids: Set<string>, source: keyof typeof bySource) => {
    let added = 0;
    for (const id of ids) {
      const sid = shortId(id);
      if (excludeSet.has(sid)) continue;
      if (allIds.has(id)) continue;
      allIds.add(id);
      added++;
    }
    bySource[source] += added;
  };

  // ── D1a: Concept queries ──
  console.log('── D1a: Concept queries ──');

  const conceptQueries: Array<{ id: string; label: string; search?: string }> = [
    { id: 'C2781253360', label: 'screen time' },
    { id: 'C2778407487', label: 'internet addiction', search: 'children OR adolescents OR child OR adolescent' },
    { id: 'C2780226545', label: 'video game', search: 'children OR adolescents OR child OR adolescent' },
    { id: 'C518677369', label: 'social media', search: 'children OR adolescents OR child OR adolescent' },
    { id: 'C2781054738', label: 'sedentary behavior', search: 'children OR adolescents OR child OR adolescent' },
    { id: 'C2779338814', label: 'television', search: 'children OR adolescents OR child OR adolescent' },
  ];

  for (const cq of conceptQueries) {
    let url = `https://api.openalex.org/works?per-page=200&select=id&filter=concepts.id:${cq.id}`;
    if (cq.search) {
      url += `&search=${encodeURIComponent(cq.search)}`;
    }
    try {
      const ids = await cursorFetchAll(url, `concept:${cq.label}`, cq.search ? 20000 : Infinity);
      addUnique(ids, 'concept');
      console.log(`  concept:${cq.label} → ${ids.size} raw (${bySource.concept} unique added so far)`);
    } catch (err) {
      console.warn(`  concept:${cq.label} ERROR: ${(err as Error).message}`);
    }
  }

  // ── D1b: Search queries ──
  console.log('\n── D1b: Search queries ──');

  const searchQueries = [
    '"screen time" children',
    '"screen time" adolescents',
    '"media use" children outcomes',
    'smartphone use adolescents mental health',
    '"video games" children behavior',
    'television viewing children health',
    'social media adolescents depression anxiety',
    '"problematic internet use" children adolescents',
  ];

  for (const q of searchQueries) {
    const url = `https://api.openalex.org/works?per-page=200&select=id&filter=type:article|review,has_abstract:true&search=${encodeURIComponent(q)}`;
    const ids = await cursorFetchAll(url, `search:${q.slice(0, 40)}`, 20000);
    addUnique(ids, 'search');
    console.log(`  search:"${q.slice(0, 40)}" → ${ids.size} raw (${bySource.search} unique added so far)`);
  }

  // ── D1c: Previous snowball raw ids ──
  console.log('\n── D1c: Previous snowball raw ──');
  if (existsSync(PREV_RAW_PATH)) {
    const prevRaw = JSON.parse(readFileSync(PREV_RAW_PATH, 'utf-8')) as { ids: string[] };
    const prevIds = new Set(prevRaw.ids);
    addUnique(prevIds, 'prevRaw');
    console.log(`  prevRaw: ${prevIds.size} raw → ${bySource.prevRaw} unique added`);
  } else {
    console.log('  prevRaw: file not found, skipped');
  }

  // ── D1d: Snowball round 2 (references of corpus studies not in prev checkpoint) ──
  console.log('\n── D1d: Snowball round 2 (refs only) ──');

  const round2Ids = corpus
    .filter((s) => !prevCheckpointIds.has(shortId(s.id)))
    .map((s) => shortId(s.id));
  console.log(`  ${round2Ids.length} round-2 corpus studies to fetch refs from`);

  if (round2Ids.length > 0) {
    const refIds = new Set<string>();
    const CHUNK = 50;
    for (let i = 0; i < round2Ids.length; i += CHUNK) {
      const chunk = round2Ids.slice(i, i + CHUNK);
      const filter = chunk.join('|');
      const url = `https://api.openalex.org/works?filter=openalex_id:${filter}&select=id,referenced_works&per-page=${CHUNK}`;
      try {
        const data = await fetchOpenAlexJson<{
          results?: Array<{ id: string; referenced_works?: string[] }>;
        }>(url);
        for (const r of data.results ?? []) {
          for (const refUrl of r.referenced_works ?? []) {
            refIds.add(refUrl);
          }
        }
      } catch (err) {
        console.warn(`    Round2 error at offset ${i}: ${(err as Error).message}`);
      }
      if (i + CHUNK < round2Ids.length) await sleep(120);
      if ((i / CHUNK) % 10 === 0 || i + CHUNK >= round2Ids.length) {
        console.log(`    …${Math.min(i + CHUNK, round2Ids.length)}/${round2Ids.length} (${refIds.size} raw refs so far)`);
      }
    }
    addUnique(refIds, 'snowball2');
    console.log(`  snowball2: ${refIds.size} raw refs → ${bySource.snowball2} unique added`);
  }

  const result: DiscoveryResult = {
    generatedAt: new Date().toISOString(),
    bySource,
    ids: [...allIds],
  };

  writeFileSync(RAW_OUT, JSON.stringify(result, null, 2), 'utf-8');
  console.log(`\n── D1 Done ──`);
  console.log(`  Concept:    ${bySource.concept}`);
  console.log(`  Search:     ${bySource.search}`);
  console.log(`  prevRaw:    ${bySource.prevRaw}`);
  console.log(`  snowball2:  ${bySource.snowball2}`);
  console.log(`  Total unique new: ${allIds.size}`);
  console.log(`  Saved: ${RAW_OUT}\n`);

  return result;
}

// ── Stage D2: Abstract-level screen ──

interface Candidate {
  id: string;
  title: string;
  citations: number;
  year: number;
  abstract: string;
}

interface ScreenResult {
  generatedAt: string;
  screened: number;
  kept: number;
  candidates: Candidate[];
}

interface ScreenCheckpoint {
  lastOffset: number;
  kept: Candidate[];
}

function loadScreenCheckpoint(): ScreenCheckpoint | null {
  if (!existsSync(SCREEN_CHECKPOINT_PATH)) return null;
  try {
    return JSON.parse(readFileSync(SCREEN_CHECKPOINT_PATH, 'utf-8')) as ScreenCheckpoint;
  } catch {
    return null;
  }
}

function saveScreenCheckpoint(cp: ScreenCheckpoint): void {
  writeFileSync(SCREEN_CHECKPOINT_PATH, JSON.stringify(cp, null, 2), 'utf-8');
}

async function stageD2Screen(raw: DiscoveryResult): Promise<ScreenResult> {
  if (existsSync(CANDIDATES_OUT)) {
    console.log('Stage D2: mega-candidates.json exists — skipping.\n');
    return JSON.parse(readFileSync(CANDIDATES_OUT, 'utf-8')) as ScreenResult;
  }

  const ids = raw.ids;
  const total = ids.length;
  const CHUNK = 50;

  // Resume from checkpoint
  const cp = loadScreenCheckpoint();
  let startOffset = cp ? cp.lastOffset : 0;
  let kept: Candidate[] = cp ? cp.kept : [];

  if (cp) {
    console.log(`Resuming from checkpoint at offset ${startOffset} with ${kept.length} kept.\n`);
  }

  console.log(`Stage D2: Screen ${total} candidates (starting at ${startOffset})\n`);

  let batches = 0;
  const startTime = Date.now();

  for (let i = startOffset; i < total; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const shortIds = chunk.map(shortId);
    const filter = shortIds.join('|');
    const url = `https://api.openalex.org/works?filter=openalex_id:${filter}&select=id,title,cited_by_count,publication_year,abstract_inverted_index&per-page=${CHUNK}`;

    try {
      const data = await fetchOpenAlexJson<{
        results?: Array<{
          id: string;
          title?: string;
          cited_by_count?: number;
          publication_year?: number;
          abstract_inverted_index?: Record<string, number[]> | null;
        }>;
      }>(url);
      for (const r of data.results ?? []) {
        const title = r.title ?? '';
        const hasAbstract = r.abstract_inverted_index != null;
        if (!hasAbstract) continue;

        const abstract = reconstructAbstract(r.abstract_inverted_index ?? null);
        const titleMatch = MEDIA_RE.test(title) && CHILD_RE.test(title);
        const abstractMatch = MEDIA_RE.test(abstract) && CHILD_RE.test(abstract);

        if (titleMatch || abstractMatch) {
          if (!title) continue;
          kept.push({
            id: r.id,
            title: title || abstract.slice(0, 200),
            citations: r.cited_by_count ?? 0,
            year: r.publication_year ?? 0,
            abstract,
          });
        }
      }
    } catch (err) {
      console.warn(`  Screen error at offset ${i}: ${(err as Error).message}`);
    }

    batches++;
    await sleep(500);

    // Save checkpoint every 200 requests
    if (batches % 200 === 0) {
      saveScreenCheckpoint({ lastOffset: i + CHUNK, kept });
    }

    if (batches % 50 === 0 || i + CHUNK >= total) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
      console.log(`  …${Math.min(i + CHUNK, total)}/${total} (${elapsed}s), ${kept.length} kept`);
    }
  }

  // Sort by citations desc
  kept.sort((a, b) => b.citations - a.citations);

  // Remove duplicates by shortId (take highest-cited)
  const seen = new Set<string>();
  const deduped: Candidate[] = [];
  for (const c of kept) {
    const sid = shortId(c.id);
    if (!seen.has(sid)) {
      seen.add(sid);
      deduped.push(c);
    }
  }

  const result: ScreenResult = {
    generatedAt: new Date().toISOString(),
    screened: total,
    kept: deduped.length,
    candidates: deduped,
  };

  writeFileSync(CANDIDATES_OUT, JSON.stringify(result, null, 2), 'utf-8');
  // Clean up checkpoint
  try { writeFileSync(SCREEN_CHECKPOINT_PATH, ''); } catch { /* ok */ }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  console.log(`\n── D2 Done in ${elapsed}s ──`);
  console.log(`  Screened: ${total} | Kept: ${deduped.length} | Saved to ${CANDIDATES_OUT}\n`);

  return result;
}

// ── Main ──

async function main(): Promise<void> {
  // D1
  let raw: DiscoveryResult;
  if (STAGE === 'discover' || STAGE === 'all') {
    raw = await stageD1Discover();
    if (STAGE === 'discover') return;
  } else {
    console.log('Stage D1: skipped (MEGA_STAGE set).\n');
    raw = JSON.parse(readFileSync(RAW_OUT, 'utf-8')) as DiscoveryResult;
  }

  // D2
  if (STAGE === 'screen' || STAGE === 'all') {
    await stageD2Screen(raw);
    if (STAGE === 'screen') return;
  } else {
    console.log('Stage D2: skipped (MEGA_STAGE set).\n');
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
