// Step 3b: language review, so the narration sounds like a Brazilian developer talking, not a translation.
//   1. Claude rewrites with the glossary (presets/glossario-ptbr.json), wording only.
//   2. Codex (codex exec) and Gemini (API), when available, independently flag every excerpt that still sounds
//      translated or unnatural. Both are optional: with neither, the step ends after Claude's rewrite.
//   3. Claude consolidates the lists into the final script.
// Facts, numbers (besides dropping a vague "uns"), attribution, beat order, visuals and ids never change.
// Report: out/<slug>/03-factcheck/idioma.md (+ idioma.json) with before/after per beat.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeJson } from '../lib/claude.js';
import { askReviewer, availableReviewers, reviewerLabel } from '../lib/second-opinion.js';
import { log, outDir, readJson, recordMetric, ROOT, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import { locksPrompt } from '../lib/locks.js';
import { withNarration, type Script } from '../lib/types.js';
import { SCRIPT_SCHEMA } from './02-script.js';

type Issue = { sceneId: string; beatIndex: number; excerpt: string; issue: string; suggestion: string };
type Review = { issues: Issue[] };
type Change = { sceneId: string; beat: number; campo: 'texto' | 'palavra-chave'; antes: string; depois: string; motivo: string };

const ISSUES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['issues'],
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['sceneId', 'beatIndex', 'excerpt', 'issue', 'suggestion'],
        properties: {
          sceneId: { type: 'string' },
          beatIndex: { type: 'integer', description: 'position of the beat in the scene, base 0' },
          excerpt: { type: 'string', description: 'the exact words that sound wrong' },
          issue: { type: 'string', description: 'pt-BR: calque, literal translation, vague hedge, stiff or telegraphic phrasing, unnatural order' },
          suggestion: { type: 'string', description: 'pt-BR rewrite of the excerpt, same meaning and length' },
        },
      },
    },
  },
} as const;

const REASONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['script', 'reasons'],
  properties: {
    script: SCRIPT_SCHEMA,
    reasons: {
      type: 'array',
      description: 'one entry per beat you changed versus the ORIGINAL script',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['sceneId', 'beatIndex', 'motivo'],
        properties: { sceneId: { type: 'string' }, beatIndex: { type: 'integer' }, motivo: { type: 'string', description: 'pt-BR, one short line' } },
      },
    },
  },
} as const;

const RULES = `Regras invioláveis: não mude fatos, números (exceto trocar um "uns" vago pelo número direto ou por "quase"/"cerca de"), qualificadores, a atribuição da fonte, a ordem e a quantidade de cenas e beats, os campos visual/imagePrompt/diagramBrief, ids, hooks, chosenHook e pontoFocal. Preserve a voz em primeira pessoa com autoridade (nunca introduza "para o autor" ou "o artigo diz") e o sentido da cena de conclusão. Cada beat fica com tamanho parecido com o original (no máximo 14 palavras). Frase completa continua frase completa: nunca troque por estilo telegráfico ou de manchete ("Mesmo teste: ...", "Junho a outubro: ..."), porque é narração falada. Mexa só no que soa traduzido ou estranho para um dev brasileiro; o que já soa natural fica igual.`;

const view = (script: Script) =>
  script.scenes.map((s) => ({ id: s.id, beats: s.beats.map((b, i) => ({ beatIndex: i, text: b.text, keyword: b.keyword })) }));

function reviewerPrompt(script: Script, glossary: string): string {
  return `You are a Brazilian Portuguese copy editor for short spoken videos aimed at Brazilian software developers.
List EVERY excerpt below that a Brazilian dev would not say out loud: literal translations or calques of English idioms (e.g. "carimbar PR" for rubber-stamping; natural: "dar LGTM sem ler", "aprovar no automático"), English jargon needlessly translated (devs say PR, merge, deploy, review, prompt, harness), vague hedges glued to numbers ("uns 45 dias"), stiff, telegraphic or headline-style phrasing ("Mesmo teste: ..."), bureaucratic phrasing, unnatural word order, keywords (on-screen text) that read oddly. Do not flag excerpts that already sound natural. Use the glossary as the reference for how Brazilian devs talk.
Write issue and suggestion in Brazilian Portuguese. Do not use any tools.

<glossario>
${glossary}
</glossario>

<roteiro>
${JSON.stringify(view(script), null, 2)}
</roteiro>`;
}

