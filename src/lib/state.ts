// Everything about a video lives in files under out/<slug>/: no database, no cloud.
//   state.json            phase, gate waiting for a decision, progress, last error, history (written by the pipeline only)
//   controle.json         who applies decisions: "gui" (the local GUI starts the pipeline) or "agente" (Claude Code)
//   agente.json           present while someone blocks on `pnpm video aguardar` (pid, kind)
//   .lock                 present while a pipeline command runs (pid, command)
//   gates/<gate>.request.json   what the reviewer is deciding now (revision, summary)
//   gates/<gate>.decision.json  the reviewer's answer, written by the GUI (or `pnpm video decidir`)
//   gates/historico/*.json      every decision already applied, with the pipeline's summary
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log, outDir, readJson, ROOT } from './common.js';

export type Gate = 'roteiro' | 'presets' | 'revisao-final';
export const GATES: Gate[] = ['roteiro', 'presets', 'revisao-final'];
export type Phase = 'A' | 'B' | 'C' | 'concluido';
export type Controller = 'gui' | 'agente';

export type State = {
  slug: string;
  url: string;
  title?: string;
  phase: Phase;
  waiting?: Gate;
  revisions: Partial<Record<Gate, number>>;
  progress?: { stage: string; message: string; at: string };
  error?: { message: string; at: string; command: string[] };
  lastCommand?: string[];
  createdAt: string;
  history: { at: string; event: string }[];
};

export type GateRequest = {
  gate: Gate;
  revision: number;
  openedAt: string;
  summary: string;
  applies?: string; // ref of the decision this publication answers
  note?: string;
};

export type BeatEdit = { index: number; text: string; keyword?: string | null };

export type GateDecision = {
  gate: Gate;
  revision: number;
  decidedAt: string;
  ref: string;
  by: 'gui' | 'cli';
  verdict?: 'aprovado' | 'ajustes'; // roteiro and revisao-final
  comment?: string;
  scenes?: { sceneId: string; comment?: string | null; beats?: BeatEdit[] }[];
  pronunciations?: { term: string; verdict: 'ok' | 'alterar'; spoken?: string | null }[];
  imagem?: string; // presets
  legenda?: string; // presets
};

export type Processed = { decision: GateDecision; summary: string; processedAt: string };

const file = (slug: string, ...parts: string[]) => join(ROOT, 'out', slug, ...parts);

export function writeAtomic(path: string, data: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, path);
}

export const videoExists = (slug: string) => existsSync(file(slug, 'state.json'));
export const loadState = (slug: string): State => readJson<State>(file(slug, 'state.json'));

export function saveState(state: State, event?: string): void {
  if (event) {
    state.history.push({ at: new Date().toISOString(), event });
    log('video', `${state.slug}: ${event}`);
  }
  outDir(state.slug);
  writeAtomic(file(state.slug, 'state.json'), state);
}

export function listSlugs(): string[] {
  const dir = join(ROOT, 'out');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'state.json')))
    .map((d) => d.name);
}

// ---------- who applies decisions ----------

export function controller(slug: string): Controller {
  const path = file(slug, 'controle.json');
  return existsSync(path) ? readJson<{ controller: Controller }>(path).controller : 'gui';
}

export function setController(slug: string, value: Controller): void {
  writeAtomic(file(slug, 'controle.json'), { controller: value, at: new Date().toISOString() });
}

export const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

export type Waiter = { pid: number; kind: 'claude-code' | 'terminal'; since: string };

export function waiter(slug: string): Waiter | null {
  const path = file(slug, 'agente.json');
  if (!existsSync(path)) return null;
  const w = readJson<Waiter>(path);
  return pidAlive(w.pid) ? w : null;
}

export function registerWaiter(slug: string, kind: Waiter['kind']): () => void {
  const path = file(slug, 'agente.json');
  writeAtomic(path, { pid: process.pid, kind, since: new Date().toISOString() });
  return () => {
    if (existsSync(path) && readJson<Waiter>(path).pid === process.pid) rmSync(path, { force: true });
  };
}

