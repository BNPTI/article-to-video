// Step 5: one image per "new" beat and one full-screen SVG per "diagram" beat (camera-move beats reuse the previous image).
// With GEMINI_API_KEY: every image follows the video's image preset (presets/imagem.json), Nano Banana 2, generated 3:4 and cropped to 9:16 by the renderer.
// Without it: Claude draws a flat SVG illustration (fallback).
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
import { IMAGE, PRICES, STYLE } from '../config.js';
import { claudeJson } from '../lib/claude.js';
import { loadKeys, log, outDir, pool, readJson, recordMetric, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import { imageStyleBlock, presetsFor } from '../lib/presets.js';
import { agyAvailable, agyImage } from '../lib/antigravity.js';
import { geminiImage } from '../lib/gemini.js';
import { textIn } from '../lib/ocr.js';
import { hasSeams } from '../lib/seams.js';
import type { Beat, Scene, Script, Visual } from '../lib/types.js';

const SVG_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['svg'],
  properties: { svg: { type: 'string', description: 'complete standalone SVG document' } },
} as const;

const SVG_RULES = `Output one standalone SVG: root <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="1080" height="1920">.
First child: a full-size <rect> filled with #0B1020 as background. No external references, no <image>, no <foreignObject>, no scripts, no CSS animations.
Vertical phone video safe zones: draw everything between y=260 and y=1120 and x between 80 and 940; leave y>1150 completely empty (captions and app buttons cover it).`;

function diagramPrompt(scene: Scene, beat: Beat, paleta: { fundo: string; tinta: string; destaque: string; apoio: string }): string {
  return `Draw one bold explanatory diagram as SVG for a full-screen vertical phone video (no slide look: big shapes, few words).
${SVG_RULES.replace('#0B1020', paleta.fundo)}
Palette only (the video's style preset): background ${paleta.fundo}, ink ${paleta.tinta}, highlight ${paleta.destaque}, support ${paleta.apoio}; tints of these are fine.
Typography: font-family "Inter, Helvetica, Arial, sans-serif"; labels in Brazilian Portuguese; minimum font-size 48, key numbers 120+ bold; at most 12 words in total.
Bar charts: bars proportional to the values, value written on each bar. Arrows with clear arrowheads (define a marker), stroke width 8.
Context (narration): "${scene.narration}"
What to draw: ${beat.diagramBrief}`;
}

function illustrationPrompt(beat: Beat): string {
  return `${STYLE.illustrationBrief}
${SVG_RULES}
Draw a full-frame vertical illustration: ${beat.imagePrompt}`;
}

