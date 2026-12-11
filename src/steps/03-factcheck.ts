// Step 3: a second model checks every claim of the script against the article: Codex when installed and logged in,
// else Gemini, else a separate Claude call. Flagged scenes are rewritten once by Claude and re-checked;
// factcheck.md records both rounds.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeJson } from '../lib/claude.js';
import { checkerJson, reviewerLabel, type Opinion } from '../lib/second-opinion.js';
import { log, outDir, readJson, recordMetric, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import { locksPrompt, missingLocks } from '../lib/locks.js';
import { withNarration, type Scene, type Script } from '../lib/types.js';
import type { Authority } from './01-ingest.js';
import type { ArticleMeta } from './01-ingest.js';
import { SCRIPT_SCHEMA } from './02-script.js';

type Verdict = 'confirmada' | 'parcial' | 'sem_suporte' | 'distorcida';
type Check = { sceneId: string; claim: string; verdict: Verdict; evidence: string; note: string; suggestedFix: string };
type FactCheck = { checks: Check[]; framingIssues: { sceneId: string; issue: string }[]; summary: string };

const FACTCHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['checks', 'framingIssues', 'summary'],
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['sceneId', 'claim', 'verdict', 'evidence', 'note', 'suggestedFix'],
        properties: {
          sceneId: { type: 'string' },
          claim: { type: 'string' },
          verdict: { type: 'string', enum: ['confirmada', 'parcial', 'sem_suporte', 'distorcida'] },
          evidence: { type: 'string', description: 'short quote (max 25 words) from the article that supports or contradicts' },
          note: { type: 'string', description: 'pt-BR explanation, empty when confirmada' },
          suggestedFix: { type: 'string', description: 'pt-BR rewrite of the narration sentence, empty when confirmada' },
        },
      },
    },
    framingIssues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['sceneId', 'issue'],
        properties: { sceneId: { type: 'string' }, issue: { type: 'string' } },
      },
    },
    summary: { type: 'string' },
  },
} as const;

const BAD: Verdict[] = ['sem_suporte', 'distorcida'];

function checkPrompt(article: string, script: Script, authority: string): string {
  const scenes = script.scenes.map((s) => ({
    id: s.id,
    narration: s.narration,
    onScreenKeywords: s.beats.map((b) => b.keyword).filter(Boolean),
    diagrams: s.beats.map((b) => b.diagramBrief).filter(Boolean),
  }));
  const hook = script.hooks[script.chosenHook];
  return `You are a strict fact-checker. The video script below (Brazilian Portuguese) summarizes the article below.
For EVERY factual statement in each scene's narration, onScreenKeywords and diagrams (not only the listed claims), decide if the article supports it:
- confirmada: the article says this (paraphrase is fine).
- parcial: mostly right but loses a qualifier, mixes numbers, or overgeneralizes.
- sem_suporte: the article does not say this.
- distorcida: contradicts the article or attributes something wrongly.
Analogies and metaphors clearly framed as such are not claims. Also list framingIssues: places where the script could mislead a viewer even if each sentence is literally right.
Write note, suggestedFix and summary in Brazilian Portuguese. Do not use any tools; everything you need is below.

<article>
${article}
</article>

<script>
${JSON.stringify(scenes, null, 2)}
</script>

The chosen hook (spoken at second 0, on-screen "${hook?.onScreenText}") must not overpromise what the article supports: flag it under framingIssues for scene s01 if it does.

VOICE: the narrator intentionally speaks in first person as someone who read the article and agrees with it ("Só colocar uma IA no review não basta"); do not flag that voice itself, but an opinion stated this way must still be one the article holds. The final "conclusao" scene is a reflection that must be faithful to the article's central message.
ATTRIBUTION: treat every statement of who did, wrote or measured something (people, team, company, lab) and where the data comes from (internal test, benchmark, incident logs...) as a claim, and check it against the article and its byline. Wrong institution, invented role, or data attributed to the wrong source is "distorcida". The script must credit the source early: if neither the hook nor the first beats of the following scene say who did the study or where the numbers come from, add a framingIssue for that scene.
${authority ? `\nSource authority sheet extracted from the article, for reference only (it is not ground truth). Do NOT emit checks about the sheet itself: check only what the script says; if the script repeats a wrong part of the sheet, flag that script claim.\n<authority>\n${authority}\n</authority>` : ''}`;
}

