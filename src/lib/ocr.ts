// Text detection in generated images. Presets forbid letters, but image models still paint fake words now and
// then; an image with legible text is regenerated.
// - macOS: Apple Vision (tools/ocr.swift, compiled once into .cache/ocr with swiftc from the Xcode tools). Free.
// - Elsewhere (or without swiftc): a small Gemini vision call (~US$ 0.0005 per image).
// - Without both: no check (the report says so).
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES } from '../config.js';
import { loadKeys, ROOT, run } from './common.js';
import { geminiTextIn } from './gemini.js';

const BIN = join(ROOT, '.cache', 'ocr');
let vision: boolean | undefined;

async function visionAvailable(): Promise<boolean> {
  if (vision !== undefined) return vision;
  if (process.platform !== 'darwin') return (vision = false);
  if (existsSync(BIN)) return (vision = true);
  mkdirSync(join(ROOT, '.cache'), { recursive: true });
  const { code } = await run('swiftc', ['-O', join(ROOT, 'tools', 'ocr.swift'), '-o', BIN], { allowFail: true }).catch(() => ({ code: 1 }));
  return (vision = code === 0 && existsSync(BIN));
}

export type OcrResult = { words: string[]; engine: 'apple-vision' | 'gemini' | 'nenhum'; costUsd: number };

export async function ocrEngine(): Promise<OcrResult['engine']> {
  if (await visionAvailable()) return 'apple-vision';
  return loadKeys().gemini ? 'gemini' : 'nenhum';
}

export async function textIn(file: string): Promise<OcrResult> {
  if (await visionAvailable()) {
    const { stdout } = await run(BIN, [file], { allowFail: true });
    const words = stdout
      .split('\n')
      .map((l) => l.split('\t'))
      .filter(([conf, text]) => text && Number(conf) >= 0.5 && (text.match(/\p{L}/gu)?.length ?? 0) >= 4)
      .map(([, text]) => text);
    return { words, engine: 'apple-vision', costUsd: 0 };
  }
  const key = loadKeys().gemini;
  if (!key) return { words: [], engine: 'nenhum', costUsd: 0 };
  try {
    return { words: await geminiTextIn(key, file), engine: 'gemini', costUsd: PRICES.geminiOcrCheck };
  } catch {
    return { words: [], engine: 'gemini', costUsd: PRICES.geminiOcrCheck };
  }
}
