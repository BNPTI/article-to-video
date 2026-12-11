// Google Antigravity CLI (`agy`), signed in with a Google account that has a Google AI subscription: Nano Banana
// images (through its image-generator subagent) and Gemini text, billed to the subscription quota instead of the
// paid Gemini API. Opt-in with VIDEO_IMAGE_PROVIDER=antigravity and/or VIDEO_TEXT_PROVIDER=antigravity; every
// failure falls back to the API. Official tool, run headless with --print; no browser automation.
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { hasCommand, run } from './common.js';

let resolved: string | null | undefined;

// The agy binary: AGY_BIN, else `agy` on the PATH, else the installer's default ~/.local/bin/agy.
export async function agyBin(): Promise<string | null> {
  if (resolved !== undefined) return resolved;
  if (process.env.AGY_BIN) return (resolved = existsSync(process.env.AGY_BIN) ? process.env.AGY_BIN : null);
  if (await hasCommand('agy')) return (resolved = 'agy');
  const local = join(homedir(), '.local', 'bin', 'agy');
  return (resolved = existsSync(local) ? local : null);
}

export const agyAvailable = async () => Boolean(await agyBin());

/** One image from the brief, saved as <outBase>.<jpg|png>. Throws when the agent did not produce a file. */
export async function agyImage(prompt: string, outBase: string, aspectRatio = '3:4'): Promise<string> {
  const bin = await agyBin();
  if (!bin) throw new Error('antigravity: agy não encontrado');
  const work = mkdtempSync(join(tmpdir(), 'agy-img-'));
  try {
    writeFileSync(join(work, 'brief.txt'), prompt);
    const instruction = `Use the image-generator subagent (Nano Banana) to generate exactly ONE image from the brief in the file brief.txt in this folder, verbatim, with aspect ratio ${aspectRatio}. Save it in this folder as image.jpg (or image.png if that is the format produced). Do not create, edit or run anything else. When done, reply only with the file name.`;
    await run(bin, ['-p', instruction, '--dangerously-skip-permissions', '--print-timeout', '600s'], { cwd: work, timeoutMs: 660_000 });
    const files = readdirSync(work);
    const produced = files.find((f) => /^image\.(jpe?g|png|webp)$/i.test(f)) ?? files.find((f) => /\.(jpe?g|png|webp)$/i.test(f));
    if (!produced) throw new Error('antigravity: nenhuma imagem produzida');
    const ext = extname(produced).toLowerCase() === '.png' ? 'png' : 'jpg';
    const out = `${outBase}.${ext}`;
    renameSync(join(work, produced), out);
    return out;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Gemini text with a JSON schema, through the subscription. */
export async function agyJson<T>(prompt: string, schema: object, model = process.env.AGY_TEXT_MODEL || 'gemini-4-neon-medium'): Promise<{ data: T; model: string }> {
  const bin = await agyBin();
  if (!bin) throw new Error('antigravity: agy não encontrado');
  const work = mkdtempSync(join(tmpdir(), 'agy-txt-'));
  try {
    writeFileSync(join(work, 'schema.json'), JSON.stringify(schema));
    const { stdout } = await run(bin, ['-p', prompt, '--model', model, '--json-schema', join(work, 'schema.json'), '--output-format', 'json', '--print-timeout', '300s'], {
      cwd: work,
      timeoutMs: 330_000,
    });
    const envelope = JSON.parse(stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? '{}') as { status?: string; response?: string };
    if (envelope.status !== 'SUCCESS' || !envelope.response) throw new Error(`antigravity: ${envelope.status ?? 'sem resposta'}`);
    return { data: JSON.parse(envelope.response) as T, model: `antigravity:${model}` };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