// ---------- one pipeline command at a time per video ----------

export type LockInfo = { pid: number; command: string[]; since: string };

export function runningLock(slug: string): LockInfo | null {
  const path = file(slug, '.lock');
  if (!existsSync(path)) return null;
  try {
    const lock = readJson<LockInfo>(path);
    return pidAlive(lock.pid) ? lock : null;
  } catch {
    return null;
  }
}

export function acquireLock(slug: string, command: string[]): () => void {
  outDir(slug);
  const path = file(slug, '.lock');
  const current = runningLock(slug);
  if (current && current.pid !== process.pid)
    throw new Error(`${slug}: já há um comando do pipeline rodando (pid ${current.pid}: ${current.command.join(' ')}). Espere ele terminar.`);
  writeAtomic(path, { pid: process.pid, command, since: new Date().toISOString() });
  return () => {
    if (existsSync(path) && readJson<LockInfo>(path).pid === process.pid) rmSync(path, { force: true });
  };
}

// ---------- gates ----------

const gatesDir = (slug: string) => {
  const dir = file(slug, 'gates');
  mkdirSync(join(dir, 'historico'), { recursive: true });
  return dir;
};

export function writeRequest(slug: string, request: GateRequest): void {
  writeAtomic(join(gatesDir(slug), `${request.gate}.request.json`), request);
}

export function readRequest(slug: string, gate: Gate): GateRequest | null {
  const path = join(gatesDir(slug), `${gate}.request.json`);
  return existsSync(path) ? readJson<GateRequest>(path) : null;
}

export function readDecision(slug: string, gate: Gate): GateDecision | null {
  const path = join(gatesDir(slug), `${gate}.decision.json`);
  return existsSync(path) ? readJson<GateDecision>(path) : null;
}

// Validates and stores the reviewer's answer for the gate the video is waiting on.
export function writeDecision(slug: string, input: Omit<GateDecision, 'decidedAt' | 'ref'>): GateDecision {
  const state = loadState(slug);
  if (state.waiting !== input.gate) throw new Error(`o vídeo não está aguardando o portão "${input.gate}" (aguardando: ${state.waiting ?? 'nada'})`);
  const request = readRequest(slug, input.gate);
  if (!request || request.revision !== input.revision)
    throw new Error(`a revisão ${input.revision} do portão "${input.gate}" ficou velha (a atual é ${request?.revision ?? '?'}): recarregue a página`);
  if (readDecision(slug, input.gate)) throw new Error(`já existe uma decisão pendente no portão "${input.gate}"`);
  if (input.gate !== 'presets' && !['aprovado', 'ajustes'].includes(input.verdict ?? '')) throw new Error('verdict deve ser "aprovado" ou "ajustes"');
  if (input.gate === 'presets' && (!input.imagem || !input.legenda)) throw new Error('escolha um preset de imagem e um de legenda');
  const decidedAt = new Date().toISOString();
  const decision: GateDecision = { ...input, decidedAt, ref: `${input.gate}-r${input.revision}-${decidedAt.replace(/[-:.TZ]/g, '').slice(0, 14)}` };
  writeAtomic(join(gatesDir(slug), `${input.gate}.decision.json`), decision);
  return decision;
}

// The decision was applied: it moves to the history with the pipeline's summary.
export function closeDecision(slug: string, decision: GateDecision, summary: string): void {
  const dir = gatesDir(slug);
  const processed: Processed = { decision, summary, processedAt: new Date().toISOString() };
  writeAtomic(join(dir, 'historico', `${decision.decidedAt.replace(/[:.]/g, '-')}-${decision.gate}.json`), processed);
  rmSync(join(dir, `${decision.gate}.decision.json`), { force: true });
}

export function decisionHistory(slug: string): Processed[] {
  const dir = join(file(slug, 'gates'), 'historico');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Processed);
}
