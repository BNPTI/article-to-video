// Types of what gui/server.ts returns, and the calls the pages make.
export type Gate = 'roteiro' | 'presets' | 'revisao-final';
export type Stage = 'roteiro' | 'estilo' | 'producao' | 'revisao' | 'publicacao';
export type Platform = 'youtube' | 'instagram' | 'tiktok';

export type Publicacao = {
  links: Partial<Record<Platform, string>>;
  metrics: { platform: Platform; views?: number; retentionPercent?: number; averageViewSeconds?: number; likes?: number; measuredAt: string }[];
};

export type VideoSummary = {
  slug: string;
  title: string;
  article: { url: string; author: string; site: string; institution: string };
  phase: 'A' | 'B' | 'C' | 'concluido';
  stage: Stage;
  waiting: Gate | null;
  decisionPending: boolean;
  running: { command: string[]; since: string } | null;
  progress: { stage: string; message: string; at: string } | null;
  error: { message: string; at: string; command: string[] } | null;
  controller: 'gui' | 'agente';
  waiter: { pid: number; kind: 'claude-code' | 'terminal'; since: string } | null;
  costUsd: number;
  seconds: number | null;
  presets: { imagem: string; legenda: string } | null;
  publicacao: Publicacao;
  createdAt: string;
  updatedAt: string;
};

export type Beat = { text: string; keyword: string; visual: string; imagePrompt: string; diagramBrief: string };
export type Scene = { id: string; role: string; claims: string[]; beats: Beat[]; narration: string };
export type Hook = { archetype: string; verbal: string; onScreenText: string; firstFrame: string; why: string };
export type Script = {
  hooks: Hook[];
  chosenHook: number;
  chosenWhy: string;
  pontoFocal?: string;
  videoTitle: string;
  description: string;
  hashtags: string[];
  scenes: Scene[];
};
export type Check = { sceneId: string; claim: string; verdict: 'confirmada' | 'parcial' | 'sem_suporte' | 'distorcida'; evidence: string; note: string; suggestedFix: string };
export type Pronuncia = { termo: string; fala: string; confianca: 'alta' | 'media' | 'baixa' | 'desconhecida'; avaliacao: string; cenas: string[]; audioUrl: string | null };
export type GateRequest = { gate: Gate; revision: number; openedAt: string; summary: string; applies?: string; note?: string };
export type BeatEdit = { index: number; text: string; keyword?: string | null };
export type SceneInput = { sceneId: string; comment?: string | null; beats?: BeatEdit[] };
export type PronunciationVerdict = { term: string; verdict: 'ok' | 'alterar'; spoken?: string | null };
export type Decision = {
  gate: Gate;
  revision: number;
  decidedAt: string;
  ref: string;
  by: 'gui' | 'cli';
  verdict?: 'aprovado' | 'ajustes';
  comment?: string;
  scenes?: SceneInput[];
  pronunciations?: PronunciationVerdict[];
  imagem?: string;
  legenda?: string;
};
export type StepMetric = { step: string; seconds: number; provider: string; fallback: boolean; costUsd: number; runs?: number; apiEquivalentUsd?: number; notes?: string[] };

export type VideoDetail = VideoSummary & {
  history: { at: string; event: string }[];
  requests: Record<Gate, GateRequest | null>;
  decision: Decision | null;
  decisions: { decision: Decision; summary: string; processedAt: string }[];
  meta: { title: string; author: string; site: string; url: string; published?: string } | null;
  authority: { atribuicaoSugerida: string; instituicao: string; autores: { nome: string; papel: string }[]; fontesDosDados: { descricao: string }[]; ressalvas: string } | null;
  script: Script | null;
  factcheck: { checks: Check[]; framingIssues: { sceneId: string; issue: string }[]; summary: string } | null;
  factcheckResumo: string | null;
  atribuicao: string | null;
  idioma: { changes: { sceneId: string; beat: number; campo: string; antes: string; depois: string; motivo: string }[]; reviewers?: string[] } | null;
  pronuncias: Pronuncia[];
  locks: { sceneId: string; text: string; origem: string }[];
  presetChoice: { imagem: string; legenda: string; chosenBy: string } | null;
  video: { url: string; seconds: number } | null;
  timeline: { sceneId: string; start: number; end: number }[] | null;
  description: string | null;
  contactSheet: string | null;
  report: string | null;
  costs: { steps: StepMetric[]; totalUsd: number; apiEquivalentUsd: number };
  log: { file: string; lines: string[] } | null;
};

export type PresetCard = { id: string; nome: string; descricao: string; preview: string | null };
export type Catalog = { imagem: { version: number; padrao: string; presets: PresetCard[] }; legenda: { version: number; padrao: string; presets: PresetCard[] } };

async function call<T>(method: string, path: string, data?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: data ? { 'content-type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${response.status}`);
  return payload as T;
}

export const api = {
  list: () => call<{ items: VideoSummary[] }>('GET', '/api/videos'),
  catalog: () => call<Catalog>('GET', '/api/catalogo'),
  detail: (slug: string) => call<VideoDetail>('GET', `/api/videos/${slug}`),
  create: (url: string) => call<{ slug: string; existing: boolean }>('POST', '/api/videos', { url }),
  decide: (slug: string, input: Omit<Decision, 'decidedAt' | 'ref' | 'by'>) => call<{ started: boolean; controller: string }>('POST', `/api/videos/${slug}/decisao`, input),
  applyNow: (slug: string) => call('POST', `/api/videos/${slug}/aplicar`),
  retry: (slug: string) => call('POST', `/api/videos/${slug}/tentar-de-novo`),
  setController: (slug: string, controller: 'gui' | 'agente') => call('POST', `/api/videos/${slug}/controle`, { controller }),
  publish: (slug: string, platform: Platform, url: string) => call<Publicacao>('POST', `/api/videos/${slug}/publicacao`, { platform, url }),
  metrics: (slug: string, input: Record<string, unknown>) => call<Publicacao>('POST', `/api/videos/${slug}/metricas`, input),
};

// ---------- formatting ----------

export const usd = (n: number) => `US$ ${n.toFixed(n > 0 && n < 0.1 ? 3 : 2).replace('.', ',')}`;
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const int = (n: number) => n.toLocaleString('pt-BR');

export const STAGES: { key: Stage; label: string }[] = [
  { key: 'roteiro', label: 'Roteiro' },
  { key: 'estilo', label: 'Estilo' },
  { key: 'producao', label: 'Produção' },
  { key: 'revisao', label: 'Revisão final' },
  { key: 'publicacao', label: 'Publicação' },
];

export const PLATFORM_LABEL: Record<Platform, string> = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' };

// Who has the next move, in words.
export function status(v: VideoSummary): { tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral'; label: string } {
  if (v.error) return { tone: 'danger', label: 'Erro no pipeline' };
  if (v.running) return { tone: 'info', label: 'Pipeline trabalhando' };
  if (v.phase === 'concluido') return Object.keys(v.publicacao.links).length ? { tone: 'success', label: 'Publicado' } : { tone: 'success', label: 'Aprovado' };
  if (v.waiting && v.decisionPending) return { tone: 'neutral', label: v.controller === 'agente' ? 'Decisão com o agente' : 'Decisão enviada' };
  if (v.waiting) return { tone: 'warning', label: 'Aguardando você' };
  return { tone: 'info', label: 'Iniciando' };
}
