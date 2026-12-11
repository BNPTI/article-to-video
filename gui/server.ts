// Local review GUI: http://localhost:4747 (VIDEO_GUI_PORT). Reads and writes only files under out/ and presets/.
// - Shows every video, its gates and artifacts; stores the reviewer's decisions in out/<slug>/gates/.
// - When the video's controller is "gui", it starts the pipeline itself (pnpm video novo/avancar as detached
//   processes, logs in out/<slug>/logs/). When it is "agente", Claude Code applies the decision: its blocking
//   `pnpm video aguardar` ends as soon as the decision file appears, which wakes the session.
// Listens on 127.0.0.1 only: nothing is exposed to the network.
import { spawn } from 'node:child_process';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { build } from 'esbuild';
import { GUI } from '../src/config.js';
import { outDir, readJson, ROOT, type StepMetric } from '../src/lib/common.js';
import { captionCatalog, imageCatalog } from '../src/lib/presets.js';
import {
  controller,
  decisionHistory,
  GATES,
  listSlugs,
  loadState,
  readDecision,
  readRequest,
  runningLock,
  setController,
  videoExists,
  waiter,
  writeAtomic,
  writeDecision,
  type Controller,
  type Gate,
} from '../src/lib/state.js';
import { locksFor } from '../src/lib/locks.js';
import { slugFromUrl } from '../src/steps/01-ingest.js';

const DEV = process.argv.includes('--dev');
const CLIENT = join(ROOT, 'gui', 'client');

let bundleCache: string | undefined;
async function clientBundle(): Promise<string> {
  if (bundleCache && !DEV) return bundleCache;
  const result = await build({
    entryPoints: [join(CLIENT, 'main.tsx')],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    target: 'es2022',
    minify: !DEV,
    sourcemap: DEV ? 'inline' : false,
    define: { 'process.env.NODE_ENV': DEV ? '"development"' : '"production"' },
    logLevel: 'silent',
  });
  bundleCache = result.outputFiles[0].text;
  return bundleCache;
}

