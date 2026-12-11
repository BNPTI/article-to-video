import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './common.js';

export type CodexResult<T> = { data: T; tokens: { input: number; cachedInput: number; output: number }; model: string };

// Calls the Codex CLI headless with the user's ChatGPT subscription, read-only sandbox, no repo access needed.
export async function codexJson<T>(opts: { prompt: string; schema: object; timeoutMs?: number }): Promise<CodexResult<T>> {
  const work = mkdtempSync(join(tmpdir(), 'codex-factcheck-'));
  const schemaPath = join(work, 'schema.json');
  const lastPath = join(work, 'last.json');
  writeFileSync(schemaPath, JSON.stringify(opts.schema));
  const { stdout } = await run(
    'codex',
    ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '-C', work, '--json', '--output-schema', schemaPath, '-o', lastPath, '-'],
    { input: opts.prompt, timeoutMs: opts.timeoutMs ?? 900_000 },
  );
  const tokens = { input: 0, cachedInput: 0, output: 0 };
  let model = 'codex default';
  for (const line of stdout.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const event = JSON.parse(line);
      const usage = event.usage ?? event.msg?.usage ?? event.info?.total_token_usage;
      if (event.type === 'turn.completed' && usage) {
        tokens.input += usage.input_tokens ?? 0;
        tokens.cachedInput += usage.cached_input_tokens ?? 0;
        tokens.output += usage.output_tokens ?? 0;
      }
      if (event.model) model = event.model;
    } catch {
      // non-JSON progress line
    }
  }
  return { data: JSON.parse(readFileSync(lastPath, 'utf8')) as T, tokens, model };
}
