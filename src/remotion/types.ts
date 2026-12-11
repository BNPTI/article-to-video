export type ShotMove = 'cut-in' | 'punch-in' | 'pan-left' | 'pan-right' | 'pull-out' | 'reveal' | 'drift';

export type Shot = {
  id: string;
  startFrame: number;
  durationFrames: number;
  image: string; // path under the bundle's public dir
  kind: 'photo' | 'illustration' | 'diagram';
  move: ShotMove;
  focusX: number; // 0..1, where punch-ins and zooms aim
  focusY: number;
  keyword: string;
  hook: boolean;
};

export type CaptionWord = { word: string; start: number; end: number; key: boolean };

export type AudioClip = { src: string; startFrame: number; volume: number };

export type CaptionStyle = {
  id: string;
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

export type VideoProps = {
  fps: number;
  durationInFrames: number;
  shots: Shot[];
  words: CaptionWord[];
  voice: AudioClip[];
  sfx: AudioClip[];
  palette: Record<string, string>;
  caption: CaptionStyle;
  timeline?: { sceneId: string; start: number; end: number }[]; // seconds, for the review page (not rendered)
};
