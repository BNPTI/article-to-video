// Step 2: write the beat-by-beat script with Claude Code headless (subscription, no API key).
// Style rules: docs/estilo.md. Optional human notes: out/<slug>/review-notes.md.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VIDEO } from '../config.js';
import { claudeJson } from '../lib/claude.js';
import { log, outDir, readJson, recordMetric, ROOT, slugArg, timed, writeJson, isMain } from '../lib/common.js';
import { locksPrompt } from '../lib/locks.js';
import { withNarration, type Script } from '../lib/types.js';
import type { ArticleMeta } from './01-ingest.js';

const BEAT = {
  type: 'object',
  additionalProperties: false,
  required: ['text', 'keyword', 'visual', 'imagePrompt', 'diagramBrief'],
  properties: {
    text: { type: 'string', description: 'pt-BR spoken words of this beat, 5 to 12 words; beats of a scene read as continuous narration' },
    keyword: { type: 'string', description: 'pt-BR kinetic on-screen keyword, 1 to 3 words (hook: 3 to 7), or empty string for no text' },
    visual: { type: 'string', enum: ['new', 'punch-in', 'pan', 'pull-out', 'diagram'], description: 'new image, a camera move on the previous image, or a drawn diagram' },
    imagePrompt: {
      type: 'string',
      description:
        'only when visual=new: English description of WHAT the image shows (subject, action, setting, the one visual metaphor, camera framing); do NOT describe the art style, it comes from the video style preset; anonymous people; no text; else empty',
    },
    diagramBrief: { type: 'string', description: 'only when visual=diagram: what to draw (pt-BR labels, numbers from the article); else empty' },
  },
} as const;

export const SCRIPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['hooks', 'chosenHook', 'chosenWhy', 'pontoFocal', 'videoTitle', 'description', 'hashtags', 'scenes'],
  properties: {
    hooks: {
      type: 'array',
      minItems: 5,
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['archetype', 'verbal', 'onScreenText', 'firstFrame', 'why'],
        properties: {
          archetype: { type: 'string', description: 'pt-BR archetype name (contraste, número, pergunta, contraintuitivo, consequência...)' },
          verbal: { type: 'string', description: 'pt-BR spoken hook, under 2 seconds (max ~10 words)' },
          onScreenText: { type: 'string', description: 'pt-BR on-screen text, 3 to 7 words, sharpens the verbal line' },
          firstFrame: { type: 'string', description: 'pt-BR: what the first frame shows, moving from frame 0' },
          why: { type: 'string', description: 'pt-BR: one line on why it works or its risk' },
        },
      },
    },
    chosenHook: { type: 'integer', minimum: 0, maximum: 4 },
    chosenWhy: { type: 'string' },
    pontoFocal: {
      type: 'string',
      description: 'pt-BR, one sentence: the single idea the viewer must keep after watching (what a senior dev would pass to a colleague over coffee). The last scene (role conclusao) delivers it.',
    },
    videoTitle: { type: 'string', description: 'pt-BR upload title, max 70 chars, honest' },
    description: { type: 'string', description: 'pt-BR upload summary, 2 to 3 short lines, no source, no hashtags (the pipeline adds source, link, hashtags and the AI notice)' },
    hashtags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    scenes: {
      type: 'array',
      minItems: 3,
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'role', 'claims', 'beats'],
        properties: {
          id: { type: 'string', description: 's01, s02, ...' },
          role: { type: 'string', enum: ['hook', 'tensao', 'ideia', 'reengate', 'payoff', 'conclusao'] },
          claims: { type: 'array', items: { type: 'string' }, description: 'factual claims (pt-BR) about the article made in this scene' },
          beats: { type: 'array', minItems: 2, maxItems: 10, items: BEAT },
        },
      },
    },
  },
} as const;

