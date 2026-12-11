// Step 4: narration with word timestamps for captions, through ElevenLabs (with-timestamps).
// The text sent to the voice is the spoken form from the pronunciation glossary (LGTM -> "lúks gud tu mi");
// captions keep the script text, mapped word by word. Unchanged scenes reuse their audio (cache by text + voice).
// With TTS_GEMINI_SAMPLE=1 and GEMINI_API_KEY, also writes a short Gemini TTS sample to compare voices.
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES, TTS, VIDEO } from '../config.js';
import { alignWords, wordsFromCharacters } from '../lib/align.js';
import { segments, spokenText } from '../lib/pronuncia.js';
import { loadKeys, log, outDir, pool, readJson, recordMetric, run, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import type { Narration, SceneTiming, Script, WordTiming } from '../lib/types.js';

async function probeSeconds(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return Number(stdout.trim());
}

async function elevenLabsScene(apiKey: string, text: string, wavPath: string, voiceId: string = TTS.elevenLabsVoiceId): Promise<WordTiming[]> {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      text,
      model_id: TTS.elevenLabsModel,
      voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: TTS.elevenLabsSpeed },
    }),
  });
  if (!response.ok) throw new Error(`ElevenLabs HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = (await response.json()) as {
    audio_base64: string;
    alignment: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
  };
  const mp3 = wavPath.replace(/\.wav$/, '.mp3');
  writeFileSync(mp3, Buffer.from(data.audio_base64, 'base64'));
  await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp3, '-ar', '44100', '-ac', '1', wavPath]);
  const a = data.alignment;
  return wordsFromCharacters(a.characters, a.character_start_times_seconds, a.character_end_times_seconds);
}

async function geminiSample(apiKey: string, text: string, wavPath: string): Promise<string> {
  let lastError = '';
  for (const model of TTS.geminiTtsModels) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Leia com voz clara e didática, em português do Brasil: ${text}` }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS.geminiVoice } } },
        },
      }),
    });
    if (!response.ok) {
      lastError = `${model} HTTP ${response.status}`;
      continue;
    }
    const data = (await response.json()) as { candidates?: { content?: { parts?: { inlineData?: { data: string; mimeType: string } }[] } }[] };
    const audio = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
    if (!audio) {
      lastError = `${model} returned no audio`;
      continue;
    }
    const bytes = Buffer.from(audio.data, 'base64');
    if (/wav/i.test(audio.mimeType)) {
      const tmp = wavPath.replace(/\.wav$/, '.raw.wav');
      writeFileSync(tmp, bytes);
      await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', tmp, '-ar', '44100', '-ac', '1', wavPath]);
    } else {
      const rate = audio.mimeType.match(/rate=(\d+)/)?.[1] ?? '24000';
      const raw = wavPath.replace(/\.wav$/, '.pcm');
      writeFileSync(raw, bytes);
      // Gemini sends little-endian PCM even when labelled L16.
      await run('ffmpeg', ['-loglevel', 'error', '-y', '-f', 's16le', '-ar', rate, '-ac', '1', '-i', raw, '-ar', '44100', wavPath]);
    }
    return model;
  }
  throw new Error(lastError);
}

// Beat start times: the first word of each beat, mapped through the aligned word list.
function beatStarts(beats: { text: string }[], words: WordTiming[]): number[] {
  const starts: number[] = [];
  let index = 0;
  for (const beat of beats) {
    starts.push(words[Math.min(index, words.length - 1)]?.start ?? 0);
    index += beat.text.trim().split(/\s+/).filter(Boolean).length;
  }
  starts[0] = 0;
  return starts;
}

// Synthesizes one text into a trimmed, loudness-normalized wav with word timings relative to its start.
// Spoken timings -> caption (display) timings, through the exact word mapping of the pronunciation glossary.
function displayTimings(text: string, spoken: WordTiming[], duration: number): WordTiming[] {
  const segs = segments(text);
  if (segs.reduce((n, s) => n + s.spoken.length, 0) !== spoken.length) return alignWords(text, spoken, 0, duration);
  const out: WordTiming[] = [];
  let k = 0;
  for (const seg of segs) {
    const part = spoken.slice(k, k + seg.spoken.length);
    k += seg.spoken.length;
    const start = part[0].start;
    const end = part[part.length - 1].end;
    const step = (end - start) / seg.display.length;
    seg.display.forEach((word, i) => out.push({ word, start: start + step * i, end: start + step * (i + 1) }));
  }
  return out;
}

