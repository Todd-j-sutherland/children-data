/**
 * Extract dose-bin reference categories — re-extract, for each full-text study
 * with usable dose-bins, the REFERENCE category each bin was measured against.
 *
 * Usage:
 *   DOSEREF_LIMIT=40 CONCURRENCY=8 npx tsx scripts/extractDoseBinRefs.ts
 *   DOSEREF_LIMIT=all CONCURRENCY=8 npx tsx scripts/extractDoseBinRefs.ts
 *
 * Output: data/doseBinRefs.json + data/doseref-checkpoint.json (sidecar only)
 */

import 'dotenv/config';

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  mapPool, withRetry, sleep, shortId,
  createDeepseekClient,
} from './lib/pipeline.ts';
import {
  parseCache, truncateFulltext,
  validateEffectType, validateEffectDir, numOrNull,
} from './lib/extraction.ts';
import type { Study, DoseBin } from '../src/types/research.ts';

// ── Config ──

const CORPUS_PATH = resolve(import.meta.dirname, '../src/data/realStudies.json');
const FULLTEXT_DIR = resolve(import.meta.dirname, '../data/fulltext');
const OUTPUT_PATH = resolve(import.meta.dirname, '../data/doseBinRefs.json');
const CHECKPOINT_PATH = resolve(import.meta.dirname, '../data/doseref-checkpoint.json');

const DOSEREF_LIMIT: number | 'all' = (() => {
  const raw = process.env.DOSEREF_LIMIT;
  if (raw === 'all' || raw === undefined) return 'all';
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : Infinity;
})();
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.CONCURRENCY) || 5));

// ── DeepSeek client ──

const deepseek = createDeepseekClient();

// ── Focused prompt ──

const DOSE_REF_PROMPT = `You are a clinical data extractor. Read the provided academic paper full text. This paper reports an outcome across discrete screen-time categories (e.g. <1h, 1-2h, 2-4h, 4h+).

Return ONLY a JSON object with this exact schema:
{
  "bins": [
    {
      "lowH": <number, hours/day lower bound>,
      "highH": <number, hours/day upper bound, 99 for open top like "4h+">,
      "refLowH": <number | null, lower bound of the reference/baseline category>,
      "refHighH": <number | null, upper bound of the reference/baseline category>,
      "effectType": "percent" | "oddsRatio" | "cohensD" | "correlation" | "none",
      "effectValue": <number, always >= 0>,
      "effectDirection": "worse" | "better" | "none",
      "ciLow": <number | null>,
      "ciHigh": <number | null>,
      "sampleSize": <number, 0 if not reported>,
      "outcome": "<short phrase, 1-5 words>"
    }
  ]
}

CRITICAL RULES:
- Return one bin per NON-REFERENCE screen-time category actually tabulated in the paper. Do NOT invent categories.
- "refLowH" / "refHighH" = the hour bounds of the REFERENCE/COMPARISON group the effect is measured against. This is the baseline — usually the lowest screen-time category (e.g. "<1h" → refLowH 0, refHighH 1; "<2h" → 0, 2). Use null ONLY if the reference is not clearly stated or if there is no comparison group.
- Extract only numbers explicitly present in the text. DO NOT FABRICATE.
- If the paper gives no category comparison table, return {"bins": []}.`;

interface LLMBinRow {
  lowH: number;
  highH: number;
  refLowH: number | null;
  refHighH: number | null;
  effectType: string;
  effectValue: number;
  effectDirection: string;
  ciLow: number | null;
  ciHigh: number | null;
  sampleSize: number;
  outcome: string;
}

interface LLMBinResponse {
  bins: LLMBinRow[];
}

function isUsableBin(bin: DoseBin, study: Study): boolean {
  if (!study.fullTextSource || study.fullTextSource === 'abstract') return false;
  if (bin.lowH === bin.highH) return false;
  if (bin.lowH <= 0 && bin.highH >= 90) return false;
  return true;
}

// ── Value verification ──

function verifyBin(bin: LLMBinRow, cachedText: string): boolean {
  const normText = cachedText.replace(/\u2212/g, '-');
  const valStr = String(bin.effectValue);
  const vals = [valStr, bin.effectValue.toFixed(2), bin.effectValue.toFixed(1)];
  return vals.some((v) => normText.includes(v));
}

// ── Checkpoint ──

interface CheckpointData {
  [studyId: string]: DoseBin[];
}

function loadCheckpoint(): CheckpointData {
  if (!existsSync(CHECKPOINT_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CHECKPOINT_PATH, 'utf-8')) as CheckpointData;
  } catch {
    return {};
  }
}