export function scriptSystemPrompt(): string {
  const style = readFileSync(join(ROOT, 'docs', 'estilo.md'), 'utf8');
  return `Você é roteirista de Shorts explicativos sobre IA, num canal neutro: sem nome de canal, marca ou apresentador.
Público: profissionais de uma empresa de software, de devs a analistas de negócio; a maioria assiste sem som no celular e decide em 2 segundos se fica.
Objetivo: o espectador ENTENDER o conceito central do artigo e chegar até o fim.

Guia de estilo obrigatório (siga à risca):
<estilo>
${style}
</estilo>

Regras de conteúdo:
- Português do Brasil coloquial, frases curtas, fale com "você". Termo técnico em inglês só se for o nome do conceito, explicado na hora.
- Fale como um dev brasileiro fala no dia a dia, não como tradução do inglês. Proibido decalque literal: "carimbar PR" não existe; o que existe é "dar LGTM sem ler", "aprovar no automático", "subir PR", "fazer o merge", "pedir review", "quebrar em produção", "dar rollback". Em dúvida entre a forma traduzida e o jargão que o time usa, fique com o jargão.
- Pronúncia: escreva termos em inglês e siglas na grafia normal (LGTM, PR, deploy); o pipeline converte para a forma falada por um dev brasileiro (LGTM vira "lúks gud tu mi", PR vira "pê érre") pelo glossário presets/glossario-ptbr.json. Prefira termos que o glossário conhece; evite jargão raro em pt-BR (fix-forward, eval) quando houver forma brasileira natural ("avaliação", "corrigir em cima"), porque ele vira dúvida de pronúncia na revisão.
- Números: não use "uns" antes de número ("uns 45 dias", "uns 23%"), que soa estranho e vago. Se o número é exato, ou se o próprio título do artigo o afirma, diga direto ("a cada 45 dias"). Se a aproximação importa para o sentido, use "quase", "cerca de" ou "mais de". Prefira o número concreto do artigo ("de 4,9 para 1,6") a frações vagas.
- Parafraseie sempre; nunca traduza trechos do artigo. Não invente fatos, números ou exemplos atribuídos ao artigo. Metáforas são suas e devem soar como metáfora.
- Não cite empresa empregadora do público, nome de canal, nem pessoas além do autor do artigo. Hashtags só de tema.
- Autoridade da fonte: diga CEDO, no hook ou no beat logo depois (nos primeiros ~6 s), quem fez o estudo ou escreveu e de onde vêm os números, usando a ficha <autoridade>. Quando a ficha identificar a instituição, o NOME DELA vem primeiro e é o que dá peso (ex.: "a Anthropic mediu...", "num teste interno da Anthropic...", "na Anthropic, os PRs dobravam..."); o nome do autor é opcional. Genérico ("um estudo", "uma empresa", "um blog") é proibido. Nunca invente cargo (engenheiro, pesquisador) nem fonte que a ficha não traga; se ela não identificar instituição, cite o autor e o veículo. A frase de atribuição tem que soar natural, integrada ao hook ou ao beat seguinte, sem virar uma frase solta de crédito. Ao trazer um número novo, lembre de onde ele vem ("no teste deles", "nos dados de incidentes da equipe").
- Gere 5 hooks de arquétipos diferentes, passe cada um pelo checklist do guia e escolha o melhor em chosenHook. A cena s01 tem role "hook" e o primeiro beat dela fala exatamente o hook escolhido, com keyword igual ao onScreenText dele e visual "new" com imagem em movimento que funcione sem som.
- Voz com autoridade, em primeira pessoa: o narrador leu o artigo, entendeu e concorda; ele fala as ideias como dele, para o espectador. Proibido narrar de fora, como quem lê um texto: nada de "para o autor", "o autor diz", "segundo o artigo", "o artigo mostra", "ele explica". Errado: "Para o autor, só colocar uma IA no review não basta." Certo: "Só colocar uma IA no review não basta." A atribuição da fonte aparece só no começo, como dado ("Na Anthropic, os PRs dobravam..."), nunca como opinião de terceiro.
- Conclusão obrigatória: declare em pontoFocal a ÚNICA ideia que deve ficar com quem assistiu. A última cena tem role "conclusao" e entrega essa ideia numa frase (no máximo um parágrafo curto, até 30 palavras), como um dev sênior que leu o artigo e passa o recado para o colega no café: reflexão ou mensagem direta, sem detalhe técnico, sem número novo e sem como fazer. Depois dela o pipeline fala, curtíssimo, a frase da descrição; não a escreva.
- O vídeo é um Short de 45 a 60 s (não existe versão longa: quem quiser se aprofundar lê o artigo). Estrutura: hook → tensão → 1 a 2 ideias (cada uma com mini-payoff) com um reengate curto → payoff → conclusão. Não escreva cena nem frase de fonte: o pipeline fala sozinho, no fim, "${VIDEO.closingLine}" e põe a fonte na descrição. A conclusão pode conversar com o hook.
- Narração total entre ${Math.round(VIDEO.targetSeconds * 2.55)} e ${Math.round(VIDEO.targetSeconds * 2.85)} palavras. Beats de 5 a 12 palavras (2 a 4 s falados); corte quando a ideia muda.
- Visual: descreva em imagePrompt só o conteúdo da imagem (assunto, ação, cenário, a metáfora visual, enquadramento), nunca o estilo artístico: o estilo vem de um preset escolhido depois pelo revisor e vale para todas as imagens. O primeiro beat de toda cena é "new" (ou "diagram"). Depois alterne "new" com movimentos de câmera ("punch-in", "pan", "pull-out") sobre a imagem anterior; no máximo 2 beats seguidos sem imagem nova. No total, entre 8 e 13 imagens novas. "diagram" só quando um gráfico ou fluxo simples for essencial, no máximo 1 no vídeo.
- keyword: 1 a 3 palavras que resumem o beat, em cerca de metade dos beats; deixe vazio nos outros. Nunca repita a legenda inteira.
- Escreva números como dígitos (23%, 6 mil tokens) e nomes de modelos como no artigo.`;
}

