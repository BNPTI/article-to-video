// Independent reviewers besides Claude (the writer): Codex CLI (ChatGPT subscription, optional) and the Gemini API
// (optional). The fact-check uses the first available checker; the language review asks every available one.
import { claudeJson } from './claude.js';
import { codexJson } from './codex.js';
import { hasCommand, loadKeys } from './common.js';
import { agyAvailable, agyJson } from './antigravity.js';
import { GEMINI_TEXT } from '../config.js';
import { geminiJson } from './gemini.js';

export type Reviewer = 'codex' | 'gemini' | 'claude';

let codexReady: boolean | undefined;

// Codex counts only when the CLI exists and is logged in. VIDEO_SEM_CODEX=1 turns it off.
export async function codexAvailable(): Promise<boolean> {
  if (codexReady !== undefined) return codexReady;
  if (process.env.VIDEO_SEM_CODEX === '1' || !(await hasCommand('codex'))) return (codexReady = false);
  const { run } = await import('./common.js');
  const { code, stdout, stderr } = await run('codex', ['login', 'status'], { allowFail: true, timeoutMs: 20_000 }).catch(() => ({ code: 1, stdout: '', stderr: '' }));
  return (codexReady = code === 0 && !/not logged in/i.test(stdout + stderr));
}

export async function availableReviewers(): Promise<Reviewer[]> {
  const list: Reviewer[] = [];
  if (await codexAvailable()) list.push('codex');
  if (loadKeys().gemini || (GEMINI_TEXT.provider === 'antigravity' && (await agyAvailable()))) list.push('gemini');
  return list;
}

export type Opinion<T> = { data: T; reviewer: Reviewer; model: string; costUsd: number; apiEquivalentUsd: number; tokens?: { input: number; cachedInput: number; output: number } };

// One structured answer from a given reviewer. Claude here is a separate headless call with no shared context.
export async function askReviewer<T>(reviewer: Reviewer, prompt: string, schema: object): Promise<Opinion<T>> {
  if (reviewer === 'codex') {
    const r = await codexJson<T>({ prompt, schema });
    return { data: r.data, reviewer, model: r.model, costUsd: 0, apiEquivalentUsd: 0, tokens: r.tokens };
  }
  if (reviewer === 'gemini') {
    // Subscription first when configured (Antigravity); the paid API is the fallback.
    if (GEMINI_TEXT.provider === 'antigravity' && (await agyAvailable())) {
      try {
        const r = await agyJson<T>(prompt, schema);
        return { data: r.data, reviewer, model: r.model, costUsd: 0, apiEquivalentUsd: 0 };
      } catch (error) {
        console.log(`[gemini] Antigravity falhou (${(error as Error).message.slice(0, 160)}); usando a API Gemini`);
      }
    }
    const key = loadKeys().gemini;
    if (!key) throw new Error('GEMINI_API_KEY ausente');
    const r = await geminiJson<T>(key, prompt, schema);
    return { data: r.data, reviewer, model: r.model, costUsd: r.usd, apiEquivalentUsd: 0 };
  }
  const r = await claudeJson<T>({ system: 'You are a strict, independent reviewer. Answer only from the material given.', prompt, schema });
  return { data: r.data, reviewer, model: r.model, costUsd: 0, apiEquivalentUsd: r.apiEquivalentUsd };
}

// The checker: a different model from the writer when possible (Codex, then Gemini), else Claude itself.
export async function checkerJson<T>(prompt: string, schema: object): Promise<Opinion<T>> {
  const order: Reviewer[] = [...(await availableReviewers()), 'claude'];
  let lastError: unknown;
  for (const reviewer of order) {
    try {
      return await askReviewer<T>(reviewer, prompt, schema);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export const reviewerLabel: Record<Reviewer, string> = { codex: 'Codex CLI', gemini: 'Gemini', claude: 'Claude (chamada separada)' };