async function speak(text: string, name: string, dir: string, apiKey: string): Promise<{ audioFile: string; duration: number; words: WordTiming[] }> {
  const raw = join(dir, `${name}.raw.wav`);
  const spokenForm = spokenText(text); // LGTM -> "lúks gud tu mi": the voice says it the Brazilian way
  const words = await elevenLabsScene(apiKey, spokenForm, raw);
  // Trim leading/trailing silence (dead air) and normalize loudness for phone speakers.
  const wav = join(dir, `${name}.wav`);
  const lead = Math.max(0, (words[0]?.start ?? 0) - 0.05);
  await run('ffmpeg', ['-loglevel', 'error', '-y', '-ss', lead.toFixed(3), '-i', raw, '-af', 'areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-15:TP=-1.5:LRA=7', '-ar', '44100', '-ac', '1', wav]);
  const duration = await probeSeconds(wav);
  const shifted = words.map((w) => ({ ...w, start: Math.max(0, w.start - lead), end: Math.max(0, w.end - lead) }));
  return { audioFile: `04-tts/${name}.wav`, duration, words: displayTimings(text, shifted, duration) };
}

export async function narrate(slug: string): Promise<Narration> {
  const base = outDir(slug);
  const dir = outDir(slug, '04-tts');
  const script = readJson<Script>(join(base, '02-script', 'script.json'));
  const keys = loadKeys();
  if (!keys.elevenLabs) throw new Error('ELEVENLABS_API_KEY ausente no .env: a narração precisa do ElevenLabs (veja docs/setup.md)');
  const apiKey = keys.elevenLabs;
  const notes: string[] = [];
  let costUsd = 0;
  let chars = 0;
  const voiceKey = `eleven:${TTS.elevenLabsVoiceId}:${TTS.elevenLabsModel}:${TTS.elevenLabsSpeed}`;
  const hashOf = (text: string) => createHash('sha1').update(`${voiceKey}|${spokenText(text)}`).digest('hex').slice(0, 12);
  const previousPath = join(dir, 'narration.json');
  const previous = existsSync(previousPath) ? readJson<Narration>(previousPath) : undefined;
  const cachedScenes = new Map((previous?.scenes ?? []).map((s) => [s.id, s]));
  let reused = 0;

  const { value, seconds, startedAt } = await timed(async () => {
    // Legacy scripts may mark scenes out of the short; only the scenes in the video are voiced.
    const sceneList = script.scenes.filter((s) => s.inShortCut !== false);
    const scenes = await pool(sceneList, 3, async (scene): Promise<SceneTiming> => {
      const hash = hashOf(scene.narration);
      const cached = cachedScenes.get(scene.id);
      if (cached?.hash === hash && existsSync(join(base, cached.audioFile))) {
        reused++;
        return cached;
      }
      const spoken = await speak(scene.narration, scene.id, dir, apiKey);
      chars += spokenText(scene.narration).length;
      return { id: scene.id, ...spoken, beatStarts: beatStarts(scene.beats, spoken.words), hash };
    });

    // Fixed closing line after the payoff: the source goes in the description, no extra screen.
    const closingText = VIDEO.closingLine;
    let closing = previous?.closing;
    if (!closing || closing.hash !== hashOf(closingText) || !existsSync(join(base, closing.audioFile))) {
      closing = { text: closingText, ...(await speak(closingText, 'closing', dir, apiKey)), hash: hashOf(closingText) };
      chars += spokenText(closingText).length;
    } else reused++;

    const narration: Narration = {
      provider: `ElevenLabs ${TTS.elevenLabsModel} (voz ${TTS.elevenLabsVoiceName}, ${TTS.elevenLabsSpeed}x)`,
      fallback: false,
      totalSeconds: scenes.reduce((n, s) => n + s.duration, 0) + (closing?.duration ?? 0),
      scenes,
      closing,
    };
    writeJson(join(dir, 'narration.json'), narration);
    if (reused) notes.push(`${reused} trecho(s) reaproveitado(s) do cache de voz`);

    costUsd += (chars / 1000) * PRICES.elevenLabsPer1kChars;
    notes.push(`ElevenLabs: ${chars} caracteres (créditos) sintetizados nesta rodada`);
    const sample = script.scenes.slice(0, 2).map((s) => s.narration).join(' ');
    if (process.env.TTS_GEMINI_SAMPLE === '1' && keys.gemini) {
      try {
        const model = await geminiSample(keys.gemini, sample, join(dir, 'sample-gemini.wav'));
        costUsd += (sample.length / 1000) * PRICES.geminiTtsPer1kChars;
        notes.push(`Amostra Gemini TTS (${model}, voz ${TTS.geminiVoice}) em 04-tts/sample-gemini.wav`);
      } catch (error) {
        notes.push(`Amostra Gemini TTS falhou: ${(error as Error).message}`);
      }
    }
    return narration;
  });

  recordMetric(slug, { step: '04-tts', startedAt, seconds, provider: value.provider, fallback: value.fallback, costUsd, notes });
  log('tts', `${value.provider}: ${value.totalSeconds.toFixed(1)}s of speech`);
  return value;
}

if (isMain(import.meta.url)) await narrate(slugArg());
