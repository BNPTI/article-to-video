// Text the reviewer wrote or explicitly asked for: kept verbatim by every rewrite (script revise, fact-check fix,
// language review). Stored in out/<slug>/locked.json; checked after each script phase.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { outDir, readJson, writeJson } from './common.js';
import type { Script } from './types.js';

export type Lock = { sceneId: string; text: string; origem: string };

const path = (slug: string) => join(outDir(slug), 'locked.json');

export function locksFor(slug: string): Lock[] {
  return existsSync(path(slug)) ? readJson<Lock[]>(path(slug)) : [];
}

export function addLock(slug: string, lock: Lock): void {
  const locks = locksFor(slug).filter((l) => !(l.sceneId === lock.sceneId && l.text === lock.text));
  writeJson(path(slug), [...locks, lock]);
}

export function locksPrompt(slug: string): string {
  const locks = locksFor(slug);
  if (!locks.length) return '';
  return `\nTrechos travados pelo revisor (o revisor humano escreveu ou pediu estas palavras): mantenha cada um LITERALMENTE na cena indicada, mesmo que você ou a checagem prefiram outra forma:\n${locks.map((l) => `- ${l.sceneId}: "${l.text}"`).join('\n')}\n`;
}

const norm = (t: string) => t.toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();

export function missingLocks(slug: string, script: Script): Lock[] {
  return locksFor(slug).filter((l) => {
    const scene = script.scenes.find((s) => s.id === l.sceneId);
    return !scene || !norm(scene.narration).includes(norm(l.text).replace(/[.!?]$/, ''));
  });
}
