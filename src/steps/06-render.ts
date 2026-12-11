// Step 6: assemble the MP4s with Remotion (1080x1920, 30 fps, H.264 + AAC).
// One video per article: the 45-60 s short with sound effects. No end card: the source goes in description.txt.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { STYLE, VIDEO } from '../config.js';
import { log, outDir, readJson, recordMetric, ROOT, run, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import { presetsFor } from '../lib/presets.js';
import type { Narration, Script, Visual } from '../lib/types.js';
import type { AudioClip, CaptionWord, Shot, ShotMove, VideoProps } from '../remotion/types.js';

export type Variant = { name: string; sfx: boolean };
// Default: only the short, with sound effects. The no-effects version stays available by name.
export const VARIANTS: Variant[] = [{ name: 'final', sfx: true }];
export const EXTRA_VARIANTS: Variant[] = [{ name: 'sem-efeitos', sfx: false }];

const SCENE_GAP = 0.12; // seconds of air between scenes: cut dead air
const MAX_STILL = 4; // no shot may stand still longer than this, in seconds
const LEAD = 0.08; // the picture changes a hair before the word that starts the beat

function seeded(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

const norm = (w: string) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9%]/g, '');

async function ensureSfx(dir: string): Promise<{ whoosh: string; pop: string }> {
  const whoosh = join(dir, 'whoosh.wav');
  const pop = join(dir, 'pop.wav');
  // Synthesized locally: no licensing question, no network at render time.
  if (!existsSync(whoosh))
    await run('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=0.42:amplitude=0.9',
      '-af', 'highpass=f=350,lowpass=f=5200,afade=t=in:st=0:d=0.2:curve=exp,afade=t=out:st=0.2:d=0.22:curve=exp,alimiter=limit=0.7,loudnorm=I=-20:TP=-3', '-ar', '44100', whoosh]);
  if (!existsSync(pop))
    await run('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=760:duration=0.09',
      '-af', 'asetrate=44100*1.6,aresample=44100,afade=t=out:st=0.0:d=0.09:curve=exp,volume=6,alimiter=limit=0.7', pop]);
  return { whoosh: '06-render/sfx/whoosh.wav', pop: '06-render/sfx/pop.wav' };
}

export function buildProps(slug: string, variant: Variant, sfxFiles: { whoosh: string; pop: string }): VideoProps {
  const base = outDir(slug);
  const script = readJson<Script>(join(base, '02-script', 'script.json'));
  const narration = readJson<Narration>(join(base, '04-tts', 'narration.json'));
  const visuals = new Map(readJson<Visual[]>(join(base, '05-visuals', 'visuals.json')).map((v) => [v.id, v]));
  const fps = VIDEO.fps;
  const f = (s: number) => Math.round(s * fps);
  const timing = new Map(narration.scenes.map((s) => [s.id, s]));

  const scenes = script.scenes.filter((s) => s.inShortCut !== false);
  const shots: Shot[] = [];
  const words: CaptionWord[] = [];
  const voice: AudioClip[] = [];
  const sfx: AudioClip[] = [];
  const timeline: { sceneId: string; start: number; end: number }[] = [];
  let cursor = 0;
  let lastImage: Visual | undefined;
  const moves: ShotMove[] = ['punch-in', 'pan-left', 'pull-out', 'pan-right'];

  scenes.forEach((scene, sceneIndex) => {
    const t = timing.get(scene.id);
    if (!t) throw new Error(`no narration for ${scene.id}`);
    voice.push({ src: t.audioFile, startFrame: f(cursor), volume: 1 });
    const keywordWords = new Set(scene.beats.flatMap((b) => b.keyword.split(/\s+/).map(norm)).filter((w) => w.length > 2));
    for (const w of t.words) words.push({ word: w.word, start: cursor + w.start, end: cursor + w.end, key: keywordWords.has(norm(w.word)) });
    if (variant.sfx && sceneIndex > 0) sfx.push({ src: sfxFiles.whoosh, startFrame: Math.max(0, f(cursor - 0.18)), volume: 0.35 });

    const sceneEnd = cursor + t.duration + SCENE_GAP;
    scene.beats.forEach((beat, beatIndex) => {
      const visual = visuals.get(`${scene.id}-b${beatIndex}`);
      if (visual) lastImage = visual;
      if (!lastImage) throw new Error(`no image for ${scene.id} beat ${beatIndex}`);
      const start = beatIndex === 0 ? cursor : cursor + Math.max(0, t.beatStarts[beatIndex] - LEAD);
      const end = beatIndex + 1 < scene.beats.length ? cursor + Math.max(0, t.beatStarts[beatIndex + 1] - LEAD) : sceneEnd;
      let move: ShotMove = beat.visual === 'diagram' ? 'reveal' : beat.visual === 'new' ? 'cut-in' : beat.visual === 'pan' ? (seeded(scene.id + beatIndex) > 0.5 ? 'pan-left' : 'pan-right') : beat.visual;
      // Split anything that would stand longer than MAX_STILL into a second framing.
      const parts = Math.max(1, Math.ceil((end - start) / MAX_STILL));
      for (let p = 0; p < parts; p++) {
        const s = start + ((end - start) * p) / parts;
        const e = start + ((end - start) * (p + 1)) / parts;
        const id = `${scene.id}-b${beatIndex}-${p}`;
        // The second framing of a long shot moves differently; a diagram is revealed only once, then slowly pushed in.
        if (p > 0) move = move === 'reveal' || (move as ShotMove) === 'drift' ? 'drift' : moves[(beatIndex + p) % moves.length];
        shots.push({
          id,
          startFrame: f(s),
          durationFrames: Math.max(1, f(e) - f(s)),
          image: lastImage.file,
          kind: lastImage.kind,
          move,
          focusX: 0.35 + seeded(id) * 0.3,
          focusY: 0.35 + seeded(id + 'y') * 0.2,
          keyword: p === 0 ? beat.keyword : '',
          hook: sceneIndex === 0 && beatIndex === 0,
        });
        if (variant.sfx && p === 0 && beat.keyword && (scene.role === 'hook' || scene.role === 'payoff'))
          sfx.push({ src: sfxFiles.pop, startFrame: f(s) + 3, volume: 0.3 });
      }
    });
    timeline.push({ sceneId: scene.id, start: Number(cursor.toFixed(2)), end: Number(sceneEnd.toFixed(2)) });
    cursor = sceneEnd;
  });

  // Fixed closing line after the payoff ("o link do artigo está na descrição"), over the last image.
  const closing = narration.closing;
  if (closing && lastImage) {
    voice.push({ src: closing.audioFile, startFrame: f(cursor), volume: 1 });
    for (const w of closing.words) words.push({ word: w.word, start: cursor + w.start, end: cursor + w.end, key: false });
    shots.push({ id: 'closing', startFrame: f(cursor), durationFrames: Math.max(1, f(closing.duration + VIDEO.tailSeconds)), image: lastImage.file, kind: lastImage.kind, move: 'pull-out', focusX: 0.5, focusY: 0.45, keyword: '', hook: false });
    cursor += closing.duration;
  }
  const last = shots[shots.length - 1];
  const durationInFrames = f(cursor + VIDEO.tailSeconds);
  if (last) last.durationFrames = Math.max(1, durationInFrames - last.startFrame);
  return {
    fps,
    durationInFrames,
    shots,
    words,
    voice,
    sfx,
    palette: STYLE.palette,
    timeline,
    caption: (() => {
      const { legenda } = presetsFor(slug);
      const { nome: _n, descricao: _d, ...style } = legenda;
      return style;
    })(),
  };
}

