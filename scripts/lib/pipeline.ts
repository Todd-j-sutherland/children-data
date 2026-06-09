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
