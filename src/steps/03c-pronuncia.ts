// Step 3c: how every English term and acronym will be spoken, for the reviewer to check before any audio is paid.
// - 03-factcheck/pronuncia.json: terms, spoken form, confidence, scenes. The local GUI shows each as a chip in the
//   script gate, with a play button; the reviewer marks it ok or "alterar" with a new spoken form, which updates
//   the glossary for every next video.
// - 04-tts/pronuncia/<term>.mp3: a short ElevenLabs sample (cents) for every term that is not high confidence,
//   so the doubts can be heard on the chip.
// - 02-script/script.annotated.json: the narration annotated ("LGTM [fala: ...]"), for reading outside the GUI.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES, TTS } from '../config.js';
import { loadKeys, log, outDir, readJson, recordMetric, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import { annotate, spokenText, termSlug, termsIn, type TermUse } from '../lib/pronuncia.js';
import type { Script } from '../lib/types.js';

export type PronunciationReport = { terms: (TermUse & { audioFile?: string })[]; doubts: TermUse[] };

async function sample(apiKey: string, text: string, file: string): Promise<void> {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${TTS.elevenLabsVoiceId}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({ text, model_id: TTS.elevenLabsModel, voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: TTS.elevenLabsSpeed } }),
  });
  if (!response.ok) throw new Error(`ElevenLabs HTTP ${response.status}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

export async function reviewPronunciation(slug: string): Promise<PronunciationReport> {
  const base = outDir(slug);
  const script = readJson<Script>(join(base, '02-script', 'script.json'));
  const keys = loadKeys();
  let costUsd = 0;

  const { value, seconds, startedAt } = await timed(async () => {
    // Annotated copy, for reading the script outside the GUI.
    const annotated: Script = JSON.parse(JSON.stringify(script));
    for (const scene of annotated.scenes) {
      for (const beat of scene.beats) beat.text = annotate(beat.text);
      scene.narration = scene.beats.map((b) => b.text).join(' ');
    }
    writeJson(join(base, '02-script', 'script.annotated.json'), annotated);

    const terms: PronunciationReport['terms'] = termsIn(script);
    const doubts = terms.filter((t) => t.confianca === 'baixa' || t.confianca === 'desconhecida');
    const dir = join(base, '04-tts', 'pronuncia');
    rmSync(dir, { recursive: true, force: true });
    if (keys.elevenLabs) {
      mkdirSync(dir, { recursive: true });
      for (const t of terms.filter((x) => x.confianca !== 'alta')) {
        const spoken = t.confianca === 'desconhecida' ? t.termo : spokenText(t.termo);
        const phrase = `No vídeo, eu falo assim: ${spoken}.`;
        const file = join(dir, `${termSlug(t.termo)}.mp3`);
        await sample(keys.elevenLabs, phrase, file);
        costUsd += (phrase.length / 1000) * PRICES.elevenLabsPer1kChars;
        t.audioFile = `04-tts/pronuncia/${termSlug(t.termo)}.mp3`; // relative to out/<slug>: the GUI serves it
      }
    }
    const report: PronunciationReport = { terms, doubts };
    writeJson(join(base, '03-factcheck', 'pronuncia.json'), report);
    return report;
  });

  recordMetric(slug, {
    step: '03c-pronuncia',
    startedAt,
    seconds,
    provider: 'glossário + ElevenLabs (amostras dos termos em dúvida)',
    fallback: false,
    costUsd,
    notes: [`${value.terms.length} termo(s) com pronúncia especial, ${value.doubts.length} em dúvida, ${value.terms.filter((t) => t.audioFile).length} amostra(s) de áudio`],
  });
  log('pronuncia', `${value.terms.length} term(s), ${value.doubts.length} doubt(s), ${value.terms.filter((t) => t.audioFile).length} sample(s)`);
  return value;
}

export function pronunciationNote(slug: string): string | undefined {
  const path = join(outDir(slug), '03-factcheck', 'pronuncia.json');
  if (!existsSync(path)) return undefined;
  const r = JSON.parse(readFileSync(path, 'utf8')) as PronunciationReport;
  if (!r.doubts.length) return undefined;
  return `Pronúncia em dúvida: ${r.doubts.map((d) => `${d.termo} ("${d.fala}")`).join(', ')}; ouça no chip e marque ok ou alterar.`;
}

if (isMain(import.meta.url)) await reviewPronunciation(slugArg());
