// Step 7: report with time and cost per step, fallbacks and the upload checklist.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES } from '../config.js';
import { presetsFor } from '../lib/presets.js';
import { claudeBilledByApi, loadKeys, log, outDir, readJson, slugArg, type StepMetric, isMain } from '../lib/common.js';
import type { Narration, Script, Visual } from '../lib/types.js';
import type { ArticleMeta } from './01-ingest.js';

const usd = (n: number) => `US$ ${n.toFixed(n < 0.1 && n > 0 ? 3 : 2).replace('.', ',')}`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

// The source lives here, not on screen: title, 2-3 line summary, article link and author, hashtags, AI notice.
export function buildDescription(meta: ArticleMeta, script: Script): string {
  const summary = script.description
    .replace(/\s*Fonte:[\s\S]*$/i, '') // legacy scripts ended the summary with the credit
    .trim();
  const hashtags = script.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
  return [
    script.videoTitle,
    '',
    summary,
    '',
    `Artigo original: "${meta.title}", de ${meta.author} (${meta.site})`,
    meta.url,
    '',
    hashtags,
    '',
    'Conteúdo gerado com IA: roteiro, narração e imagens produzidos com inteligência artificial a partir do artigo original, com revisão humana.',
    '',
  ].join('\n');
}

export function report(slug: string): string {
  const base = outDir(slug);
  const meta = readJson<ArticleMeta>(join(base, '01-ingest', 'meta.json'));
  const script = readJson<Script>(join(base, '02-script', 'script.json'));
  const narration = readJson<Narration>(join(base, '04-tts', 'narration.json'));
  const visuals = readJson<Visual[]>(join(base, '05-visuals', 'visuals.json'));
  const metrics = readJson<Record<string, StepMetric>>(join(base, 'metrics.json'));
  const outputs = readJson<Record<string, { file: string; seconds: number }>>(join(base, '06-render', 'outputs.json'));
  const keys = loadKeys();
  const presets = presetsFor(slug);

  const steps = Object.values(metrics).sort((a, b) => a.step.localeCompare(b.step));
  const totalSeconds = steps.reduce((n, m) => n + m.seconds, 0);
  const totalCost = steps.reduce((n, m) => n + m.costUsd, 0);
  const totalApiEq = steps.reduce((n, m) => n + (m.apiEquivalentUsd ?? 0), 0);
  const fallbacks = steps.filter((m) => m.fallback);
  const inVideo = new Set(script.scenes.filter((s) => s.inShortCut !== false).map((s) => s.id));
  const chars = script.scenes.filter((s) => inVideo.has(s.id)).reduce((n, s) => n + s.narration.length, 0);
  const used = visuals.filter((v) => inVideo.has(v.sceneId));
  const photos = used.filter((v) => v.kind !== 'diagram').length;
  const projected = (chars / 1000) * PRICES.elevenLabsPer1kChars + photos * PRICES.geminiImagePerImage;
  const factcheckSummary = existsSync(join(base, '03-factcheck', 'factcheck.md'))
    ? readFileSync(join(base, '03-factcheck', 'factcheck.md'), 'utf8').match(/Resumo: .*$/gm)?.pop() ?? ''
    : '';
  const beats = script.scenes.flatMap((s) => s.beats).length;
  const manualFixes = existsSync(join(base, '03-factcheck', 'factcheck.md')) && /Ajustes manuais/.test(readFileSync(join(base, '03-factcheck', 'factcheck.md'), 'utf8'));

  const description = buildDescription(meta, script);
  writeFileSync(join(base, 'description.txt'), description);

  const lines = [
    `# Relatório de produção: ${script.videoTitle}`,
    '',
    '## Saídas',
    '',
    '| Variante | Duração | Arquivo |',
    '|---|---:|---|',
    ...Object.entries(outputs).map(([name, o]) => `| ${name} | ${mmss(o.seconds)} | \`${o.file.replace(/^.*\/out\//, 'out/')}\` |`),
    '',
    `- **Estilo:** Short dinâmico (docs/estilo.md): ${beats} planos em ${script.scenes.filter((s) => s.inShortCut !== false).length} cenas, ${photos} imagens, ${used.length - photos} diagramas; sem nome de canal e sem tela de fonte`,
    `- **Descrição do upload:** \`out/${slug}/description.txt\` (título, resumo, link e autor do artigo, hashtags, aviso de IA)`,
    `- **Fonte:** ${meta.title}, ${meta.author} (${meta.site}), ${meta.url}`,
    `- **Presets:** imagem \`${presets.choice.imagem}\` (${presets.imagem.nome}), legenda \`${presets.choice.legenda}\` (${presets.legenda.nome}); catálogo v${presets.choice.imagemVersion}/v${presets.choice.legendaVersion}; escolhido por ${presets.choice.chosenBy}`,
    `- **Narração:** ${narration.provider}${narration.fallback ? ' (FALLBACK)' : ''}`,
    `- **Checagem de fatos (última rodada):** ${factcheckSummary.replace('Resumo: ', '')}${manualFixes ? '; as parciais foram corrigidas à mão depois (lista no fim do factcheck.md)' : ''} (detalhe em \`03-factcheck/factcheck.md\`)`,
    '',
    '## Hooks gerados (5)',
    '',
    '| | Arquétipo | Falado | Texto na tela | Primeiro quadro |',
    '|---|---|---|---|---|',
    ...script.hooks.map((h, i) => `| ${i === script.chosenHook ? '**escolhido**' : ''} | ${h.archetype} | ${h.verbal} | ${h.onScreenText} | ${h.firstFrame} |`),
    '',
    `Por que o escolhido: ${script.chosenWhy}`,
    '',
    '## Tempo e custo por etapa',
    '',
    '| Etapa | Tempo (última rodada) | Provedor | Fallback | Custo cobrado (todas as rodadas) | Equivalente em API (não cobrado) |',
    '|---|---:|---|---|---:|---:|',
    ...steps.map(
      (m) =>
        `| ${m.step}${(m.runs ?? 1) > 1 ? ` (${m.runs} rodadas)` : ''} | ${m.seconds.toFixed(0)} s | ${m.provider} | ${m.fallback ? 'sim' : 'não'} | ${usd(m.costUsd)} | ${m.apiEquivalentUsd ? usd(m.apiEquivalentUsd) : '-'} |`,
    ),
    `| **Total** | **${mmss(totalSeconds)}** | | | **${usd(totalCost)}** | ${usd(totalApiEq)} |`,
    '',
    claudeBilledByApi()
      ? 'O Claude rodou com ANTHROPIC_API_KEY: as chamadas foram cobradas por token e já estão somadas no custo cobrado.'
      : 'Roteiro, checagem e SVGs rodam pelas CLIs `claude` (e `codex`, se instalado) com as assinaturas de quem roda: custo marginal zero. A coluna de equivalente em API mostra quanto custaria a mesma chamada por API, só para referência.',
    '',
    `**Custo de referência deste vídeo do zero:** ~${usd(projected)} (ElevenLabs ${chars} caracteres a ${usd(PRICES.elevenLabsPer1kChars)}/1k + ${photos} imagens a ${usd(PRICES.geminiImagePerImage)}), sem contar refações de imagem.`,
    '',
    '## O que foi fallback',
    '',
    ...(fallbacks.length ? fallbacks.flatMap((m) => (m.notes ?? []).filter((n) => /FALLBACK/.test(n)).map((n) => `- ${m.step}: ${n}`)) : ['- Nada: todas as etapas rodaram no caminho principal.']),
    ...(keys.gemini ? [] : ['- Sem `GEMINI_API_KEY`: imagens desenhadas pelo Claude em SVG (fallback).']),
    '',
    '## Notas das etapas',
    '',
    ...steps.flatMap((m) => (m.notes ?? []).map((n) => `- ${m.step}: ${n}`)),
    '',
    '## Checklist de upload (manual)',
    '',
    '- **Marcar como conteúdo gerado/alterado por IA** em todas as redes: YouTube ("Conteúdo alterado ou sintético" = Sim), TikTok ("Conteúdo gerado por IA"), Instagram ("Rótulo de IA").',
    `- Título: ${script.videoTitle}`,
    '- Descrição: colar o `description.txt` inteiro (já tem fonte, link, hashtags e aviso de IA).',
    '- Sem marca da empresa, sem nome pessoal, sem nome de canal no vídeo; imagens próprias (nenhuma figura do artigo reutilizada).',
    '- Não publicar antes da revisão humana do vídeo e do `factcheck.md`.',
    '',
  ];
  const md = lines.join('\n');
  writeFileSync(join(base, 'report.md'), md);
  log('report', `out/${slug}/report.md`);
  return md;
}

if (isMain(import.meta.url)) report(slugArg());