export async function writeScript(slug: string, opts: { revise?: boolean } = {}): Promise<Script> {
  const base = outDir(slug);
  const meta = readJson<ArticleMeta>(join(base, '01-ingest', 'meta.json'));
  const article = readFileSync(join(base, '01-ingest', 'article.md'), 'utf8');
  const authorityPath = join(base, '01-ingest', 'authority.json');
  const authority = existsSync(authorityPath) ? readFileSync(authorityPath, 'utf8') : '';
  const notesPath = join(base, 'review-notes.md');
  const notes = existsSync(notesPath) ? readFileSync(notesPath, 'utf8') : '';
  const dir = outDir(slug, '02-script');
  const prompt = `Artigo-fonte: "${meta.title}", de ${meta.author} (${meta.site}), ${meta.url}.

<artigo>
${article}
</artigo>
${authority ? `\nFicha de autoridade da fonte (extraída do artigo; use para a atribuição):\n<autoridade>\n${authority}\n</autoridade>\n` : ''}${notes ? `\nNotas da revisão humana de versões anteriores (obrigatório respeitar):\n<notas>\n${notes}\n</notas>\n` : ''}
${opts.revise && existsSync(join(base, '02-script', 'script.json')) ? `Roteiro atual, já revisado pelo revisor humano (reescreva A PARTIR DELE: mantenha o que ele aprovou ou editou, os fatos, a atribuição, os visuais e os ids que continuarem fazendo sentido; mude o que as regras e as notas pedem):\n<roteiro_atual>\n${readFileSync(join(base, '02-script', 'script.json'), 'utf8')}\n</roteiro_atual>\n\nReescreva o roteiro inteiro no formato pedido.` : 'Escreva o roteiro no formato pedido.'}${locksPrompt(slug)}`;

  const { value, seconds, startedAt } = await timed(() => claudeJson<Script>({ system: scriptSystemPrompt(), prompt, schema: SCRIPT_SCHEMA }));
  const script = withNarration(value.data);
  writeJson(join(dir, 'script.v1.json'), script);
  writeJson(join(dir, 'script.json'), script);
  const words = script.scenes.reduce((n, s) => n + s.narration.split(/\s+/).length, 0);
  const images = script.scenes.flatMap((s) => s.beats).filter((b) => b.visual === 'new').length;
  recordMetric(slug, {
    step: '02-script',
    startedAt,
    seconds,
    provider: `claude -p (${value.model}, assinatura)`,
    fallback: false,
    costUsd: 0,
    apiEquivalentUsd: value.apiEquivalentUsd,
    notes: [`${script.scenes.length} cenas, ${script.scenes.flatMap((s) => s.beats).length} beats, ${images} imagens novas, ${words} palavras`, `hook escolhido: "${script.hooks[script.chosenHook]?.verbal}"`],
  });
  log('script', `${script.scenes.length} scenes, ${words} words, ${images} new images, ${seconds.toFixed(0)}s`);
  return script;
}

if (isMain(import.meta.url)) await writeScript(slugArg(), { revise: process.argv.includes('--revisar') });
