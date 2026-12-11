// Phase orchestrator with human gates. Every phase resumes from the files in out/<slug>/ (see src/lib/state.ts).
//   A: ingest + script + fact-check + pt-BR review + pronunciation   -> gate "roteiro" (before paying for voice/images)
//   B: nothing runs                                                  -> gate "presets" (image + caption preset)
//   C: voice + images + render + report                              -> gate "revisao-final"
// The reviewer decides in the local GUI (pnpm gui). Whoever applies the decision runs `pnpm video avancar <slug>`:
// the GUI itself (controller "gui"), Claude Code (controller "agente", woken by `pnpm video aguardar`), or you.
import { appendFileSync, cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { log, outDir, readJson, writeJson } from '../lib/common.js';
import { addLock } from '../lib/locks.js';
import { captionCatalog, imageCatalog, presetsFor, savePresetChoice } from '../lib/presets.js';
import { setPronuncia, stripAnnotations } from '../lib/pronuncia.js';
import {
  acquireLock,
  closeDecision,
  controller,
  type Controller,
  type Gate,
  type GateDecision,
  loadState,
  readDecision,
  readRequest,
  registerWaiter,
  runningLock,
  saveState,
  setController,
  type State,
  videoExists,
  writeDecision,
  writeRequest,
} from '../lib/state.js';
import { withNarration, type Script } from '../lib/types.js';
import { type ArticleMeta, ingest, slugFromUrl } from '../steps/01-ingest.js';
import { writeScript } from '../steps/02-script.js';
import { factcheck } from '../steps/03-factcheck.js';
import { reviewLanguage } from '../steps/03b-idioma.js';
import { pronunciationNote, reviewPronunciation } from '../steps/03c-pronuncia.js';
import { narrate } from '../steps/04-tts.js';
import { makeVisuals } from '../steps/05-visuals.js';
import { render } from '../steps/06-render.js';
import { report } from '../steps/07-report.js';
import { applyComments } from '../steps/08-ajuste.js';

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const usd = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;

// ---------- gate summaries ----------

function scriptSummary(slug: string): { summary: string; note: string } {
  const base = outDir(slug);
  const meta = readJson<ArticleMeta>(join(base, '01-ingest', 'meta.json'));
  const script = readJson<Script>(join(base, '02-script', 'script.json'));
  const fc = readFileSync(join(base, '03-factcheck', 'factcheck.md'), 'utf8');
  const words = script.scenes.reduce((n, s) => n + s.narration.split(/\s+/).length, 0);
  const hook = script.hooks[script.chosenHook];
  const idiomaPath = join(base, '03-factcheck', 'idioma.json');
  const idioma = existsSync(idiomaPath) ? readJson<{ changes: unknown[] }>(idiomaPath).changes.length : 0;
  return {
    summary: `Roteiro de ${words} palavras (~${Math.round(words / 2.9)} s) para "${meta.title}". Gancho: "${hook?.verbal}". Checagem: ${fc.match(/Resumo: .*$/gm)?.pop()?.replace('Resumo: ', '') ?? 'ver detalhe'}. Nada foi gasto com voz ou imagem ainda.`,
    note: [script.pontoFocal ? `Ponto focal: ${script.pontoFocal}` : '', pronunciationNote(slug) ?? '', idioma ? `Revisão de idioma: ${idioma} trecho(s) ajustado(s).` : '']
      .filter(Boolean)
      .join(' '),
  };
}

function costSoFar(slug: string): number {
  const path = join(outDir(slug), 'metrics.json');
  return existsSync(path) ? Object.values(readJson<Record<string, { costUsd: number }>>(path)).reduce((n, m) => n + m.costUsd, 0) : 0;
}

function finalSummary(slug: string): string {
  const base = outDir(slug);
  const outputs = readJson<Record<string, { file: string; seconds: number }>>(join(base, '06-render', 'outputs.json'));
  const { imagem, legenda } = presetsFor(slug);
  return `Vídeo pronto: ${mmss(outputs.final.seconds)}, custo cobrado até aqui ${usd(costSoFar(slug))}, presets ${imagem.nome} + ${legenda.nome}.`;
}

// ---------- phases ----------

function progress(state: State, stage: string, message: string): void {
  state.progress = { stage, message, at: new Date().toISOString() };
  saveState(state);
  log('progresso', message);
}

function openGate(state: State, gate: Gate, summary: string, applies?: string, note?: string): void {
  const revision = (state.revisions[gate] ?? 0) + 1;
  state.revisions[gate] = revision;
  writeRequest(state.slug, { gate, revision, openedAt: new Date().toISOString(), summary, applies, note });
  state.waiting = gate;
  state.progress = undefined;
  saveState(state, `aguardando o portão "${gate}" (revisão ${revision})`);
}

function backupScript(slug: string): void {
  const base = outDir(slug);
  if (!existsSync(join(base, '02-script', 'script.json'))) return;
  const dest = join(base, 'versions', `roteiro-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  cpSync(join(base, '02-script'), join(dest, '02-script'), { recursive: true });
  if (existsSync(join(base, '03-factcheck'))) cpSync(join(base, '03-factcheck'), join(dest, '03-factcheck'), { recursive: true });
}

// Script, fact-check, language review, a final read-only fact-check and the pronunciation review. With revise, the
// current script is rewritten under the rules and the review notes instead of starting over.
async function scriptSteps(state: State, revise: boolean): Promise<void> {
  backupScript(state.slug);
  progress(state, 'roteiro', revise ? 'Reescrevendo o roteiro com os seus ajustes.' : 'Escrevendo o roteiro (gancho, cenas, conclusão).');
  await writeScript(state.slug, { revise });
  progress(state, 'roteiro', 'Checando cada afirmação contra o artigo.');
  await factcheck(state.slug);
  progress(state, 'roteiro', 'Revisando o português com o glossário de dev brasileiro.');
  await reviewLanguage(state.slug);
  progress(state, 'roteiro', 'Conferindo os fatos no texto final.');
  await factcheck(state.slug, { fix: false });
  progress(state, 'roteiro', 'Conferindo a pronúncia dos termos em inglês.');
  await reviewPronunciation(state.slug);
}

async function phaseA(state: State, rerunIngest: boolean, applies?: string): Promise<void> {
  state.phase = 'A';
  if (rerunIngest || !existsSync(join(outDir(state.slug), '01-ingest', 'authority.json'))) {
    progress(state, 'ingestao', 'Lendo o artigo e identificando a autoridade da fonte.');
    const meta = await ingest(state.url, state.slug);
    state.title = meta.title;
  }
  await scriptSteps(state, Boolean(applies));
  const { summary, note } = scriptSummary(state.slug);
  openGate(state, 'roteiro', summary, applies, note);
}

async function phaseC(state: State, applies?: string): Promise<void> {
  state.phase = 'C';
  saveState(state, 'fase C: voz, imagens e render');
  progress(state, 'producao', 'Gravando a narração (ElevenLabs).');
  await narrate(state.slug);
  progress(state, 'producao', 'Gerando as imagens no preset escolhido.');
  await makeVisuals(state.slug);
  progress(state, 'producao', 'Montando o vídeo (Remotion).');
  await render(state.slug);
  report(state.slug);
  openGate(state, 'revisao-final', finalSummary(state.slug), applies);
}

// ---------- applying decisions ----------

// "alterar" puts the reviewer's spoken form in the glossary (used by every next video).
function applyPronunciationVerdicts(slug: string, decision: GateDecision): string[] {
  const changed: string[] = [];
  for (const p of decision.pronunciations ?? []) {
    if (p.verdict !== 'alterar' || !p.spoken?.trim()) continue;
    setPronuncia(p.term, p.spoken.trim(), 'revisor');
    changed.push(`${p.term} → "${p.spoken.trim()}"`);
  }
  if (changed.length) appendFileSync(join(outDir(slug), 'review-notes.md'), `\n## Pronúncia (decisão ${decision.ref})\n- ${changed.join('\n- ')}\n`);
  return changed;
}

// The reviewer's replacement text per beat goes into script.json as written, and is locked against rewrites.
function applyBeatEdits(slug: string, decision: GateDecision): number {
  const path = join(outDir(slug), '02-script', 'script.json');
  const script = readJson<Script>(path);
  let edits = 0;
  for (const scene of decision.scenes ?? []) {
    const target = script.scenes.find((s) => s.id === scene.sceneId);
    for (const beat of scene.beats ?? []) {
      const b = target?.beats[beat.index];
      if (!b) continue;
      b.text = stripAnnotations(beat.text);
      if (beat.keyword !== undefined && beat.keyword !== null) b.keyword = stripAnnotations(beat.keyword);
      addLock(slug, { sceneId: scene.sceneId, text: b.text, origem: `decisão ${decision.ref}` });
      edits++;
    }
  }
  if (edits) {
    writeJson(path, withNarration(script));
    appendFileSync(
      join(outDir(slug), '03-factcheck', 'factcheck.md'),
      `\n## Edições do revisor (decisão ${decision.ref})\n\n${edits} trecho(s) reescrito(s) pelo revisor na aprovação; aplicados como escritos, sem nova checagem.\n`,
    );
  }
  return edits;
}

function addNotes(slug: string, title: string, decision: GateDecision): string {
  const sceneNotes = (decision.scenes ?? []).filter((s) => s.comment?.trim()).map((s) => `${s.sceneId}: ${s.comment}`);
  const text = [decision.comment, ...sceneNotes].filter((t) => t && t.trim()).join('\n- ');
  if (text) appendFileSync(join(outDir(slug), 'review-notes.md'), `\n## ${title} (${new Date().toISOString().slice(0, 10)})\n- ${text}\n`);
  return text;
}

const hasComments = (d: GateDecision) => Boolean(d.comment?.trim()) || (d.scenes ?? []).some((s) => s.comment?.trim());

async function advance(slug: string): Promise<'aplicada' | 'sem-decisao' | 'nada-pendente'> {
  const state = loadState(slug);
  if (!state.waiting) {
    log('video', `${slug}: nada pendente (fase ${state.phase})`);
    return 'nada-pendente';
  }
  const gate = state.waiting;
  const decision = readDecision(slug, gate);
  if (!decision) {
    log('video', `${slug}: o portão "${gate}" ainda não tem decisão. Responda na GUI (pnpm gui).`);
    return 'sem-decisao';
  }
  state.error = undefined;
  saveState(state, `aplicando a decisão ${decision.ref}`);

  if (gate === 'roteiro') {
    const pron = applyPronunciationVerdicts(slug, decision);
    const edits = applyBeatEdits(slug, decision);
    if (decision.verdict === 'aprovado' && !hasComments(decision)) {
      if (pron.length || edits) {
        progress(state, 'roteiro', 'Atualizando a pronúncia e as amostras com as suas edições.');
        await reviewPronunciation(slug);
      }
      const parts = [edits ? `${edits} edição(ões) de texto` : '', pron.length ? `pronúncia: ${pron.join(', ')} (glossário atualizado)` : ''].filter(Boolean).join('; ');
      state.phase = 'B';
      openGate(state, 'presets', 'Roteiro aprovado. Escolha o estilo das imagens e o do texto: todas as imagens e legendas do vídeo seguem os dois presets.');
      closeDecision(slug, decision, parts ? `Roteiro aprovado com ${parts}.` : 'Roteiro aprovado.');
    } else if (decision.verdict === 'aprovado') {
      // Approved with comments: apply them (rewrite from the current script) and move on to the style gate.
      const notes = addNotes(slug, `Decisão ${decision.ref} (aprovado com ajustes)`, decision);
      await scriptSteps(state, true);
      state.phase = 'B';
      openGate(state, 'presets', 'Roteiro aprovado com ajustes (já aplicados: confira na aba Roteiro). Escolha o estilo das imagens e o do texto.');
      closeDecision(slug, decision, `Roteiro reescrito com os ajustes da aprovação: ${notes.slice(0, 300)}.`);
    } else {
      const notes = addNotes(slug, `Revisão do roteiro (decisão ${decision.ref})`, decision);
      await phaseA(state, false, decision.ref);
      closeDecision(slug, decision, `Roteiro refeito com os ajustes: ${notes.slice(0, 300) || 'sem comentário'}. Nova revisão publicada.`);
    }
    return 'aplicada';
  }

  if (gate === 'presets') {
    const img = imageCatalog();
    const cap = captionCatalog();
    const imagem = img.presets.some((p) => p.id === decision.imagem) ? decision.imagem! : img.padrao;
    const legenda = cap.presets.some((p) => p.id === decision.legenda) ? decision.legenda! : cap.padrao;
    savePresetChoice(slug, imagem, legenda, 'revisor');
    addNotes(slug, `Escolha de presets (decisão ${decision.ref})`, decision);
    await phaseC(state, decision.ref);
    closeDecision(slug, decision, `Presets aplicados: imagem ${imagem}, legenda ${legenda}. Vídeo produzido para a revisão final.`);
    return 'aplicada';
  }

  if (decision.verdict === 'aprovado') {
    state.phase = 'concluido';
    state.waiting = undefined;
    state.progress = undefined;
    saveState(state, 'vídeo aprovado');
    closeDecision(slug, decision, 'Vídeo aprovado; pronto para o upload manual.');
    return 'aplicada';
  }
  // Adjustments at the final review: Claude edits only what the comments ask, then voice/images/render again
  // (cache reused for everything that did not change).
  const notes = addNotes(slug, `Revisão final (decisão ${decision.ref})`, decision);
  progress(state, 'producao', 'Aplicando os seus comentários ao roteiro.');
  const changed = await applyComments(slug, decision);
  progress(state, 'producao', 'Conferindo os fatos e a pronúncia do texto ajustado.');
  await factcheck(slug, { fix: false });
  await reviewPronunciation(slug);
  await phaseC(state, decision.ref);
  closeDecision(slug, decision, `Ajustes aplicados (${changed.join(', ') || 'sem mudança de texto'}): ${notes.slice(0, 200)}. Nova versão para revisão.`);
  return 'aplicada';
}

// ---------- waiting (no LLM polling: a plain process that blocks until the reviewer answers) ----------

function describeDecision(d: GateDecision): string {
  const lines = [`Decisão ${d.ref} no portão "${d.gate}" (${d.decidedAt}):`];
  if (d.verdict) lines.push(`- veredito: ${d.verdict}`);
  if (d.imagem) lines.push(`- preset de imagem: ${d.imagem}; preset de legenda: ${d.legenda}`);
  if (d.comment?.trim()) lines.push(`- comentário geral: ${d.comment.trim()}`);
  for (const s of d.scenes ?? []) {
    if (s.comment?.trim()) lines.push(`- ${s.sceneId}: ${s.comment.trim()}`);
    for (const b of s.beats ?? []) lines.push(`- ${s.sceneId} trecho ${b.index + 1} reescrito: "${b.text}"${b.keyword ? ` (na tela: ${b.keyword})` : ''}`);
  }
  for (const p of d.pronunciations ?? []) if (p.verdict === 'alterar') lines.push(`- pronúncia de ${p.term}: "${p.spoken}"`);
  return lines.join('\n');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type WaitResult = { kind: 'decisao'; decision: GateDecision } | { kind: 'concluido' } | { kind: 'timeout' } | { kind: 'erro'; message: string };

async function waitForDecision(slug: string, maxMinutes: number, kind: 'claude-code' | 'terminal'): Promise<WaitResult> {
  const release = registerWaiter(slug, kind);
  const stop = () => {
    release();
    process.exit(130);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const deadline = Date.now() + maxMinutes * 60_000;
  try {
    for (;;) {
      const state = loadState(slug);
      const busy = runningLock(slug);
      if (!busy) {
        if (state.phase === 'concluido') return { kind: 'concluido' };
        if (state.error) return { kind: 'erro', message: state.error.message };
        const decision = state.waiting ? readDecision(slug, state.waiting) : null;
        if (decision) return { kind: 'decisao', decision };
      }
      if (Date.now() > deadline) return { kind: 'timeout' };
      await sleep(2000);
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    release();
  }
}

// ---------- CLI ----------

const argv = process.argv.slice(2);
const [cmd, arg, ...rest] = argv;
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const positional = rest.filter((v, i) => !v.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')));

// Runs a pipeline command holding the video's lock; a failure is recorded in state.json for the GUI.
async function withPipeline(slug: string, command: string[], fn: () => Promise<unknown>): Promise<void> {
  const release = acquireLock(slug, command);
  const onSignal = () => {
    release();
    process.exit(130);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    if (videoExists(slug)) {
      const state = loadState(slug);
      state.lastCommand = command;
      state.error = undefined;
      saveState(state);
    }
    await fn();
  } catch (error) {
    if (videoExists(slug)) {
      const state = loadState(slug);
      state.error = { message: (error as Error).message.slice(0, 2000), at: new Date().toISOString(), command };
      state.progress = undefined;
      saveState(state, `erro em "${command.join(' ')}": ${(error as Error).message.slice(0, 300)}`);
    }
    throw error;
  } finally {
    release();
  }
}

const USAGE = `uso: pnpm video <comando>
  novo <url> [slug] [--controle gui|agente]   fase A (ingestão, roteiro, checagens) e para no portão do roteiro
  aguardar <slug> [--max-min 115]             bloqueia até a decisão do revisor (Claude Code: rode em segundo plano)
  avancar <slug>                              aplica a decisão pendente e roda a fase seguinte
  piloto <slug>                               aguardar + avancar em laço até o vídeo ser aprovado (sem agente)
  status <slug> | lista                       estado de um vídeo | de todos
  refazer <slug> [--resumo "..."]             fase C de novo depois de editar o roteiro à mão (cache de voz e imagem)
  aplicar <slug> --resumo "..."               depois de editar o roteiro à mão: republica o portão do roteiro e fecha a decisão
  travar <slug> <cena> "texto"                trecho que nenhuma reescrita pode mudar
  decidir <slug> <portão> [aprovar|ajustar] [--imagem id --legenda id] [--comentario "..."]   decisão pelo terminal
  controle <slug> gui|agente                  quem aplica as decisões`;

async function main(): Promise<number> {
  if (cmd === 'novo') {
    if (!arg) throw new Error('uso: pnpm video novo <url> [slug]');
    new URL(arg);
    const slug = positional[0] ?? slugFromUrl(arg);
    const mode = (flag('controle') as Controller | undefined) ?? (process.env.CLAUDECODE ? 'agente' : 'gui');
    await withPipeline(slug, ['novo', arg, slug], async () => {
      const state: State = videoExists(slug)
        ? loadState(slug)
        : { slug, url: arg, phase: 'A', revisions: {}, createdAt: new Date().toISOString(), history: [] };
      if (!existsSync(join(outDir(slug), 'controle.json'))) setController(slug, mode);
      saveState(state, 'fase A: ingestão, roteiro e checagens');
      await phaseA(state, true);
    });
    console.log(`\nPortão do roteiro aberto. Revise em http://localhost:${(await import('../config.js')).GUI.port}/v/${slug} (pnpm gui).`);
    return 0;
  }
  if (cmd === 'avancar') {
    let result = '';
    await withPipeline(arg, ['avancar', arg], async () => {
      result = await advance(arg);
    });
    if (result === 'aplicada') {
      const s = loadState(arg);
      console.log(s.phase === 'concluido' ? `\nVídeo aprovado: ${join('out', arg, '06-render', `${arg}.mp4`)} e ${join('out', arg, 'description.txt')}.` : `\nAguardando o portão "${s.waiting}" na GUI.`);
    }
    return 0;
  }
  if (cmd === 'aguardar') {
    if (!videoExists(arg)) throw new Error(`vídeo ${arg} não existe`);
    if (process.env.CLAUDECODE) setController(arg, 'agente');
    const result = await waitForDecision(arg, Number(flag('max-min') ?? 115), process.env.CLAUDECODE ? 'claude-code' : 'terminal');
    if (result.kind === 'decisao') {
      console.log(describeDecision(result.decision));
      console.log(`\nPróximo passo: pnpm video avancar ${arg}`);
      return 0;
    }
    if (result.kind === 'concluido') {
      console.log(`${arg}: vídeo aprovado, nada a aguardar.`);
      return 0;
    }
    if (result.kind === 'erro') {
      console.log(`${arg}: o último comando falhou: ${result.message}\nCorrija e rode de novo o comando (veja pnpm video status ${arg}).`);
      return 4;
    }
    console.log(`${arg}: ainda sem decisão. Rode de novo: pnpm video aguardar ${arg}`);
    return 3;
  }
  if (cmd === 'piloto') {
    for (;;) {
      const result = await waitForDecision(arg, 60 * 24 * 7, 'terminal');
      if (result.kind === 'concluido') {
        console.log(`${arg}: vídeo aprovado.`);
        return 0;
      }
      if (result.kind === 'erro') {
        console.log(`${arg}: o último comando falhou: ${result.message}`);
        return 4;
      }
      if (result.kind !== 'decisao') continue;
      console.log(describeDecision(result.decision));
      await withPipeline(arg, ['avancar', arg], () => advance(arg));
    }
  }
  if (cmd === 'refazer') {
    await withPipeline(arg, ['refazer', arg], async () => {
      const state = loadState(arg);
      const pending = state.waiting ? readDecision(arg, state.waiting) : null;
      await phaseC(state, pending?.ref);
      if (pending) closeDecision(arg, pending, flag('resumo') ?? 'Roteiro editado à mão; nova versão do vídeo publicada.');
    });
    return 0;
  }
  if (cmd === 'aplicar') {
    const summary = flag('resumo');
    if (!summary) throw new Error('uso: pnpm video aplicar <slug> --resumo "..."');
    await withPipeline(arg, ['aplicar', arg], async () => {
      const state = loadState(arg);
      if (state.waiting !== 'roteiro') throw new Error('aplicar serve ao portão do roteiro; na revisão final use pnpm video refazer');
      const decision = readDecision(arg, 'roteiro');
      if (!decision) throw new Error('nenhuma decisão pendente no portão do roteiro');
      addNotes(arg, `Decisão ${decision.ref} (aplicada à mão)`, decision);
      await reviewPronunciation(arg);
      const { summary: s, note } = scriptSummary(arg);
      openGate(state, 'roteiro', s, decision.ref, note);
      closeDecision(arg, decision, summary);
    });
    return 0;
  }
  if (cmd === 'travar') {
    const [sceneId, text] = positional;
    if (!sceneId || !text) throw new Error('uso: pnpm video travar <slug> <cena> "texto"');
    addLock(arg, { sceneId, text, origem: flag('origem') ?? 'pedido do revisor' });
    log('video', `trecho travado em ${arg}/${sceneId}: "${text}"`);
    return 0;
  }
  if (cmd === 'decidir') {
    const gate = positional[0] as Gate;
    const value = positional[1];
    const request = readRequest(arg, gate);
    if (!request) throw new Error(`o portão "${gate}" não está aberto`);
    const decision = writeDecision(arg, {
      gate,
      revision: request.revision,
      by: 'cli',
      verdict: gate === 'presets' ? undefined : value === 'aprovar' ? 'aprovado' : 'ajustes',
      comment: flag('comentario'),
      imagem: gate === 'presets' ? (flag('imagem') ?? imageCatalog().padrao) : undefined,
      legenda: gate === 'presets' ? (flag('legenda') ?? captionCatalog().padrao) : undefined,
    });
    console.log(describeDecision(decision));
    console.log(controller(arg) === 'gui' ? `\nRode: pnpm video avancar ${arg}` : '\nO agente que está aguardando aplica a decisão.');
    return 0;
  }
  if (cmd === 'controle') {
    const value = positional[0] as Controller;
    if (!['gui', 'agente'].includes(value)) throw new Error('uso: pnpm video controle <slug> gui|agente');
    setController(arg, value);
    console.log(`${arg}: decisões aplicadas por ${value === 'gui' ? 'a GUI (automático)' : 'o agente (Claude Code)'}`);
    return 0;
  }
  if (cmd === 'status') {
    const s = loadState(arg);
    console.log(
      JSON.stringify(
        {
          slug: s.slug,
          fase: s.phase,
          aguardando: s.waiting ?? null,
          decisaoPendente: s.waiting ? (readDecision(arg, s.waiting)?.ref ?? null) : null,
          rodando: runningLock(arg)?.command.join(' ') ?? null,
          progresso: s.progress?.message ?? null,
          erro: s.error?.message ?? null,
          controle: controller(arg),
          custoUsd: Number(costSoFar(arg).toFixed(3)),
          gui: `http://localhost:${(await import('../config.js')).GUI.port}/v/${arg}`,
          ultimo: s.history.at(-1),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  if (cmd === 'lista') {
    const { listSlugs } = await import('../lib/state.js');
    for (const slug of listSlugs()) {
      const s = loadState(slug);
      console.log(`${slug}\tfase ${s.phase}\t${s.waiting ? `aguardando ${s.waiting}` : s.phase === 'concluido' ? 'aprovado' : ''}\t${usd(costSoFar(slug))}`);
    }
    return 0;
  }
  console.log(USAGE);
  return cmd ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`\nErro: ${(error as Error).message}`);
    process.exit(1);
  },
);