function diff(before: Script, after: Script): Omit<Change, 'motivo'>[] {
  const out: Omit<Change, 'motivo'>[] = [];
  before.scenes.forEach((scene) => {
    const other = after.scenes.find((s) => s.id === scene.id);
    scene.beats.forEach((b, i) => {
      const a = other?.beats[i];
      if (!a) return;
      if (a.text.trim() !== b.text.trim()) out.push({ sceneId: scene.id, beat: i, campo: 'texto', antes: b.text, depois: a.text });
      if ((a.keyword ?? '').trim() !== (b.keyword ?? '').trim()) out.push({ sceneId: scene.id, beat: i, campo: 'palavra-chave', antes: b.keyword, depois: a.keyword });
    });
  });
  return out;
}

// Guard: the LLMs may only touch wording. Anything structural is restored from the original.
function keepStructure(original: Script, revised: Script): Script {
  const result: Script = JSON.parse(JSON.stringify(original));
  result.scenes.forEach((scene) => {
    const r = revised.scenes.find((s) => s.id === scene.id);
    scene.beats.forEach((beat, i) => {
      const rb = r?.beats[i];
      if (!rb) return;
      beat.text = rb.text;
      beat.keyword = rb.keyword;
    });
  });
  if (revised.description) result.description = revised.description;
  const hook = result.hooks[result.chosenHook];
  if (hook && result.scenes[0]) {
    hook.verbal = result.scenes[0].beats[0].text;
    hook.onScreenText = result.scenes[0].beats[0].keyword || hook.onScreenText;
  }
  return withNarration(result);
}