function renderMarkdown(meta: ArticleMeta, rounds: { label: string; result: FactCheck }[], revised: string[], checker: string): string {
  const icon: Record<Verdict, string> = { confirmada: 'OK', parcial: 'PARCIAL', sem_suporte: 'SEM SUPORTE', distorcida: 'DISTORCIDA' };
  const lines = [`# Checagem de fatos: ${meta.title}`, '', `Fonte: ${meta.url}`, '', `Checador: ${checker}; o roteirista é o Claude.`, ''];
  for (const { label, result } of rounds) {
    const counts = result.checks.reduce<Record<string, number>>((acc, c) => ((acc[c.verdict] = (acc[c.verdict] ?? 0) + 1), acc), {});
    lines.push(`## ${label}`, '', result.summary, '', `Resumo: ${Object.entries(counts).map(([k, v]) => `${icon[k as Verdict]} ${v}`).join(' · ')}`, '');
    lines.push('| Cena | Afirmação | Veredito | Evidência no artigo | Nota |', '|---|---|---|---|---|');
    for (const c of result.checks) {
      const cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(`| ${c.sceneId} | ${cell(c.claim)} | ${icon[c.verdict]} | ${cell(c.evidence)} | ${cell(c.note || c.suggestedFix)} |`);
    }
    if (result.framingIssues.length) {
      lines.push('', '**Riscos de enquadramento**', '');
      for (const f of result.framingIssues) lines.push(`- ${f.sceneId}: ${f.issue}`);
    }
    lines.push('');
  }
  if (revised.length) lines.push(`## Correções aplicadas`, '', `Cenas reescritas pelo Claude a partir da checagem: ${revised.join(', ')}. Versão original em \`02-script/script.v1.json\`.`, '');
  return lines.join('\n');
}

// Deterministic guard: the narrator speaks with first-person authority (never reading from outside) and the
// video ends with a conclusion scene that delivers the declared focal point.
const OUTSIDE_VOICE = /\b(para o autor|o autor (diz|afirma|explica|acha|defende|conta)|segundo o (autor|artigo|texto)|o (artigo|texto) (diz|mostra|explica|afirma|conta)|de acordo com o (autor|artigo)|ele (diz|explica|conta|defende))\b/i;
export function voiceAndConclusion(script: Script): { sceneId: string; issue: string }[] {
  const issues: { sceneId: string; issue: string }[] = [];
  for (const scene of script.scenes) {
    const hit = scene.narration.match(OUTSIDE_VOICE);
    if (hit) issues.push({ sceneId: scene.id, issue: `Voz de fora ("${hit[0]}"): o narrador deve falar com autoridade, em primeira pessoa, como quem leu e concorda; a atribuição só aparece no começo, como dado.` });
  }
  const last = script.scenes[script.scenes.length - 1];
  if (!script.pontoFocal?.trim() || last?.role !== 'conclusao')
    issues.push({ sceneId: last?.id ?? 's01', issue: 'Falta a conclusão: declare o ponto focal e feche com uma cena "conclusao" que o entregue numa frase, sem detalhe técnico.' });
  return issues;
}

