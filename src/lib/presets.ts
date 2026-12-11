// Versioned style catalogs (presets/imagem.json, presets/legenda.json) and the choice made for each video.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { outDir, readJson, ROOT, writeJson } from './common.js';

export type ImagePreset = {
  id: string;
  nome: string;
  descricao: string;
  prompt: string;
  evitar: string;
  paleta: { fundo: string; tinta: string; destaque: string; apoio: string };
};

export type CaptionPreset = {
  id: string;
  nome: string;
  descricao: string;
  fonte: string;
  fonteLegenda?: string;
  peso: number;
  pesoLegenda?: number;
  caixaAlta: boolean;
  destaque: string;
  barraKeyword: string;
  animacaoKeyword: 'pop' | 'slide-up' | 'zoom-blur' | 'typewriter';
  estiloLegenda: 'contorno' | 'caixa-clara' | 'sombra' | 'faixa-escura';
};

type Catalog<T> = { version: number; updated: string; presets: T[]; padrao: string; previewTheme?: string };

export function imageCatalog(): Catalog<ImagePreset> {
  return readJson(join(ROOT, 'presets', 'imagem.json'));
}

export function captionCatalog(): Catalog<CaptionPreset> {
  return readJson(join(ROOT, 'presets', 'legenda.json'));
}

export type PresetChoice = {
  imagem: string;
  legenda: string;
  imagemVersion: number;
  legendaVersion: number;
  chosenBy: string; // 'revisor' at the style gate, or 'padrao' when nobody chose
  chosenAt: string;
};

export function savePresetChoice(slug: string, imagem: string, legenda: string, chosenBy: string): PresetChoice {
  const img = imageCatalog();
  const cap = captionCatalog();
  if (!img.presets.some((p) => p.id === imagem)) throw new Error(`unknown image preset: ${imagem}`);
  if (!cap.presets.some((p) => p.id === legenda)) throw new Error(`unknown caption preset: ${legenda}`);
  const choice: PresetChoice = { imagem, legenda, imagemVersion: img.version, legendaVersion: cap.version, chosenBy, chosenAt: new Date().toISOString() };
  writeJson(join(outDir(slug), 'presets.json'), choice);
  return choice;
}

// The presets a video uses: its saved choice, else the catalog defaults (recorded as such).
export function presetsFor(slug: string): { choice: PresetChoice; imagem: ImagePreset; legenda: CaptionPreset } {
  const path = join(outDir(slug), 'presets.json');
  const img = imageCatalog();
  const cap = captionCatalog();
  const choice: PresetChoice = existsSync(path)
    ? readJson<PresetChoice>(path)
    : { imagem: img.padrao, legenda: cap.padrao, imagemVersion: img.version, legendaVersion: cap.version, chosenBy: 'padrao', chosenAt: new Date().toISOString() };
  const imagem = img.presets.find((p) => p.id === choice.imagem);
  const legenda = cap.presets.find((p) => p.id === choice.legenda);
  if (!imagem || !legenda) throw new Error(`preset not found in catalog: ${choice.imagem} / ${choice.legenda}`);
  return { choice, imagem, legenda };
}

export function imageStyleBlock(preset: ImagePreset): string {
  return `ART DIRECTION (follow strictly, every image of this video shares it): ${preset.prompt}
Avoid: ${preset.evitar}.`;
}