function validateSvg(svg: string): string {
  const trimmed = svg.trim().replace(/^```(?:svg|xml)?\s*/i, '').replace(/```$/, '').trim();
  const start = trimmed.indexOf('<svg');
  if (start < 0) throw new Error('no <svg> root');
  // SMIL animations run on Chrome's clock, not Remotion's frames: strip them so every frame is deterministic.
  const clean = trimmed
    .slice(start)
    .replace(/<(animate|animateTransform|animateMotion|set)\b[^>]*\/>/gi, '')
    .replace(/<(animate|animateTransform|animateMotion|set)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const doc = new JSDOM(clean, { contentType: 'image/svg+xml' }).window.document;
  if (doc.querySelector('parsererror')) throw new Error('SVG does not parse');
  if (/<(image|script|foreignObject)\b/i.test(clean)) throw new Error('SVG uses a forbidden element');
  return clean;
}

async function claudeSvg(prompt: string): Promise<{ svg: string; usd: number; model: string }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const result = await claudeJson<{ svg: string }>({
        system: 'You are an information designer who writes hand-crafted SVG code. Return only the JSON with the SVG.',
        prompt,
        schema: SVG_SCHEMA,
      });
      return { svg: validateSvg(result.data.svg), usd: result.apiEquivalentUsd, model: result.model };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export { validateSvg };

export async function makeVisuals(slug: string, onlyIds?: string[]): Promise<Visual[]> {
  const base = outDir(slug);
  const dir = outDir(slug, '05-visuals');
  const script = readJson<Script>(join(base, '02-script', 'script.json'));
  const keys = loadKeys();
  const { imagem: preset } = presetsFor(slug);
  const indexPath = join(dir, 'visuals.json');
  const previous = new Map<string, Visual>(existsSync(indexPath) ? readJson<Visual[]>(indexPath).map((v) => [v.id, v]) : []);
  let apiEquivalentUsd = 0;
  let costUsd = 0;
  let model = '';
  let seamRetries = 0;
  let textRetries = 0;
  const ocrEngines = new Set<string>();
  let agyGenerations = 0;
  let agyFailures = 0;
  const useAgy = IMAGE.provider === 'antigravity' && (await agyAvailable());
  const canPaint = Boolean(keys.gemini) || useAgy;

  const jobs = script.scenes.filter((scene) => scene.inShortCut !== false).flatMap((scene) =>
    scene.beats.map((beat, index) => ({ scene, beat, index })).filter(({ beat }) => beat.visual === 'new' || beat.visual === 'diagram'),
  );

  const { value, seconds, startedAt } = await timed(() =>
    pool(jobs, useAgy ? IMAGE.antigravityConcurrency : 4, async ({ scene, beat, index }): Promise<Visual> => {
      const id = `${scene.id}-b${index}`;
      const style = canPaint ? `${preset.id}:${preset.prompt}` : STYLE.illustrationBrief;
      // Reuse a visual only when its brief and the style did not change (lets a review redo only what it names).
      const hash = createHash('sha1').update(JSON.stringify([beat.visual, beat.imagePrompt, beat.diagramBrief, style])).digest('hex').slice(0, 12);
      const cached = previous.get(id);
      if (cached && cached.hash === hash && !onlyIds?.includes(id) && existsSync(join(base, cached.file))) {
        if (cached.kind !== 'photo' || cached.qa || !(await hasSeams(join(base, cached.file)))) return cached;
      }

      if (beat.visual === 'diagram') {
        const { svg, usd, model: m } = await claudeSvg(diagramPrompt(scene, beat, preset.paleta));
        apiEquivalentUsd += usd;
        model = m;
        writeFileSync(join(dir, `${id}.svg`), svg);
        return { id, sceneId: scene.id, beat: index, kind: 'diagram', file: `05-visuals/${id}.svg`, provider: 'claude -p (SVG)', fallback: false, hash };
      }
      if (canPaint) {
        const prompt = `${imageStyleBlock(preset)}
Every image shows the scene's idea through ONE clear visual metaphor. Anonymous people only (back, hands, silhouettes or out of focus), no identifiable faces, no celebrities, no robots or mascots.

ONE single continuous image that fills the entire 3:4 portrait frame from the top edge to the bottom edge: no borders, no frames, no split screen, no collage, no inset or picture-in-picture, no repeated or mirrored bands.
Vertical full-frame image for a phone video. Keep the main subject in the middle band of the frame; the top 12% and bottom 25% will be partly covered by text, so keep them calm (sky, floor, wall, simple background).
Scene: ${beat.imagePrompt}
Absolutely no text, letters, numbers, labels, logos or watermarks.`;
        let file = '';
        let qa: 'ok' | 'flagged' = 'flagged';
        for (let attempt = 1; attempt <= 4; attempt++) {
          try {
            // 3:4 from the start: at 9:16 the model often pastes a landscape picture inside the frame (hard or
            // blurred bands the detector can miss). The renderer crops 3:4 to 9:16 and pans across it.
            let viaAgy = false;
            if (useAgy) {
              try {
                file = await agyImage(prompt, join(dir, id), '3:4');
                agyGenerations++;
                viaAgy = true;
              } catch (error) {
                agyFailures++;
                log('visuals', `${id}: Antigravity falhou (${(error as Error).message.slice(0, 160)})${keys.gemini ? '; usando a API Gemini' : ''}`);
                if (!keys.gemini) throw error;
              }
            }
            if (!viaAgy) {
              file = await geminiImage(keys.gemini!, prompt, join(dir, id), '3:4');
              costUsd += PRICES.geminiImagePerImage;
            }
            const ocr = await textIn(file);
            costUsd += ocr.costUsd;
            ocrEngines.add(ocr.engine);
            if (ocr.words.length) {
              textRetries++;
              continue; // painted text ("Split in youd eddflow."): regenerate
            }
            if (!(await hasSeams(file))) {
              qa = 'ok';
              break;
            }
            seamRetries++;
          } catch (error) {
            if (attempt === 4 && !file) throw error;
          }
        }
        return { id, sceneId: scene.id, beat: index, kind: 'photo', file: `05-visuals/${file.split('/').pop()}`, provider: useAgy ? 'Antigravity (assinatura Google AI)' : `Gemini ${IMAGE.geminiModel} (API)`, fallback: false, hash, qa };
      }
      const { svg, usd, model: m } = await claudeSvg(illustrationPrompt(beat));
      apiEquivalentUsd += usd;
      model = m;
      writeFileSync(join(dir, `${id}.svg`), svg);
      return { id, sceneId: scene.id, beat: index, kind: 'illustration', file: `05-visuals/${id}.svg`, provider: 'claude -p (ilustração SVG)', fallback: true, hash };
    }),
  );
  writeJson(indexPath, value);

  // Contact sheet for quick human review (sharp renders the SVGs too).
  const thumbs: Buffer[] = [];
  for (const visual of value) {
    const buffer = await sharp(join(base, visual.file)).resize(216, 384, { fit: 'cover' }).png().toBuffer().catch(() => undefined);
    if (buffer) thumbs.push(buffer);
  }
  if (thumbs.length) {
    const cols = Math.min(7, thumbs.length);
    const rows = Math.ceil(thumbs.length / cols);
    await sharp({ create: { width: cols * 228, height: rows * 396, channels: 3, background: '#0B1020' } })
      .composite(thumbs.map((input, i) => ({ input, left: (i % cols) * 228 + 6, top: Math.floor(i / cols) * 396 + 6 })))
      .png()
      .toFile(join(dir, 'contact-sheet.png'));
  }

  const photos = value.filter((v) => v.kind !== 'diagram');
  const generatedNow = costUsd / PRICES.geminiImagePerImage + agyGenerations;
  const spentNow = costUsd;
  // costUsd stays what this run was charged; the value of cached images is only noted.
  const cachedValue = keys.gemini ? photos.filter((v) => v.kind === 'photo').length * PRICES.geminiImagePerImage - spentNow : 0;
  const notes = [
    `${photos.length} imagens, ${value.length - photos.length} diagramas SVG (${Math.round(generatedNow)} gerações nesta rodada; ${cachedValue > 0.001 ? `imagens reaproveitadas do cache valem ~US$ ${cachedValue.toFixed(2)}, já pagas antes` : 'nada veio do cache'})`,
    `${seamRetries} imagem(ns) refeita(s) por defeito de faixa/colagem detectado automaticamente`,
    `${textRetries} imagem(ns) refeita(s) por texto pintado na imagem (OCR: ${[...ocrEngines].join(', ') || 'não rodou'})`,
    `provedor de imagem: ${useAgy ? `Antigravity (assinatura): ${agyGenerations} geração(ões) sem custo de API, ${agyFailures} falha(s) caíram na API` : 'API Gemini'}`,
  ];
  if (photos.some((v) => v.fallback)) notes.unshift('FALLBACK: GEMINI_API_KEY ausente; imagens desenhadas pelo Claude como SVG.');
  recordMetric(slug, {
    step: '05-visuals',
    startedAt,
    seconds,
    provider: canPaint ? `${useAgy ? 'Antigravity/Nano Banana (assinatura)' : `Gemini ${IMAGE.geminiModel} (API)`} (preset ${preset.id}) + claude -p (diagramas)` : `claude -p (${model || 'claude'}, SVG)`,
    fallback: photos.some((v) => v.fallback),
    costUsd,
    apiEquivalentUsd,
    notes,
  });
  log('visuals', `${value.length} visuals in ${seconds.toFixed(0)}s`);
  return value;
}

if (isMain(import.meta.url)) {
  const only = process.argv[3]?.split(',');
  await makeVisuals(slugArg(), only);
}