// Deterministic guard: the institution (or an author's surname) must be spoken within the first ~18 words.
export function earlyAttribution(script: Script, authority?: Authority): { ok: boolean; sceneId: string; words: string } {
  const words = script.scenes.map((s) => s.narration).join(' ').split(/\s+/).slice(0, 18).join(' ');
  const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const names = [authority?.instituicao, ...(authority?.autores ?? []).map((a) => a.nome.split(/\s+/).pop())].filter((n): n is string => Boolean(n && n.length > 2));
  const ok = names.length === 0 || names.some((n) => norm(words).includes(norm(n)));
  return { ok, sceneId: script.scenes[0]?.id ?? 's01', words };
}

export async function factcheck(slug: string, opts: { fix?: boolean } = {}): Promise<void> {
  const applyFixes = opts.fix ?? !process.argv.includes('--sem-correcao');
  const base = outDir(slug);
  const dir = outDir(slug, '03-factcheck');
  const meta = readJson<ArticleMeta>(join(base, '01-ingest', 'meta.json'));
  const article = readFileSync(join(base, '01-ingest', 'article.md'), 'utf8');
  const scriptPath = join(base, '02-script', 'script.json');
  const authorityPath = join(base, '01-ingest', 'authority.json');
  const authorityText = existsSync(authorityPath) ? readFileSync(authorityPath, 'utf8') : '';
  const authority: Authority | undefined = authorityText ? JSON.parse(authorityText) : undefined;
  let script = readJson<Script>(scriptPath);
  let apiEquivalentUsd = 0;
  let costUsd = 0;
  const checkers = new Set<string>();
  const tokens = { input: 0, cachedInput: 0, output: 0 };
  const account = (o: Opinion<FactCheck>) => {
    Object.entries(o.tokens ?? {}).forEach(([k, v]) => (tokens[k as keyof typeof tokens] += v));
    costUsd += o.costUsd;
    apiEquivalentUsd += o.apiEquivalentUsd;
    checkers.add(`${reviewerLabel[o.reviewer]} (${o.model})`);
  };
  const rounds: { label: string; result: FactCheck }[] = [];
  const revised: string[] = [];

  for (const f of ['factcheck.round1.json', 'factcheck.round2.json']) rmSync(join(dir, f), { force: true });
  const { seconds, startedAt } = await timed(async () => {
    const first = await checkerJson<FactCheck>(checkPrompt(article, script, authorityText), FACTCHECK_SCHEMA);
    account(first);
    const early = earlyAttribution(script, authority);
    first.data.framingIssues.push(...voiceAndConclusion(script));
    if (!early.ok) first.data.framingIssues.push({ sceneId: early.sceneId, issue: `Atribuição tardia ou ausente: os primeiros ~6 s não dizem quem fez o estudo (${authority?.atribuicaoSugerida ?? 'autor e veículo'}) nem de onde vêm os números.` });
    rounds.push({ label: 'Rodada 1 (roteiro original)', result: first.data });
    writeJson(join(dir, 'factcheck.round1.json'), first.data);

    const flagged = new Set([
      ...first.data.checks.filter((c) => BAD.includes(c.verdict) || c.verdict === 'parcial').map((c) => c.sceneId),
      ...first.data.framingIssues.map((f) => f.sceneId),
    ]);
    // Report-only mode (--sem-correcao): check the script as it is, e.g. after the reviewer's own edits.
    if (flagged.size === 0 || !applyFixes) return;

    const problems = [
      ...first.data.checks.filter((c) => flagged.has(c.sceneId) && c.verdict !== 'confirmada'),
      ...first.data.framingIssues.filter((f) => flagged.has(f.sceneId)),
    ];
    const fix = await claudeJson<Script>({
      system:
        'Você corrige um roteiro de Short em pt-BR a partir de uma checagem de fatos. Mantenha tom coloquial, hooks, estrutura, beats, visuais e ids; reescreva só o texto dos beats e as keywords afetadas. O total de palavras da narração não pode crescer mais de 3%: se acrescentar uma ressalva, corte outra frase menos importante. Reescreva só o necessário nas cenas apontadas para que cada fato fique fiel ao artigo. Não copie frases do artigo; parafraseie. Preserve a atribuição da fonte nos primeiros ~6 s (instituição primeiro), a voz em primeira pessoa com autoridade (nunca "para o autor" ou "o artigo diz"), o pontoFocal e a cena de conclusão e mantenha as frases naturais e fluidas, ditas em voz alta: nada de frase telegráfica, nada de tradução literal do inglês (siga o jargão do dev brasileiro).',
      prompt: `${locksPrompt(slug)}<artigo>\n${article}\n</artigo>\n\n<roteiro>\n${JSON.stringify(script, null, 2)}\n</roteiro>\n\n<problemas>\n${JSON.stringify(problems, null, 2)}\n</problemas>\n\nDevolva o roteiro completo corrigido.`,
      schema: SCRIPT_SCHEMA,
    });
    apiEquivalentUsd += fix.apiEquivalentUsd;
    const before = new Map(script.scenes.map((s) => [s.id, s]));
    for (const scene of fix.data.scenes as Scene[]) {
      const old = before.get(scene.id);
      if (old && JSON.stringify(old) !== JSON.stringify(scene)) revised.push(scene.id);
    }
    script = withNarration(fix.data);
    writeJson(scriptPath, script);

    const second = await checkerJson<FactCheck>(checkPrompt(article, script, authorityText), FACTCHECK_SCHEMA);
    account(second);
    rounds.push({ label: 'Rodada 2 (após correções)', result: second.data });
    writeJson(join(dir, 'factcheck.round2.json'), second.data);
  });

  const finalEarly = earlyAttribution(script, authority);
  writeFileSync(
    join(dir, 'factcheck.md'),
    renderMarkdown(meta, rounds, revised, [...checkers].join(', ')) +
      (missingLocks(slug, script).length ? `\n## TRECHOS TRAVADOS PERDIDOS\n\n${missingLocks(slug, script).map((l) => `- ${l.sceneId}: "${l.text}"`).join('\n')}\nReponha à mão antes de publicar.\n` : '') +
      `\n## Voz e conclusão\n\nPonto focal: ${script.pontoFocal ?? '(não declarado)'}\n\n${voiceAndConclusion(script).map((i) => `- ${i.sceneId}: ${i.issue}`).join('\n') || 'Voz em primeira pessoa e conclusão: OK.'}\n` +
      `\n## Atribuição da fonte\n\n${authority ? `Ficha: ${authority.atribuicaoSugerida} (instituição: ${authority.instituicao || 'não declarada'}; autores: ${authority.autores.map((a) => a.nome).join(', ') || 'não declarados'}).` : 'Sem ficha de autoridade.'}\n\nPrimeiras palavras do vídeo: "${finalEarly.words}..." → ${finalEarly.ok ? 'atribuição cedo: OK' : 'ATRIBUIÇÃO AUSENTE NOS PRIMEIROS ~6 s'}.\n`,
  );
  const last = rounds[rounds.length - 1].result;
  const pending = last.checks.filter((c) => c.verdict !== 'confirmada').length;
  recordMetric(slug, {
    step: '03-factcheck',
    startedAt,
    seconds,
    provider: `${[...checkers].join(', ')} + claude -p para correção`,
    fallback: false,
    costUsd,
    apiEquivalentUsd,
    notes: [
      `${rounds.length} rodada(s); ${revised.length} cena(s) reescrita(s); ${pending} afirmação(ões) ainda não confirmadas na última rodada`,
      ...(tokens.input ? [`tokens codex: ${tokens.input} entrada (${tokens.cachedInput} em cache), ${tokens.output} saída`] : []),
      `atribuição nos primeiros ~6 s: ${finalEarly.ok ? 'ok' : 'AUSENTE'}`,
    ],
  });
  log('factcheck', `${rounds.length} round(s), revised ${revised.join(',') || 'none'}, pending ${pending}`);
}

if (isMain(import.meta.url)) await factcheck(slugArg());
