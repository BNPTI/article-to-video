// Generates the static preview of each style preset ONCE (same neutral theme), for the catalog in the GUI.
// Image presets: one Nano Banana image each. Caption presets: a Remotion still over the same image (free).
// Existing previews are kept; pass --force <id,...> to redo some.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';
import sharp from 'sharp';
import { PRICES, STYLE } from '../config.js';
import { loadKeys, log, readJson, ROOT, writeJson } from '../lib/common.js';
import { captionCatalog, imageCatalog, imageStyleBlock } from '../lib/presets.js';
import type { VideoProps } from '../remotion/types.js';
import { geminiImage } from '../lib/gemini.js';
import { hasSeams } from '../lib/seams.js';

const DIR = join(ROOT, 'presets', 'previews');
const forceAt = process.argv.indexOf('--force');
const force = forceAt >= 0 ? (process.argv[forceAt + 1] ?? '').split(',').filter(Boolean) : [];
mkdirSync(DIR, { recursive: true });
const manifestPath = join(DIR, 'manifest.json');
const manifest: { generated: Record<string, { at: string; attempts: number; costUsd: number; catalogVersion: number }>; totalCostUsd: number } = existsSync(manifestPath)
  ? readJson(manifestPath)
  : { generated: {}, totalCostUsd: 0 };

const keys = loadKeys();
if (!keys.gemini) throw new Error('GEMINI_API_KEY is required for image previews');
const img = imageCatalog();
for (const preset of img.presets) {
  const out = join(DIR, `imagem-${preset.id}.jpg`);
  if (existsSync(out) && !force.includes(preset.id)) continue;
  const prompt = `${imageStyleBlock(preset)}

ONE single continuous image that fills the entire vertical 9:16 frame from edge to edge: no borders, no collage, no inset.
Scene (neutral preview theme): ${img.previewTheme}
Anonymous person seen from behind or in profile. Absolutely no text, letters, numbers, logos or watermarks.`;
  let attempts = 0;
  let raw = '';
  for (; attempts < 3; ) {
    attempts++;
    raw = await geminiImage(keys.gemini, prompt, join(tmpdir(), `preview-${preset.id}`), attempts <= 2 ? '9:16' : '3:4');
    if (!(await hasSeams(raw))) break;
  }
  // Store a phone-sized copy: enough for the catalog, small in git.
  await sharp(raw).resize(540, 960, { fit: 'cover' }).jpeg({ quality: 82 }).toFile(out);
  const cost = attempts * PRICES.geminiImagePerImage;
  manifest.generated[`imagem-${preset.id}`] = { at: new Date().toISOString(), attempts, costUsd: cost, catalogVersion: img.version };
  manifest.totalCostUsd += cost;
  writeJson(manifestPath, manifest);
  log('previews', `imagem ${preset.id}: ${attempts} tentativa(s)`);
}

// Caption previews: a still of the real composition, same background for all, so only the text style changes.
const cap = captionCatalog();
const background = join(DIR, `imagem-${img.padrao}.jpg`);
const pub = join(tmpdir(), 'preset-preview-public');
rmSync(pub, { recursive: true, force: true });
mkdirSync(pub, { recursive: true });
copyFileSync(background, join(pub, 'bg.jpg'));
const serveUrl = await bundle({ entryPoint: join(ROOT, 'src', 'remotion', 'index.ts'), publicDir: pub });
for (const preset of cap.presets) {
  const out = join(DIR, `legenda-${preset.id}.jpg`);
  if (existsSync(out) && !force.includes(preset.id)) continue;
  const { nome: _n, descricao: _d, ...caption } = preset;
  const words = ['Engenheiros', 'da', 'Anthropic', 'mediram'].map((word, i) => ({ word, start: 0.2 + i * 0.25, end: 0.42 + i * 0.25, key: word === 'Anthropic' }));
  const props: VideoProps = {
    fps: 30,
    durationInFrames: 60,
    shots: [{ id: 'p', startFrame: 0, durationFrames: 60, image: 'bg.jpg', kind: 'photo', move: 'drift', focusX: 0.5, focusY: 0.45, keyword: 'menos regras', hook: false }],
    words,
    voice: [],
    sfx: [],
    palette: STYLE.palette,
    caption,
  };
  const composition = await selectComposition({ serveUrl, id: 'Video', inputProps: props });
  const png = join(tmpdir(), `legenda-${preset.id}.png`);
  await renderStill({ composition, serveUrl, inputProps: props, frame: 28, output: png, scale: 0.5 });
  await sharp(png).jpeg({ quality: 82 }).toFile(out);
  manifest.generated[`legenda-${preset.id}`] = { at: new Date().toISOString(), attempts: 1, costUsd: 0, catalogVersion: cap.version };
  writeJson(manifestPath, manifest);
  log('previews', `legenda ${preset.id}`);
}
log('previews', `custo total acumulado das prévias: US$ ${manifest.totalCostUsd.toFixed(2)}`);