export async function render(slug: string, only?: string[]): Promise<Record<string, { file: string; seconds: number }>> {
  const base = outDir(slug);
  const dir = outDir(slug, '06-render');
  const sfxFiles = await ensureSfx(outDir(slug, '06-render', 'sfx'));
  const variants = only ? [...VARIANTS, ...EXTRA_VARIANTS].filter((v) => only.includes(v.name)) : VARIANTS;
  const results: Record<string, { file: string; seconds: number }> = {};

  const { seconds, startedAt } = await timed(async () => {
    const allProps = variants.map((v) => ({ variant: v, props: buildProps(slug, v, sfxFiles) }));
    const publicDir = join(dir, 'public');
    rmSync(publicDir, { recursive: true, force: true });
    const files = new Set(allProps.flatMap(({ props }) => [...props.voice, ...props.sfx].map((c) => c.src).concat(props.shots.map((s) => s.image))));
    for (const file of files) {
      mkdirSync(dirname(join(publicDir, file)), { recursive: true });
      copyFileSync(join(base, file), join(publicDir, file));
    }
    const serveUrl = await bundle({ entryPoint: join(ROOT, 'src', 'remotion', 'index.ts'), publicDir });
    for (const { variant, props } of allProps) {
      writeJson(join(dir, `props.${variant.name}.json`), props);
      if (variant.name === 'final') writeJson(join(dir, 'timeline.json'), props.timeline);
      const output = join(dir, variant.name === 'final' ? `${slug}.mp4` : `${slug}-${variant.name}.mp4`);
      const composition = await selectComposition({ serveUrl, id: 'Video', inputProps: props });
      await renderMedia({
        composition,
        serveUrl,
        codec: 'h264',
        crf: 19,
        audioCodec: 'aac',
        audioBitrate: '192k',
        pixelFormat: 'yuv420p',
        outputLocation: output,
        inputProps: props,
        concurrency: 8,
      });
      const duration = props.durationInFrames / props.fps;
      if (duration > VIDEO.hardMaxSeconds) throw new Error(`video too long: ${duration}s`);
      results[variant.name] = { file: output, seconds: duration };
      log('render', `${variant.name}: ${duration.toFixed(1)}s -> ${output}`);
    }
  });
  const main = results['final'] ?? Object.values(results)[0];
  if (main) {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=width,height,codec_name', '-of', 'json', main.file]);
    writeJson(join(dir, 'probe.json'), JSON.parse(stdout));
  }
  // Which presets this video used: retention metrics per preset will guide the next videos.
  const { choice } = presetsFor(slug);
  writeJson(join(base, 'manifest.json'), { slug, renderedAt: new Date().toISOString(), presets: choice, outputs: results });
  const outputsPath = join(dir, 'outputs.json');
  const previous = existsSync(outputsPath) ? readJson<Record<string, { file: string; seconds: number }>>(outputsPath) : {};
  writeJson(outputsPath, { ...previous, ...results });
  recordMetric(slug, {
    step: '06-render',
    startedAt,
    seconds,
    provider: 'Remotion (local, Chrome headless)',
    fallback: false,
    costUsd: 0,
    notes: Object.entries(results).map(([name, r]) => `${name}: ${r.seconds.toFixed(1)}s`),
  });
  return results;
}

if (isMain(import.meta.url)) await render(slugArg(), process.argv[3]?.split(','));
