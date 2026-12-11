import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseEnv } from 'dotenv';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The keys live in the repo's .env (gitignored). VIDEO_ENV_PATH points to another file if you keep them elsewhere.
export const ENV_PATH = process.env.VIDEO_ENV_PATH ?? join(ROOT, '.env');

// Settings from .env become process.env defaults (an exported shell variable wins), so every step and child
// process sees the same values: ELEVENLABS_VOICE_ID, TTS_GEMINI_SAMPLE, VIDEO_GUI_PORT, ANTHROPIC_API_KEY...
if (existsSync(ENV_PATH)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(ENV_PATH)))) {
    if (process.env[key] === undefined && value.trim()) process.env[key] = value.trim();
  }
}

export type Keys = { elevenLabs?: string; gemini?: string };

// API keys, from the environment or the .env. Never log the values.
export function loadKeys(): Keys {
  const clean = (value?: string) => (value && value.trim() ? value.trim() : undefined);
  return { elevenLabs: clean(process.env.ELEVENLABS_API_KEY), gemini: clean(process.env.GEMINI_API_KEY) };
}

// Claude Code bills the subscription after `claude login`; with ANTHROPIC_API_KEY it bills the API per token.
export const claudeBilledByApi = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

export function outDir(slug: string, ...parts: string[]): string {
  const dir = join(ROOT, 'out', slug, ...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function slugArg(): string {
  const slug = process.argv[2];
  if (!slug) throw new Error('usage: <step> <slug>');
  return slug;
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export type StepMetric = {
  step: string;
  startedAt: string;
  seconds: number;
  provider: string;
  fallback: boolean;
  costUsd: number; // money actually charged; accumulated across re-runs of the step for the same video
  runs?: number;
  apiEquivalentUsd?: number; // what the same LLM call would cost at API list price
  notes?: string[];
};

export function recordMetric(slug: string, metric: StepMetric): void {
  const path = join(outDir(slug), 'metrics.json');
  const all: Record<string, StepMetric> = existsSync(path) ? readJson(path) : {};
  // Re-running a step (e.g. after a review) adds to what this video already cost; time and notes describe the last run.
  // With an Anthropic API key the Claude calls are really charged: count them as cost, not as a reference.
  if (claudeBilledByApi() && metric.apiEquivalentUsd) metric = { ...metric, costUsd: metric.costUsd + metric.apiEquivalentUsd };
  const previous = all[metric.step];
  all[metric.step] = previous
    ? { ...metric, costUsd: previous.costUsd + metric.costUsd, apiEquivalentUsd: (previous.apiEquivalentUsd ?? 0) + (metric.apiEquivalentUsd ?? 0) || undefined, runs: (previous.runs ?? 1) + 1 }
    : { ...metric, runs: 1 };
  writeJson(path, all);
}

export async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; seconds: number; startedAt: string }> {
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const value = await fn();
  return { value, seconds: (performance.now() - start) / 1000, startedAt };
}

export type RunResult = { stdout: string; stderr: string; code: number };

export function run(
  cmd: string,
  args: string[],
  opts: { input?: string; cwd?: string; timeoutMs?: number; allowFail?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs) : undefined;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      const result = { stdout, stderr, code: code ?? -1 };
      if (result.code !== 0 && !opts.allowFail) {
        reject(new Error(`${cmd} exited ${result.code}: ${stderr.slice(-2000)}`));
      } else resolvePromise(result);
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

export async function pool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export function log(step: string, message: string): void {
  console.log(`[${step}] ${message}`);
}

// True when a command exists on the PATH (used to detect optional tools such as codex).
export async function hasCommand(cmd: string): Promise<boolean> {
  const probe = process.platform === 'win32' ? ['where', [cmd]] : ['sh', ['-c', `command -v ${cmd}`]];
  const { code } = await run(probe[0] as string, probe[1] as string[], { allowFail: true }).catch(() => ({ code: 1 }));
  return code === 0;
}

// True when the module is the script node was started with (works on every OS).
export const isMain = (moduleUrl: string) => Boolean(process.argv[1]) && moduleUrl === pathToFileURL(resolve(process.argv[1])).href;