function saveCheckpoint(data: CheckpointData): void {
  writeFileSync(CHECKPOINT_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

// ── Main ──

async function main(): Promise<void> {
  if (!deepseek) {
    console.error('ERROR: DEEPSEEK_API_KEY not set.');
    process.exit(1);
  }

  // Load corpus, find full-text studies with usable dose-bins
  console.log(`Loading: ${CORPUS_PATH}`);
  const allStudies: Study[] = JSON.parse(readFileSync(CORPUS_PATH, 'utf-8')) as Study[];

  // Find targets: full-text studies with ≥1 usable dose-bin
  const targets = allStudies.filter((s) => {
    if (!s.fullTextSource || s.fullTextSource === 'abstract') return false;
    if (!s.findings) return false;
    return s.findings.some((f) =>
      f.doseBins?.some((b) => isUsableBin(b, s)),
    );
  });

  console.log(`  ${targets.length} full-text studies with usable dose-bins.`);

  // Apply limit
  const batch = DOSEREF_LIMIT === 'all'
    ? targets
    : targets.slice(0, DOSEREF_LIMIT);
  console.log(`Processing ${batch.length} (limit ${DOSEREF_LIMIT}, concurrency ${CONCURRENCY})\n`);

  // Load checkpoint
  const checkpoint = loadCheckpoint();
  const toProcess = batch.filter((s) => !checkpoint[s.id]);
  console.log(`  ${batch.length - toProcess.length} already in checkpoint.`);

  if (toProcess.length === 0) {
    console.log('Nothing to process.');
    writeFileSync(OUTPUT_PATH, JSON.stringify(checkpoint, null, 2), 'utf-8');
    console.log(`Wrote ${Object.keys(checkpoint).length} entries to ${OUTPUT_PATH}`);
    return;
  }

  // Process
  const startTime = Date.now();
  let done = 0;
  let totalBins = 0;
  let verifiedBins = 0;
  let purgedBins = 0;
  let binsWithRef = 0;

  await mapPool(toProcess, CONCURRENCY, async (study) => {
    const sid = shortId(study.id);

    try {
      const cachePath = resolve(FULLTEXT_DIR, `${sid}.md`);
      const cache = parseCache(cachePath);
      if (!cache) {
        console.warn(`  WARN ${sid}: no cache file`);
        checkpoint[study.id] = [];
        done++;
        return;
      }

      const body = truncateFulltext(cache.body);

      // Call DeepSeek
      const completion = await withRetry(() =>
        deepseek.chat.completions.create({
          model: 'deepseek-chat',
          messages: [
            { role: 'system', content: DOSE_REF_PROMPT },
            { role: 'user', content: body },
          ],
          response_format: { type: 'json_object' },
          temperature: 0,
        }),
      );

      const raw = completion.choices[0]?.message?.content ?? '{}';
      let parsed: LLMBinResponse;
      try {
        parsed = JSON.parse(raw) as LLMBinResponse;
      } catch {
        console.warn(`  WARN ${sid}: JSON parse failed`);
        checkpoint[study.id] = [];
        done++;
        return;
      }

      if (!Array.isArray(parsed.bins) || parsed.bins.length === 0) {
        checkpoint[study.id] = [];
        done++;
        return;
      }

      // Validate, value-verify, build DoseBin objects
      const kept: DoseBin[] = [];
      const cachedText = cache.body;

      for (const b of parsed.bins) {
        if (typeof b.lowH !== 'number' || typeof b.highH !== 'number') continue;
        if (!verifyBin(b, cachedText)) {
          purgedBins++;
          continue;
        }
        verifiedBins++;

        const bin: DoseBin = {
          lowH: Number.isFinite(b.lowH) ? Math.max(0, b.lowH) : 0,
          highH: Number.isFinite(b.highH) ? Math.max(0, b.highH) : 0,
          effectType: validateEffectType(b.effectType),
          effectValue: typeof b.effectValue === 'number' ? Math.max(0, b.effectValue) : 0,
          effectDirection: validateEffectDir(b.effectDirection),
          ciLow: numOrNull(b.ciLow),
          ciHigh: numOrNull(b.ciHigh),
          sampleSize: typeof b.sampleSize === 'number' ? Math.max(0, Math.round(b.sampleSize)) : 0,
        };

        if (typeof b.refLowH === 'number' && typeof b.refHighH === 'number') {
          bin.refLowH = b.refLowH;
          bin.refHighH = b.refHighH;
          binsWithRef++;
        }

        kept.push(bin);
      }

      totalBins += kept.length;
      checkpoint[study.id] = kept;
      done++;

      if (done % 10 === 0 || done === toProcess.length) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
        console.log(
          `  …${done}/${toProcess.length} (${elapsed}s) | ` +
          `bins:${totalBins} verified:${verifiedBins} purged:${purgedBins} withRef:${binsWithRef}`,
        );
      }

      // Periodic checkpoint save
      if (done % 20 === 0) saveCheckpoint(checkpoint);
    } catch (err) {
      done++;
      console.warn(`  ERR ${sid}: ${(err as Error).message}`);
      checkpoint[study.id] = [];
    }
  });

  // Save final
  saveCheckpoint(checkpoint);
  writeFileSync(OUTPUT_PATH, JSON.stringify(checkpoint, null, 2), 'utf-8');

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  const totalStudies = Object.keys(checkpoint).length;
  const refPct = totalBins > 0 ? ((binsWithRef / totalBins) * 100).toFixed(0) : '0';
  console.log(`\n=== Done in ${elapsed}s ===`);
  console.log(`  Studies processed:     ${totalStudies}`);
  console.log(`  Bins extracted:        ${totalBins}`);
  console.log(`  Value-verified:        ${verifiedBins}`);
  console.log(`  Value-purged:          ${purgedBins}`);
  console.log(`  Bins with reference:   ${binsWithRef} (${refPct}%)`);
  console.log(`  Output:                ${OUTPUT_PATH}`);
  console.log(`  Checkpoint:            ${CHECKPOINT_PATH}`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
