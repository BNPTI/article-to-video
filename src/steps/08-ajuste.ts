// Step 8 (only after "ajustes" at the final review): Claude applies the reviewer's comments to the script, touching
// only what they ask for. Scenes without a comment stay byte-for-byte the same when there is no general comment,
// so voice and images come from the cache and only what changed is paid again.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { claudeJson } from '../lib/claude.js';
import { log, outDir, readJson, recordMetric, timed, writeJson } from '../lib/common.js';
import { locksPrompt } from '../lib/locks.js';
import type { GateDecision } from '../lib/state.js';
import { withNarration, type Script } from '../lib/types.js';
import { SCRIPT_SCHEMA, scriptSystemPrompt } from './02-script.js';

export async function applyComments(slug: string, decision: GateDecision): Promise<string[]> {
  const base = outDir(slug);
  const path = join(base, '02-script', 'script.json');
  const original = readJson<Script>(path);
  const article = readFileSync(join(base, '01-ingest', 'article.md'), 'utf8');
  const sceneComments = (decision.scenes ?? []).filter((s) => s.comment?.trim());
  const general = decision.comment?.trim() ?? '';
  if (!general && !sceneComments.length) return [];

  const { value, seconds, startedAt } = await timed(() =>
    claudeJson<Script>({
      system: `${scriptSystemPrompt()}

Agora você não escreve do zero: aplica comentários do revisor humano a um roteiro já aprovado e já gravado. Mude SÓ o que os comentários pedem; tudo o mais fica idêntico (cenas, beats, ids, visuais, hooks, pontoFocal). Um comentário sobre a imagem muda o imagePrompt do beat; um comentário sobre o texto muda o text ou o keyword. Não acrescente fato que o artigo não sustenta.`,
      prompt: `<artigo>\n${article}\n</artigo>\n\n<roteiro>\n${JSON.stringify(original, null, 2)}\n</roteiro>\n\n<comentarios>\n${general ? `Geral: ${general}\n` : ''}${sceneComments.map((s) => `${s.sceneId}: ${s.comment}`).join('\n')}\n</comentarios>${locksPrompt(slug)}\n\nDevolva o roteiro completo com os ajustes.`,
      schema: SCRIPT_SCHEMA,
    }),
  );

  // Guard: without a general comment, only the commented scenes may change.
  const allowed = new Set(sceneComments.map((s) => s.sceneId));
  const revised: Script = JSON.parse(JSON.stringify(original));
  revised.scenes = original.scenes.map((scene) => {
    const r = value.data.scenes.find((s) => s.id === scene.id);
    if (!r || (!general && !allowed.has(scene.id))) return scene;
    return { ...scene, beats: r.beats, claims: r.claims };
  });
  if (general) {
    revised.description = value.data.description;
    revised.videoTitle = value.data.videoTitle;
  }
  const final = withNarration(revised);
  const changed = final.scenes.filter((s, i) => JSON.stringify(s) !== JSON.stringify(original.scenes[i])).map((s) => s.id);
  writeJson(join(base, 'versions', `antes-do-ajuste-${decision.ref}.json`), original);
  writeJson(path, final);
  recordMetric(slug, {
    step: '08-ajuste',
    startedAt,
    seconds,
    provider: `claude -p (${value.model})`,
    fallback: false,
    costUsd: 0,
    apiEquivalentUsd: value.apiEquivalentUsd,
    notes: [`ajuste ${decision.ref}: cena(s) alterada(s): ${changed.join(', ') || 'nenhuma'}`],
  });
  log('ajuste', `scenes changed: ${changed.join(', ') || 'none'}`);
  return changed;
}
