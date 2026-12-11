import { run } from './common.js';

export type ClaudeResult<T> = { data: T; apiEquivalentUsd: number; model: string; raw: unknown };

// Calls the Claude Code CLI headless with the user's subscription (no API key).
// No tools, no MCP, no user settings: the model only sees our system prompt and input.
export async function claudeJson<T>(opts: {
  system: string;
  prompt: string;
  schema: object;
  model?: string;
  timeoutMs?: number;
}): Promise<ClaudeResult<T>> {
  const args = [
    '-p',
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--no-session-persistence',
    '--system-prompt', opts.system,
    '--output-format', 'json',
    '--json-schema', JSON.stringify(opts.schema),
  ];
  if (opts.model) args.push('--model', opts.model);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const { stdout } = await run('claude', args, { input: opts.prompt, timeoutMs: opts.timeoutMs ?? 600_000 });
      const raw = JSON.parse(stdout);
      if (raw.is_error || !raw.structured_output) throw new Error(`claude returned no structured output: ${String(raw.result).slice(0, 500)}`);
      const model = Object.keys(raw.modelUsage ?? {})[0] ?? 'unknown';
      return { data: raw.structured_output as T, apiEquivalentUsd: raw.total_cost_usd ?? 0, model, raw };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