const INDEX = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vídeos · article-to-video</title>
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%231d4ed8'/><path d='M12 9v14l11-7z' fill='white'/></svg>">
<link rel="stylesheet" href="/app.css">
</head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body>
</html>`;

// ---------- data for the client ----------

const rel = (slug: string, ...parts: string[]) => join(ROOT, 'out', slug, ...parts);
const json = <T>(path: string): T | null => (existsSync(path) ? readJson<T>(path) : null);
const mediaUrl = (slug: string, path: string) => `/media/${slug}/${path.replace(/^.*\/out\/[^/]+\//, '')}`;

type Metrics = Record<string, StepMetric>;
type Publicacao = {
  links: Partial<Record<Platform, string>>;
  metrics: { platform: Platform; views?: number; retentionPercent?: number; averageViewSeconds?: number; likes?: number; measuredAt: string }[];
};
type Platform = 'youtube' | 'instagram' | 'tiktok';
const PLATFORMS: Platform[] = ['youtube', 'instagram', 'tiktok'];

function costs(slug: string) {
  const metrics = json<Metrics>(rel(slug, 'metrics.json')) ?? {};
  const steps = Object.values(metrics).sort((a, b) => a.step.localeCompare(b.step));
  return {
    steps,
    totalUsd: steps.reduce((n, m) => n + m.costUsd, 0),
    apiEquivalentUsd: steps.reduce((n, m) => n + (m.apiEquivalentUsd ?? 0), 0),
  };
}

function stage(slug: string): string {
  const s = loadState(slug);
  const pending = s.waiting ? Boolean(readDecision(slug, s.waiting)) : false;
  if (s.phase === 'concluido') return 'publicacao';
  if (s.waiting === 'revisao-final' && !pending) return 'revisao';
  if (s.phase === 'C' || (s.waiting === 'presets' && pending) || s.waiting === 'revisao-final') return 'producao';
  if (s.waiting === 'presets') return 'estilo';
  return 'roteiro';
}

function summary(slug: string) {
  const s = loadState(slug);
  const meta = json<{ title: string; author: string; site: string; url: string }>(rel(slug, '01-ingest', 'meta.json'));
  const authority = json<{ instituicao: string }>(rel(slug, '01-ingest', 'authority.json'));
  const outputs = json<Record<string, { seconds: number }>>(rel(slug, '06-render', 'outputs.json'));
  const presets = json<{ imagem: string; legenda: string }>(rel(slug, 'presets.json'));
  const lock = runningLock(slug);
  return {
    slug,
    title: meta?.title ?? s.title ?? slug,
    article: { url: s.url, author: meta?.author ?? '', site: meta?.site ?? '', institution: authority?.instituicao ?? '' },
    phase: s.phase,
    stage: stage(slug),
    waiting: s.waiting ?? null,
    decisionPending: s.waiting ? Boolean(readDecision(slug, s.waiting)) : false,
    running: lock ? { command: lock.command, since: lock.since } : null,
    progress: lock ? (s.progress ?? null) : null,
    error: lock ? null : (s.error ?? null),
    controller: controller(slug),
    waiter: waiter(slug),
    costUsd: costs(slug).totalUsd,
    seconds: outputs?.final?.seconds ?? null,
    presets: presets ? { imagem: presets.imagem, legenda: presets.legenda } : null,
    publicacao: json<Publicacao>(rel(slug, 'publicacao.json')) ?? { links: {}, metrics: [] },
    createdAt: s.createdAt,
    updatedAt: s.history.at(-1)?.at ?? s.createdAt,
  };
}

function logTail(slug: string): { file: string; lines: string[] } | null {
  const dir = rel(slug, 'logs');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.log')).sort();
  const last = files.at(-1);
  if (!last) return null;
  const lines = readFileSync(join(dir, last), 'utf8').split('\n').filter(Boolean);
  return { file: `logs/${last}`, lines: lines.slice(-60) };
}

function detail(slug: string) {
  const base = rel(slug);
  const s = loadState(slug);
  const factcheck =
    json<{ checks: unknown[]; framingIssues: unknown[]; summary: string }>(join(base, '03-factcheck', 'factcheck.round2.json')) ??
    json(join(base, '03-factcheck', 'factcheck.round1.json'));
  const factcheckMd = existsSync(join(base, '03-factcheck', 'factcheck.md')) ? readFileSync(join(base, '03-factcheck', 'factcheck.md'), 'utf8') : '';
  const pron = json<{ terms: { termo: string; fala: string; confianca: string; avaliacao: string; cenas: string[]; audioFile?: string }[] }>(join(base, '03-factcheck', 'pronuncia.json'));
  const outputs = json<Record<string, { file: string; seconds: number }>>(join(base, '06-render', 'outputs.json'));
  const finalMp4 = outputs?.final ? join(base, '06-render', `${slug}.mp4`) : null;
  return {
    ...summary(slug),
    history: s.history.slice(-40),
    requests: Object.fromEntries(GATES.map((g) => [g, readRequest(slug, g)])),
    decision: s.waiting ? readDecision(slug, s.waiting) : null,
    decisions: decisionHistory(slug),
    meta: json(join(base, '01-ingest', 'meta.json')),
    authority: json(join(base, '01-ingest', 'authority.json')),
    script: json(join(base, '02-script', 'script.json')),
    factcheck,
    factcheckResumo: factcheckMd.match(/Resumo: .*$/gm)?.pop()?.replace('Resumo: ', '') ?? null,
    atribuicao: factcheckMd.match(/Primeiras palavras do vídeo:.*$/m)?.[0] ?? null,
    idioma: json(join(base, '03-factcheck', 'idioma.json')),
    pronuncias: (pron?.terms ?? []).map((t) => ({ ...t, audioUrl: t.audioFile ? mediaUrl(slug, t.audioFile) : null })),
    locks: locksFor(slug),
    presetChoice: json(join(base, 'presets.json')),
    video:
      finalMp4 && existsSync(finalMp4)
        ? { url: `${mediaUrl(slug, `06-render/${slug}.mp4`)}?v=${statSync(finalMp4).mtimeMs.toFixed(0)}`, seconds: outputs!.final.seconds }
        : null,
    timeline: json(join(base, '06-render', 'timeline.json')),
    description: existsSync(join(base, 'description.txt')) ? readFileSync(join(base, 'description.txt'), 'utf8') : null,
    contactSheet: existsSync(join(base, '05-visuals', 'contact-sheet.png')) ? mediaUrl(slug, '05-visuals/contact-sheet.png') : null,
    report: existsSync(join(base, 'report.md')) ? mediaUrl(slug, 'report.md') : null,
    costs: costs(slug),
    log: logTail(slug),
  };
}

function catalog() {
  const img = imageCatalog();
  const cap = captionCatalog();
  const preview = (kind: string, id: string) => (existsSync(join(ROOT, 'presets', 'previews', `${kind}-${id}.jpg`)) ? `/previews/${kind}-${id}.jpg` : null);
  return {
    imagem: { version: img.version, padrao: img.padrao, presets: img.presets.map((p) => ({ id: p.id, nome: p.nome, descricao: p.descricao, preview: preview('imagem', p.id) })) },
    legenda: { version: cap.version, padrao: cap.padrao, presets: cap.presets.map((p) => ({ id: p.id, nome: p.nome, descricao: p.descricao, preview: preview('legenda', p.id) })) },
  };
}

// ---------- starting the pipeline ----------

function startPipeline(slug: string, args: string[]): void {
  const dir = outDir(slug, 'logs');
  const logFile = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${args[0]}.log`);
  const fd = openSync(logFile, 'a');
  const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli', 'video.ts'), ...args], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  child.unref();
  closeSync(fd);
  console.log(`[gui] ${slug}: pnpm video ${args.join(' ')} (pid ${child.pid}, log ${logFile.replace(ROOT + sep, '')})`);
}

// A decision is applied by the GUI only when the video is under its control and nothing else is running.
function applyIfGui(slug: string): boolean {
  if (controller(slug) !== 'gui' || runningLock(slug)) return false;
  startPipeline(slug, ['avancar', slug]);
  return true;
}

// ---------- HTTP ----------

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function body<T>(req: IncomingMessage): Promise<T> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 2_000_000) throw new HttpError(413, 'corpo grande demais');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as T;
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

const send = (res: ServerResponse, status: number, data: unknown, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
};

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

// Serves a file inside `root` (no path traversal), with HTTP ranges so the player can seek.
function serveFile(req: IncomingMessage, res: ServerResponse, root: string, relative: string): void {
  const path = resolve(root, normalize(decodeURIComponent(relative)));
  if (!path.startsWith(resolve(root) + sep) || !existsSync(path) || !statSync(path).isFile()) throw new HttpError(404, 'arquivo não encontrado');
  const type = TYPES[extname(path).toLowerCase()];
  if (!type) throw new HttpError(403, 'tipo de arquivo não servido');
  const size = statSync(path).size;
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 });
    createReadStream(path, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
  createReadStream(path).pipe(res);
}

function requireVideo(slug: string): void {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(slug) || !videoExists(slug)) throw new HttpError(404, `vídeo ${slug} não encontrado`);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Same-origin only: a page from another site cannot post decisions to this server.
  if (req.method !== 'GET' && req.headers.origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin)) throw new HttpError(403, 'origem não permitida');
  const url = new URL(req.url ?? '/', 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && url.pathname === '/app.js') return send(res, 200, await clientBundle(), 'text/javascript; charset=utf-8');
  if (req.method === 'GET' && url.pathname === '/app.css') return send(res, 200, readFileSync(join(CLIENT, 'styles.css')), 'text/css; charset=utf-8');
  if (req.method === 'GET' && parts[0] === 'media' && parts[1]) {
    requireVideo(parts[1]);
    return serveFile(req, res, rel(parts[1]), parts.slice(2).join('/'));
  }
  if (req.method === 'GET' && parts[0] === 'previews') return serveFile(req, res, join(ROOT, 'presets', 'previews'), parts.slice(1).join('/'));

  if (parts[0] === 'api') {
    if (req.method === 'GET' && url.pathname === '/api/videos') {
      const items = listSlugs().map(summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return send(res, 200, { items });
    }
    if (req.method === 'GET' && url.pathname === '/api/catalogo') return send(res, 200, catalog());
    if (req.method === 'POST' && url.pathname === '/api/videos') {
      const { url: articleUrl } = await body<{ url?: string }>(req);
      let parsed: URL;
      try {
        parsed = new URL(articleUrl ?? '');
        if (!/^https?:$/.test(parsed.protocol)) throw new Error();
      } catch {
        throw new HttpError(400, 'informe a URL completa do artigo (https://...)');
      }
      const slug = slugFromUrl(parsed.href);
      if (videoExists(slug)) {
        const s = loadState(slug);
        if (!runningLock(slug) && s.error && s.phase === 'A' && !s.waiting) startPipeline(slug, ['novo', parsed.href, slug, '--controle', 'gui']);
        return send(res, 200, { slug, existing: true });
      }
      setControllerSoon(slug);
      startPipeline(slug, ['novo', parsed.href, slug, '--controle', 'gui']);
      return send(res, 201, { slug, existing: false });
    }
    const slug = parts[2];
    if (parts[1] === 'videos' && slug) {
      requireVideo(slug);
      const action = parts[3];
      if (req.method === 'GET' && !action) return send(res, 200, detail(slug));
      if (req.method === 'POST' && action === 'decisao') {
        const input = await body<{ gate: Gate; revision: number; verdict?: 'aprovado' | 'ajustes'; comment?: string; scenes?: unknown; pronunciations?: unknown; imagem?: string; legenda?: string }>(req);
        if (!GATES.includes(input.gate)) throw new HttpError(400, 'portão desconhecido');
        try {
          const decision = writeDecision(slug, {
            gate: input.gate,
            revision: Number(input.revision),
            by: 'gui',
            verdict: input.verdict,
            comment: input.comment?.trim() || undefined,
            scenes: Array.isArray(input.scenes) ? (input.scenes as never) : undefined,
            pronunciations: Array.isArray(input.pronunciations) ? (input.pronunciations as never) : undefined,
            imagem: input.imagem,
            legenda: input.legenda,
          });
          const started = applyIfGui(slug);
          return send(res, 201, { decision, started, controller: controller(slug) });
        } catch (error) {
          throw new HttpError(409, (error as Error).message);
        }
      }
      if (req.method === 'POST' && action === 'aplicar') {
        // Explicit "apply now from the GUI": takes the video over from an absent agent.
        if (runningLock(slug)) throw new HttpError(409, 'o pipeline já está rodando');
        setController(slug, 'gui');
        startPipeline(slug, ['avancar', slug]);
        return send(res, 202, { started: true });
      }
      if (req.method === 'POST' && action === 'tentar-de-novo') {
        const s = loadState(slug);
        if (runningLock(slug)) throw new HttpError(409, 'o pipeline já está rodando');
        if (!s.error) throw new HttpError(409, 'não há erro para tentar de novo');
        startPipeline(slug, s.error.command);
        return send(res, 202, { started: true });
      }
      if (req.method === 'POST' && action === 'controle') {
        const { controller: value } = await body<{ controller: Controller }>(req);
        if (!['gui', 'agente'].includes(value)) throw new HttpError(400, 'controle deve ser "gui" ou "agente"');
        setController(slug, value);
        const started = value === 'gui' && loadState(slug).waiting && readDecision(slug, loadState(slug).waiting!) ? applyIfGui(slug) : false;
        return send(res, 200, { controller: value, started });
      }
      if (req.method === 'POST' && (action === 'publicacao' || action === 'metricas')) {
        const input = await body<Record<string, unknown>>(req);
        const platform = input.platform as Platform;
        if (!PLATFORMS.includes(platform)) throw new HttpError(400, 'plataforma deve ser youtube, instagram ou tiktok');
        const path = rel(slug, 'publicacao.json');
        const current = json<Publicacao>(path) ?? { links: {}, metrics: [] };
        if (action === 'publicacao') {
          const link = String(input.url ?? '').trim();
          if (link && !/^https:\/\//.test(link)) throw new HttpError(400, 'o link precisa começar com https://');
          if (link) current.links[platform] = link;
          else delete current.links[platform];
        } else {
          const num = (v: unknown) => (v === '' || v === null || v === undefined ? undefined : Number(v));
          const entry = {
            platform,
            views: num(input.views),
            retentionPercent: num(input.retentionPercent),
            averageViewSeconds: num(input.averageViewSeconds),
            likes: num(input.likes),
            measuredAt: String(input.measuredAt || new Date().toISOString().slice(0, 10)),
          };
          if ([entry.views, entry.retentionPercent, entry.averageViewSeconds, entry.likes].some((v) => v !== undefined && !Number.isFinite(v))) throw new HttpError(400, 'métricas devem ser números');
          current.metrics.push(entry);
        }
        writeAtomic(path, current);
        return send(res, 200, current);
      }
    }
    throw new HttpError(404, 'rota não encontrada');
  }

  if (req.method === 'GET') return send(res, 200, INDEX, 'text/html; charset=utf-8');
  throw new HttpError(405, 'método não permitido');
}

// The controller file is written right away, so the list shows who drives a video that is still being created.
function setControllerSoon(slug: string): void {
  mkdirSync(rel(slug), { recursive: true });
  setController(slug, 'gui');
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    const status = error instanceof HttpError ? error.status : 500;
    if (status === 500) console.error(error);
    if (!res.headersSent) send(res, status, { error: (error as Error).message });
  });
});

await clientBundle();
server.listen(GUI.port, '127.0.0.1', () => {
  console.log(`GUI de revisão no ar: http://localhost:${GUI.port}  (Ctrl+C para derrubar)`);
});