export async function reviewLanguage(slug: string): Promise<Change[]> {
  const base = outDir(slug);
  const dir = outDir(slug, '03-factcheck');
  const scriptPath = join(base, '02-script', 'script.json');
  const glossary = readFileSync(join(ROOT, 'presets', 'glossario-ptbr.json'), 'utf8');
  const glossaryVersion = (JSON.parse(glossary) as { version: number }).version;
  const original = readJson<Script>(scriptPath);
  writeJson(join(base, '02-script', 'script.pre-idioma.json'), original);
  let apiEquivalentUsd = 0;
  let costUsd = 0;
  const notes: string[] = [];

  const { value, seconds, startedAt } = await timed(async () => {
    // 1. Claude rewrites with the glossary.
    const rewrite = await claudeJson<Script>({
      system: `Você é editor de roteiro para devs brasileiros. Reescreva o roteiro para soar como um dev brasileiro falando, seguindo o glossário. ${RULES}${locksPrompt(slug)}`,
      prompt: `<glossario>\n${glossary}\n</glossario>\n\n<roteiro>\n${JSON.stringify(original, null, 2)}\n</roteiro>\n\nDevolva o roteiro completo.`,
      schema: SCRIPT_SCHEMA,
    });
    apiEquivalentUsd += rewrite.apiEquivalentUsd;
    const rewritten = keepStructure(original, rewrite.data);

    // 2. Independent reviewers on the rewritten text (whatever is configured: Codex, Gemini, both or none).
    const prompt = reviewerPrompt(rewritten, glossary);
    const reviewers = await availableReviewers();
    const opinions = await Promise.all(
      reviewers.map((r) =>
        askReviewer<Review>(r, prompt, ISSUES_SCHEMA)
          .then((o) => {
            costUsd += o.costUsd;
            notes.push(`${reviewerLabel[r]}: ${o.model}, ${o.data.issues.length} apontamento(s)`);
            return o.data;
          })
          .catch((error) => {
            notes.push(`${reviewerLabel[r]} falhou: ${(error as Error).message.slice(0, 160)}`);
            return { issues: [] } as Review;
          }),
      ),
    );
    const codex = opinions[reviewers.indexOf('codex')] ?? { issues: [] };
    const gemini = opinions[reviewers.indexOf('gemini')] ?? { issues: [] };
    if (!reviewers.includes('codex')) notes.push('Codex pulado: CLI ausente ou sem login');
    if (!reviewers.includes('gemini')) notes.push('Gemini pulado: GEMINI_API_KEY ausente');
    if (!reviewers.length) {
      // Nobody else to ask: Claude's glossary rewrite is the result.
      writeJson(scriptPath, rewritten);
      const changes: Change[] = diff(original, rewritten).map((c) => ({ ...c, motivo: 'reescrita do Claude com o glossário' }));
      writeJson(join(dir, 'idioma.json'), { glossaryVersion, reviewers: [], codex: [], gemini: [], changes });
      writeFileSync(join(dir, 'idioma.md'), `# Revisão de idioma (pt-BR de dev brasileiro)\n\nGlossário v${glossaryVersion}. Só o Claude revisou (nenhum revisor independente configurado: instale o Codex ou ponha GEMINI_API_KEY no .env).\n\n## O que mudou (${changes.length})\n\n| Cena | Beat | Campo | Antes | Depois |\n|---|---:|---|---|---|\n${changes.map((c) => `| ${c.sceneId} | ${c.beat} | ${c.campo} | ${c.antes.replace(/\|/g, '\\|')} | ${c.depois.replace(/\|/g, '\\|')} |`).join('\n')}\n`);
      return changes;
    }

    // 3. Claude consolidates both opinions, still bound by the same rules.
    const consolidated = await claudeJson<{ script: Script; reasons: { sceneId: string; beatIndex: number; motivo: string }[] }>({
      system: `Você consolida revisões independentes de naturalidade (${reviewers.map((r) => reviewerLabel[r]).join(' e ')}) num roteiro para devs brasileiros. Aceite o apontamento quando ele deixa a fala mais natural para um dev brasileiro sem mudar o sentido; descarte quando piora, muda fato ou é gosto pessoal. Quando dois revisores apontam o mesmo trecho, ele quase certamente precisa mudar. ${RULES}${locksPrompt(slug)}`,
      prompt: `<glossario>\n${glossary}\n</glossario>\n\n<roteiro_original>\n${JSON.stringify(view(original), null, 2)}\n</roteiro_original>\n\n<roteiro_reescrito>\n${JSON.stringify(rewritten, null, 2)}\n</roteiro_reescrito>\n\n<apontamentos_codex>\n${JSON.stringify(codex.issues, null, 2)}\n</apontamentos_codex>\n\n<apontamentos_gemini>\n${JSON.stringify(gemini.issues, null, 2)}\n</apontamentos_gemini>\n\nDevolva o roteiro final completo e, em reasons, o motivo de cada beat que ficou diferente do roteiro ORIGINAL.`,
      schema: REASONS_SCHEMA,
    });
    apiEquivalentUsd += consolidated.apiEquivalentUsd;
    const final = keepStructure(original, consolidated.data.script);
    writeJson(scriptPath, final);

    const reasons = new Map(consolidated.data.reasons.map((r) => [`${r.sceneId}:${r.beatIndex}`, r.motivo]));
    const changes: Change[] = diff(original, final).map((c) => ({ ...c, motivo: reasons.get(`${c.sceneId}:${c.beat}`) ?? '' }));
    writeJson(join(dir, 'idioma.json'), { glossaryVersion, reviewers, codex: codex.issues, gemini: gemini.issues, changes });
    const flaggedBy = (sceneId: string, beat: number) =>
      [codex.issues.some((i) => i.sceneId === sceneId && i.beatIndex === beat) ? 'Codex' : '', gemini.issues.some((i) => i.sceneId === sceneId && i.beatIndex === beat) ? 'Gemini' : '']
        .filter(Boolean)
        .join(' + ') || 'reescrita do Claude';
    const md = [
      '# Revisão de idioma (pt-BR de dev brasileiro)',
      '',
      `Glossário v${glossaryVersion} (\`presets/glossario-ptbr.json\`). Claude reescreveu; ${reviewers.map((r) => `${reviewerLabel[r]} apontou ${(r === 'codex' ? codex : gemini).issues.length}`).join(' e ')} trecho(s), de forma independente; o Claude consolidou. Roteiro antes da etapa: \`02-script/script.pre-idioma.json\`.`,
      '',
      `## O que mudou (${changes.length})`,
      '',
      '| Cena | Beat | Campo | Antes | Depois | Apontado por | Motivo |',
      '|---|---:|---|---|---|---|---|',
      ...changes.map((c) => `| ${c.sceneId} | ${c.beat} | ${c.campo} | ${c.antes.replace(/\|/g, '\\|')} | ${c.depois.replace(/\|/g, '\\|')} | ${flaggedBy(c.sceneId, c.beat)} | ${c.motivo.replace(/\|/g, '\\|')} |`),
      '',
      '## Apontamentos descartados na consolidação',
      '',
      ...[...codex.issues.map((i) => ({ ...i, by: 'Codex' })), ...gemini.issues.map((i) => ({ ...i, by: 'Gemini' }))]
        .filter((i) => !changes.some((c) => c.sceneId === i.sceneId && c.beat === i.beatIndex))
        .map((i) => `- ${i.by}, ${i.sceneId}/${i.beatIndex}: "${i.excerpt}": ${i.issue}`),
      '',
    ].join('\n');
    writeFileSync(join(dir, 'idioma.md'), md);
    return changes;
  });

  recordMetric(slug, {
    step: '03b-idioma',
    startedAt,
    seconds,
    provider: 'claude -p (reescrita + consolidação) + revisores independentes',
    fallback: false,
    costUsd,
    apiEquivalentUsd,
    notes: [`${value.length} trecho(s) alterado(s)`, ...notes],
  });
  log('idioma', `${value.length} change(s) -> out/${slug}/03-factcheck/idioma.md`);
  return value;
}

if (isMain(import.meta.url)) await reviewLanguage(slugArg());
