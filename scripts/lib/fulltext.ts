import { withRetry } from './pipeline.ts';

export interface FullTextMeta {
  doi: string | null;
  pmid: string | null;
  pmcid: string | null;
  oaPdfUrl: string | null;
  title: string;
  abstract: string;
}

export interface FullTextResult {
  source: 'europepmc' | 'core' | 'pubmed' | 'oa-pdf' | 'abstract';
  text: string;
  downloadedFrom: string | null;
}

const MIN_CHARS = 500;

/**
 * Strip XML tags from full-text XML, preserving section titles.
 * Turns `<title>Results</title>` into `\n\n## Results\n` and discards all
 * other tags while keeping their text content.
 */
function stripXmlPreserveSections(xml: string): string {
  // Replace section titles: <title>Foo</title> → \n\n## Foo\n
  let out = xml.replace(
    /<title[^>]*>([\s\S]*?)<\/title>/gi,
    (_m, inner: string) => `\n\n## ${inner.trim()}\n`,
  );
  // Remove all remaining XML tags
  out = out.replace(/<[^>]+>/g, ' ');
  // Collapse whitespace
  out = out.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  return out.trim();
}

async function tryEuropePmc(
  meta: FullTextMeta,
): Promise<FullTextResult | null> {
  let pmcid: string | null = meta.pmcid;

  // If we have a DOI but no PMCID, search Europe PMC to find the PMCID.
  if (!pmcid && meta.doi) {
    try {
      const searchUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:%22${encodeURIComponent(meta.doi)}%22&format=json&pageSize=1`;
      const res = await withRetry(() => fetch(searchUrl));
      if (res.ok) {
        const data = (await res.json()) as {
          resultList?: { result?: Array<{ source?: string; pmcid?: string; inPMC?: boolean; isOpenAccess?: boolean }> };
        };
        const r = data.resultList?.result?.[0];
        if (r?.pmcid && (r.inPMC || r.isOpenAccess || r.source === 'PMC')) {
          pmcid = r.pmcid;
        }
      }
    } catch {
      // fall through
    }
  }

  if (!pmcid) return null;

  const xmlUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`;
  try {
    const res = await withRetry(() => fetch(xmlUrl));
    if (!res.ok) return null;
    const xml = await res.text();
    if (!xml || xml.length < 200) return null;
    const text = stripXmlPreserveSections(xml);
    if (text.length < MIN_CHARS) return null;
    return { source: 'europepmc', text, downloadedFrom: xmlUrl };
  } catch {
    return null;
  }
}

async function tryCore(meta: FullTextMeta): Promise<FullTextResult | null> {
  const apiKey = process.env.CORE_API_KEY;
  if (!apiKey || !meta.doi) return null;

  const url = `https://api.core.ac.uk/v3/search/works?q=doi:"${encodeURIComponent(meta.doi)}"`;
  try {
    const res = await withRetry(() =>
      fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } }),
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      results?: Array<{ fullText?: string; downloadUrl?: string }>;
    };
    const r = data.results?.[0];
    if (r?.fullText && r.fullText.length >= MIN_CHARS) {
      return {
        source: 'core',
        text: r.fullText,
        downloadedFrom: r.downloadUrl ?? url,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function tryPubmed(
  meta: FullTextMeta,
): Promise<FullTextResult | null> {
  const pmcidNum = meta.pmcid?.replace(/^PMC/i, '');
  if (!pmcidNum) return null;

  const url = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=${pmcidNum}&rettype=full&retmode=xml`;
  try {
    const res = await withRetry(() => fetch(url));
    if (!res.ok) return null;
    const xml = await res.text();
    if (!xml || xml.length < 200) return null;
    const text = stripXmlPreserveSections(xml);
    if (text.length < MIN_CHARS) return null;
    return { source: 'pubmed', text, downloadedFrom: url };
  } catch {
    return null;
  }
}

async function tryOaPdf(meta: FullTextMeta): Promise<FullTextResult | null> {
  if (!meta.oaPdfUrl) return null;

  try {
    const res = await withRetry(() =>
      fetch(meta.oaPdfUrl!, {
        headers: { 'User-Agent': 'parenting-app-research-bot/1.0' },
      }),
    );
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(arrayBuf) });
    const result = await parser.getText();
    const text = result.text?.trim();
    if (text && text.length >= MIN_CHARS) {
      return { source: 'oa-pdf', text, downloadedFrom: meta.oaPdfUrl! };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve full text for a study by trying sources in order:
 * Europe PMC XML → CORE → PubMed → OA PDF → abstract fallback.
 *
 * Returns the first result with > 500 chars, or falls back to the abstract.
 * Never throws.
 */
export async function resolveFullText(
  meta: FullTextMeta,
): Promise<FullTextResult> {
  // Tier 1: Europe PMC
  const epmc = await tryEuropePmc(meta);
  if (epmc) return epmc;

  // Tier 2: CORE (only if API key set)
  const core = await tryCore(meta);
  if (core) return core;

  // Tier 3: PubMed
  const pubmed = await tryPubmed(meta);
  if (pubmed) return pubmed;

  // Tier 4: OA PDF
  const pdf = await tryOaPdf(meta);
  if (pdf) return pdf;

  // Fallback: abstract
  return {
    source: 'abstract',
    text: meta.abstract || meta.title || '',
    downloadedFrom: null,
  };
}
