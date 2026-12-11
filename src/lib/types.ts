export type Hook = { archetype: string; verbal: string; onScreenText: string; firstFrame: string; why: string };

export type BeatVisual = 'new' | 'punch-in' | 'pan' | 'pull-out' | 'diagram';

// A beat is one shot: 5-12 spoken words, one visual change, optional kinetic keyword.
export type Beat = { text: string; keyword: string; visual: BeatVisual; imagePrompt: string; diagramBrief: string };

export type SceneRole = 'hook' | 'tensao' | 'ideia' | 'reengate' | 'payoff' | 'conclusao';

export type Scene = {
  id: string;
  role: SceneRole;
  inShortCut?: boolean; // legacy (long+short era): scenes marked false are left out of the video
  claims: string[];
  beats: Beat[];
  narration: string; // derived: beats joined
};

export type Script = {
  hooks: Hook[];
  chosenHook: number;
  chosenWhy: string;
  pontoFocal?: string; // the one idea the viewer must keep, stated explicitly; the 'conclusao' scene delivers it
  videoTitle: string;
  description: string;
  hashtags: string[];
  scenes: Scene[];
};

export type WordTiming = { word: string; start: number; end: number };

export type SceneTiming = {
  id: string;
  audioFile: string; // relative to out/<slug>
  duration: number; // seconds of speech
  words: WordTiming[]; // relative to the scene audio
  beatStarts: number[]; // seconds, relative to the scene audio, one per beat
  hash?: string; // narration text + voice settings: an unchanged scene reuses its audio
};

export type Narration = {
  provider: string;
  fallback: boolean;
  totalSeconds: number; // sum of scene audio, without gaps
  scenes: SceneTiming[];
  closing?: { text: string; audioFile: string; duration: number; words: WordTiming[]; hash?: string };
};

export type Visual = {
  id: string; // <sceneId>-b<beat>
  sceneId: string;
  beat: number;
  kind: 'photo' | 'illustration' | 'diagram';
  file: string;
  provider: string;
  fallback: boolean;
  hash: string;
  qa?: 'ok' | 'flagged'; // automatic seam check result; flagged = still suspicious after all retries
};

export function withNarration(script: Script): Script {
  return {
    ...script,
    scenes: script.scenes.map((scene) => ({ ...scene, narration: scene.beats.map((b) => b.text.trim()).join(' ') })),
  };
}
