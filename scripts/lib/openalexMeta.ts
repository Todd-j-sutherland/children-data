import { withRetry, sleep, shortId } from './pipeline.ts';

export interface PaperMeta {
  doi: string | null;
  pmid: string | null;
  pmcid: string | null;
  oaPdfUrl: string | null;
  publicationYear: number;
}

interface OpenAlexResult {
  id: string;
  doi?: string;
  publication_year?: number;
  ids?: {
    pmid?: string;
    pmcid?: string;
  };
  best_oa_location?: {
    pdf_url?: string | null;
  } | null;
  open_access?: {
    oa_url?: string | null;
  } | null;
}

/**
 * Resolve DOIs, PMIDs, PMCIDs, and best OA PDF URLs for a list of OpenAlex ids
 * via the public OpenAlex batch endpoint (50 ids per request, no API key needed).
 * Returns a Map keyed by short id (e.g. "W2139058188").
 */
export async function resolveMetadata(
  openAlexIds: string[],
): Promise<Map<string, PaperMeta>> {
  const meta = new Map<string, PaperMeta>();
  const CHUNK = 50;

  for (let i = 0; i < openAlexIds.length; i += CHUNK) {
    const chunk = openAlexIds.slice(i, i + CHUNK);
    const shortIds = chunk.map((id) => shortId(id));
    const filter = shortIds.join('|');
    const url =
      `https://api.openalex.org/works?filter=openalex_id:${filter}&select=id,doi,publication_year,ids,best_oa_location,open_access&per-page=${CHUNK}`;

    try {
      const res = await withRetry(() => fetch(url));
      if (!res.ok) {
        console.warn(
          `  OpenAlex batch failed HTTP ${res.status} at offset ${i}`,
        );
        continue;
      }

      const data = (await res.json()) as { results?: OpenAlexResult[] };
      for (const r of data.results ?? []) {
        const key = shortId(r.id);
        let doi: string | null = null;
        if (r.doi) {
          doi = r.doi.replace(/^https:\/\/doi\.org\//, '');
        }

        meta.set(key, {
          doi,
          pmid: r.ids?.pmid ?? null,
          pmcid: r.ids?.pmcid ?? null,
          oaPdfUrl: r.best_oa_location?.pdf_url ?? null,
          publicationYear: typeof r.publication_year === 'number' ? r.publication_year : 0,
        });
      }
    } catch (err) {
      console.warn(
        `  OpenAlex batch error at offset ${i}: ${(err as Error).message}`,
      );
    }

    if (i + CHUNK < openAlexIds.length) {
      await sleep(150);
    }
  }

  return meta;
}
