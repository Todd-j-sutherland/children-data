/**
 * Shared dump parser — moved from scripts/ingestLocalDump.ts.
 * Parses study-dump.md into {id, title, citations, abstract} objects.
 */

import { readFileSync } from 'node:fs';

export interface ParsedStudy {
  id: string;
  title: string;
  citations: number;
  abstract: string;
}

/**
 * Parse a study-dump.md file into an array of ParsedStudy objects.
 * Format expected: blocks starting with `## N. Title`, each containing
 * `- **ID:** https://openalex.org/W…`, `- **Citations:** N`, and an
 * abstract in a ``` code fence.
 */
export function parseStudyDump(filePath: string): ParsedStudy[] {
  const raw = readFileSync(filePath, 'utf-8');
  const blocks = raw.split(/\n## \d+\. /);
  blocks.shift();

  const studies: ParsedStudy[] = [];
  for (const block of blocks) {
    const title = block.split('\n')[0].trim();
    const idMatch = block.match(/- \*\*ID:\*\* (https:\/\/openalex\.org\/\S+)/);
    const id = idMatch ? idMatch[1] : '';
    const citeMatch = block.match(/- \*\*Citations:\*\* (\d+)/);
    const citations = citeMatch ? parseInt(citeMatch[1], 10) : 0;
    const codeMatch = block.match(/```\n([\s\S]*?)```/);
    const abstract = codeMatch ? codeMatch[1].trim() : '';
    if (title && id) studies.push({ id, title, citations, abstract });
  }
  return studies;
}
