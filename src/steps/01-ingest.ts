// Step 1: download the article and extract clean text (markdown) plus source metadata.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import TurndownService from 'turndown';
import { readFileSync } from 'node:fs';
import { claudeJson } from '../lib/claude.js';
import { log, outDir, recordMetric, timed, writeJson, isMain } from '../lib/common.js';

// Who wrote it, for which institution, and where the numbers come from: the script must say it early.
export type Authority = {
  autores: { nome: string; papel: string }[];
  instituicao: string; // just the name of the organization behind the article (e.g. "Anthropic"), or ""
  instituicaoBase: string; // pt-BR: why we know (explicit mention, own blog speaking as "we", links to its domains)
  veiculo: string;
  fontesDosDados: { descricao: string; evidencia: string }[]; // studies, benchmarks, internal data cited, with a short quote
  atribuicaoSugerida: string; // pt-BR, how the narration should credit it, e.g. "engenheiros da Anthropic mediram"
  ressalvas: string; // pt-BR: limits of the data the article itself states (internal, simplified test...)
};

const AUTHORITY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['autores', 'instituicao', 'instituicaoBase', 'veiculo', 'fontesDosDados', 'atribuicaoSugerida', 'ressalvas'],
  properties: {
    autores: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['nome', 'papel'], properties: { nome: { type: 'string' }, papel: { type: 'string' } } } },
    instituicao: { type: 'string', description: 'ONLY the organization name, e.g. "Anthropic"; empty string if it cannot be identified' },
    instituicaoBase: { type: 'string', description: 'pt-BR, one sentence: the evidence for the institution' },
    veiculo: { type: 'string' },
    fontesDosDados: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['descricao', 'evidencia'], properties: { descricao: { type: 'string' }, evidencia: { type: 'string' } } } },
    atribuicaoSugerida: {
      type: 'string',
      description: 'pt-BR phrase a narrator can say at second 3 to 6, naming the institution when identified (e.g. "a Anthropic mediu", "num teste interno da Anthropic"); no roles (engineer, researcher) the article does not state',
    },
    ressalvas: { type: 'string' },
  },
} as const;

export async function extractAuthority(slug: string, meta: ArticleMeta): Promise<{ authority: Authority; apiEquivalentUsd: number }> {
  const dir = outDir(slug, '01-ingest');
  const article = readFileSync(join(dir, 'article.md'), 'utf8');
  const result = await claudeJson<Authority>({
    system:
      'You extract source authority from an article. Use only what the article and its byline state; never guess an affiliation. Write papel, atribuicaoSugerida and ressalvas in Brazilian Portuguese.',
    prompt: `Byline metadata: author "${meta.author}", outlet "${meta.site}", URL ${meta.url}.

<article>
${article}
</article>

Return: the authors and their role as stated (empty role text if not stated); the institution behind the article: the company or lab whose work is reported. It counts as identified when the article names it, or when the article speaks in first person as the team that builds the product it describes (e.g. "our Claude Code team", "we recommend in our documentation") on that company's own blog or with links to its own domains. Put only the name in instituicao and the evidence in instituicaoBase; the outlet; every source of data or evidence cited (internal benchmark, incident logs, survey, paper...) with a short quote as evidence; a short pt-BR attribution phrase for a narrator (e.g. "engenheiros da Anthropic mediram"); and the limits the article itself puts on its data.`,
    schema: AUTHORITY_SCHEMA,
  });
  writeJson(join(dir, 'authority.json'), result.data);
  return { authority: result.data, apiEquivalentUsd: result.apiEquivalentUsd };
}

export type ArticleMeta = {
  url: string;
  slug: string;
  title: string;
  author: string;
  site: string;
  published?: string;
  words: number;
  fetchedAt: string;
};

export function slugFromUrl(url: string): string {
  const path = new URL(url).pathname.split('/').filter(Boolean).pop() ?? 'article';
  return path.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

function metaContent(doc: Document, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const value = doc.querySelector(selector)?.getAttribute('content')?.trim();
    if (value) return value;
  }
  return undefined;
}

export async function ingest(url: string, slugOverride?: string): Promise<ArticleMeta> {
  const slug = slugOverride ?? slugFromUrl(url);
  const dir = outDir(slug, '01-ingest');
  const { value: meta, seconds, startedAt } = await timed(async () => {
    const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (video-pipeline reader)' } });
    if (!response.ok) throw new Error(`fetch ${url}: HTTP ${response.status}`);
    const html = await response.text();
    writeFileSync(join(dir, 'source.html'), html);

    const dom = new JSDOM(html, { url });
    const doc = dom.window.document;
    const pageText = doc.body?.textContent ?? '';
    const authorFromPage = pageText.match(/AUTHOR\s+([A-Z][\p{L}.'-]+(?:\s+[A-Z][\p{L}.'-]+){0,3})/u)?.[1];
    const publishedFromPage = pageText.match(/PUBLISHED\s+([A-Z][a-z]{2} \d{1,2}, \d{4})/)?.[1];

    const parsed = new Readability(doc.cloneNode(true) as Document).parse();
    if (!parsed?.content) throw new Error('readability could not extract the article');

    const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
    // Never carry the article's figures/videos into our pipeline: keep only the captions as text.
    turndown.remove(['img', 'video', 'picture', 'svg', 'iframe', 'button'] as never);
    const markdown = turndown.turndown(parsed.content).replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `> Original figure, described only (never reuse): ${alt}` : ''))
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const title =
      metaContent(doc, ['meta[property="og:title"]']) ?? parsed.title ?? doc.title;
    const site =
      metaContent(doc, ['meta[property="og:site_name"]']) ?? new URL(url).hostname.replace(/^www\./, '');
    const author =
      parsed.byline?.trim() ||
      metaContent(doc, ['meta[name="author"]', 'meta[property="article:author"]']) ||
      authorFromPage ||
      site;

    const cleanTitle = title.replace(/\s*[/|]\s*[^/|]*blog$/i, '').trim();
    const published = metaContent(doc, ['meta[property="article:published_time"]']) ?? publishedFromPage;
    const byline = [`Autor: ${author}`, `Veículo: ${site}`, published ? `Publicado: ${published}` : '', `URL: ${url}`].filter(Boolean).join(' · ');
    writeFileSync(join(dir, 'article.md'), `# ${cleanTitle}\n\n${byline}\n\n${markdown}\n`);
    const result: ArticleMeta = {
      url,
      slug,
      title: cleanTitle,
      author,
      site,
      published,
      words: markdown.split(/\s+/).length,
      fetchedAt: new Date().toISOString(),
    };
    writeJson(join(dir, 'meta.json'), result);
    return result;
  });
  const auth = await timed(() => extractAuthority(slug, meta));
  recordMetric(slug, {
    step: '01-ingest',
    startedAt,
    seconds: seconds + auth.seconds,
    provider: 'fetch + readability + claude -p (autoridade da fonte)',
    fallback: false,
    costUsd: 0,
    apiEquivalentUsd: auth.value.apiEquivalentUsd,
    notes: [`autoridade: ${auth.value.authority.atribuicaoSugerida} (${auth.value.authority.instituicao || 'instituição não declarada'}); ${auth.value.authority.fontesDosDados.length} fonte(s) de dados citada(s)`],
  });
  log('ingest', `${meta.title} (${meta.words} words) -> out/${slug}/01-ingest; autoridade: ${auth.value.authority.atribuicaoSugerida}`);
  return meta;
}

if (isMain(import.meta.url)) {
  const url = process.argv[2];
  if (!url) throw new Error('usage: ingest <url> [slug]');
  await ingest(url, process.argv[3]);
}
