import OpenAI from 'openai';

/** Shared helpers for the OpenAlex -> DeepSeek ingestion scripts. */

/** Resolve a promise after `ms` milliseconds (used for rate-limiting). */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Bucket a raw citation count into a 1-10 weight. This reflects how
 * well-cited a study is, NOT confidence in its finding.
 */
export function citationsToConfidence(citations: number): number {
  if (citations > 200) return 10;
  if (citations > 100) return 8;
  if (citations > 50) return 6;
  if (citations > 10) return 4;
  return 3;
}

/** Cheap pre-filter: does the abstract contain any extractable quantitative signal? */
export function hasQuantitativeData(abstract: string): boolean {
  return /(\d+\s*%)|(n\s*=\s*\d+)|(p\s*[<>]\s*\d)|(\bCI\b)|(\bSD\b)/i.test(abstract);
}

/** Rebuild plain-text from OpenAlex's inverted-index abstract representation. */
export function reconstructAbstract(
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

/** Construct a DeepSeek client from env, or null if no key is configured. */
export function createDeepseekClient(): OpenAI | null {
  return process.env.DEEPSEEK_API_KEY
    ? new OpenAI({
        baseURL: 'https://api.deepseek.com',
        apiKey: process.env.DEEPSEEK_API_KEY,
      })
    : null;
}

/** Retry an async op with exponential backoff (for transient 429/5xx/network errors). */
export async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < tries - 1) await sleep(500 * 2 ** attempt);
    }
  }
  throw lastErr;
}

/** Run `fn` over `items` with at most `limit` in flight; preserves input order. */
export async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

/** Short OpenAlex id (W…) from a full URL id. */
export function shortId(id: string): string {
  return id.split('/').pop() ?? id;
}
