// Brazilian pronunciation of English terms and acronyms (presets/glossario-ptbr.json, "pronuncia").
// Captions and on-screen text keep the normal spelling (LGTM); the TTS gets the spoken form ("lúks gud tu mi").
// The mapping is word-exact, so caption timings come straight from the spoken audio.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './common.js';
import type { Script } from './types.js';

export type Pronuncia = { termo: string; fala: string; avaliacao: string; confianca: 'alta' | 'media' | 'baixa' };

let cache: Pronuncia[] | undefined;
export const resetPronuncias = () => {
  cache = undefined;
};
export function pronuncias(): Pronuncia[] {
  if (!cache) {
    const g = JSON.parse(readFileSync(join(ROOT, 'presets', 'glossario-ptbr.json'), 'utf8')) as { pronuncia?: Pronuncia[] };
    // Longest terms first, so "Claude Code" wins over "Claude" and "pull requests" over "pull request".
    cache = [...(g.pronuncia ?? [])].sort((a, b) => b.termo.split(/\s+/).length - a.termo.split(/\s+/).length || b.termo.length - a.termo.length);
  }
  return cache;
}

const core = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const isAcronym = (t: string) => /^[A-Z]{2,}s?$/.test(t);
const same = (word: string, term: string) => (isAcronym(term) ? core(word) === term : core(word).toLowerCase() === term.toLowerCase());

export type Segment = { display: string[]; spoken: string[]; term?: Pronuncia };

export function segments(text: string): Segment[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: Segment[] = [];
  for (let i = 0; i < words.length; ) {
    const hit = pronuncias().find((p) => {
      const parts = p.termo.split(/\s+/);
      return parts.every((part, k) => words[i + k] !== undefined && same(words[i + k], part));
    });
    if (!hit) {
      out.push({ display: [words[i]], spoken: [words[i]] });
      i++;
      continue;
    }
    const n = hit.termo.split(/\s+/).length;
    const display = words.slice(i, i + n);
    const first = display[0];
    const last = display[display.length - 1];
    const lead = first.match(/^[^\p{L}\p{N}]+/u)?.[0] ?? '';
    const trail = last.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? '';
    const spoken = hit.fala.split(/\s+/);
    spoken[0] = lead + spoken[0];
    spoken[spoken.length - 1] += trail;
    out.push({ display, spoken, term: hit });
    i += n;
  }
  return out;
}

export const spokenText = (text: string) => segments(text).flatMap((s) => s.spoken).join(' ');

// For the reviewer: LGTM [fala: "lúks gud tu mi"]; low confidence is marked as a doubt.
export function annotate(text: string): string {
  return segments(text)
    .map((s) => {
      if (!s.term) return s.display.join(' ');
      const shown = s.display.join(' ');
      const trail = shown.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? '';
      const body = trail ? shown.slice(0, -trail.length) : shown;
      return `${body} [fala: "${s.term.fala}"${s.term.confianca === 'baixa' ? ', DÚVIDA' : ''}]${trail}`;
    })
    .join(' ');
}

export const stripAnnotations = (text: string) => text.replace(/\s*\[fala: [^\]]*\]/g, '');

export type TermUse = { termo: string; fala: string; confianca: Pronuncia['confianca'] | 'desconhecida'; avaliacao: string; cenas: string[] };

// Terms with a special pronunciation used in the script, plus acronyms missing from the glossary (doubts).
export function termsIn(script: Script): TermUse[] {
  const uses = new Map<string, TermUse>();
  for (const scene of script.scenes) {
    const texts = scene.beats.flatMap((b) => [b.text, b.keyword]).filter(Boolean);
    for (const text of texts) {
      for (const seg of segments(text)) {
        if (seg.term) {
          const u = uses.get(seg.term.termo) ?? { termo: seg.term.termo, fala: seg.term.fala, confianca: seg.term.confianca, avaliacao: seg.term.avaliacao, cenas: [] };
          if (!u.cenas.includes(scene.id)) u.cenas.push(scene.id);
          uses.set(seg.term.termo, u);
        } else {
          const w = core(seg.display[0]);
          if (isAcronym(w) && !['IA', 'IAs', 'EUA'].includes(w)) {
            const u = uses.get(w) ?? { termo: w, fala: w, confianca: 'desconhecida' as const, avaliacao: 'sigla fora do glossário: a voz decide como falar; ouça a amostra', cenas: [] };
            if (!u.cenas.includes(scene.id)) u.cenas.push(scene.id);
            uses.set(w, u);
          }
        }
      }
    }
  }
  return [...uses.values()];
}

export const termSlug = (term: string) =>
  term.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// The reviewer's spoken form wins: it goes into the glossary (version bumped) and becomes high confidence.
export function setPronuncia(term: string, spoken: string, by: string): void {
  const path = join(ROOT, 'presets', 'glossario-ptbr.json');
  const g = JSON.parse(readFileSync(path, 'utf8')) as { version: number; updated: string; pronuncia: Pronuncia[] };
  const avaliacao = `forma falada definida por ${by} em ${new Date().toISOString().slice(0, 10)}`;
  const hit = g.pronuncia.find((p) => p.termo.toLowerCase() === term.toLowerCase());
  if (hit) Object.assign(hit, { fala: spoken, confianca: 'alta', avaliacao });
  else g.pronuncia.push({ termo: term, fala: spoken, confianca: 'alta', avaliacao });
  g.version += 1;
  g.updated = new Date().toISOString().slice(0, 10);
  writeFileSync(path, JSON.stringify(g, null, 2) + '\n');
  resetPronuncias();
}
