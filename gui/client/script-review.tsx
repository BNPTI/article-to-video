// Gate 1: the script. Hook and alternatives, scenes with narration, on-screen text and visual idea, the fact-check
// per scene and the pronunciation chips; approve, approve with edits per beat, or ask for changes per scene.
import { useMemo, useState } from 'react';
import { api, type BeatEdit, type Check, type Pronuncia, type PronunciationVerdict, type Scene, type SceneInput, type VideoDetail } from './api';
import { Alert, Badge, Button, Card, Disclosure, Icon, PlayButton, type Tone } from './ui';

const ROLE: Record<string, string> = { hook: 'Gancho', tensao: 'Tensão', ideia: 'Ideia', reengate: 'Reengate', payoff: 'Payoff', conclusao: 'Conclusão' };
const VISUAL: Record<string, string> = { new: 'Imagem nova', 'punch-in': 'Aproxima', pan: 'Panorâmica', 'pull-out': 'Afasta', diagram: 'Diagrama' };
const VERDICT: Record<Check['verdict'], { label: string; tone: Tone }> = {
  confirmada: { label: 'Confirmada', tone: 'success' },
  parcial: { label: 'Parcial', tone: 'warning' },
  sem_suporte: { label: 'Sem suporte', tone: 'danger' },
  distorcida: { label: 'Distorcida', tone: 'danger' },
};

type Draft = { comment: string; editing: boolean; beats: Record<number, { text: string; keyword: string }> };
const emptyDraft = (): Draft => ({ comment: '', editing: false, beats: {} });

function edited(scene: Scene, draft?: Draft): BeatEdit[] {
  if (!draft) return [];
  return Object.entries(draft.beats)
    .map(([i, v]) => ({ index: Number(i), ...v }))
    .filter(({ index, text, keyword }) => {
      const b = scene.beats[index];
      return b && (text.trim() !== b.text.trim() || keyword.trim() !== (b.keyword ?? '').trim());
    })
    .map(({ index, text, keyword }) => ({ index, text: text.trim(), keyword: keyword.trim() || null }));
}

function Chips({ items, verdicts, readOnly, onChange }: { items: Pronuncia[]; verdicts: Record<string, PronunciationVerdict>; readOnly: boolean; onChange: (term: string, v: PronunciationVerdict | null) => void }) {
  if (!items.length) return null;
  return (
    <div className="chips">
      <span className="chips-label">Pronúncia</span>
      {items.map((p) => {
        const doubt = p.confianca === 'baixa' || p.confianca === 'desconhecida';
        const v = verdicts[p.termo];
        return (
          <div key={p.termo} className={`chip${doubt ? ' chip-doubt' : ''}${v?.verdict === 'alterar' ? ' chip-changed' : ''}`} title={p.avaliacao}>
            {p.audioUrl && <PlayButton src={p.audioUrl} label={`a pronúncia de ${p.termo}`} />}
            <span className="chip-term">{p.termo}</span>
            <span className="chip-spoken">“{v?.verdict === 'alterar' && v.spoken ? v.spoken : p.fala}”</span>
            {doubt && <Badge tone="warning">dúvida</Badge>}
            {!readOnly &&
              (v?.verdict === 'alterar' ? (
                <span className="chip-edit">
                  <input aria-label={`Como falar ${p.termo}`} value={v.spoken ?? ''} placeholder="como falar" onChange={(e) => onChange(p.termo, { term: p.termo, verdict: 'alterar', spoken: e.target.value })} />
                  <button type="button" className="link" onClick={() => onChange(p.termo, null)}>
                    desfazer
                  </button>
                </span>
              ) : (
                <button type="button" className="link" onClick={() => onChange(p.termo, { term: p.termo, verdict: 'alterar', spoken: p.fala })}>
                  alterar
                </button>
              ))}
          </div>
        );
      })}
    </div>
  );
}

function SceneCard({
  scene,
  checks,
  draft,
  readOnly,
  pronunciations,
  verdicts,
  onDraft,
  onPronunciation,
}: {
  scene: Scene;
  checks: Check[];
  draft: Draft;
  readOnly: boolean;
  pronunciations: Pronuncia[];
  verdicts: Record<string, PronunciationVerdict>;
  onDraft: (d: Draft) => void;
  onPronunciation: (term: string, v: PronunciationVerdict | null) => void;
}) {
  const failing = checks.filter((c) => c.verdict !== 'confirmada').length;
  const setBeat = (index: number, patch: Partial<{ text: string; keyword: string }>) => {
    const b = scene.beats[index];
    const current = draft.beats[index] ?? { text: b.text, keyword: b.keyword ?? '' };
    onDraft({ ...draft, beats: { ...draft.beats, [index]: { ...current, ...patch } } });
  };
  return (
    <Card
      className="scene"
      title={
        <>
          <span className="mono muted">{scene.id}</span> {ROLE[scene.role] ?? scene.role}
        </>
      }
      aside={checks.length > 0 && <Badge tone={failing ? 'warning' : 'success'}>{failing ? `${failing} ponto(s) na checagem` : 'Checagem ok'}</Badge>}
    >
      <ol className="beats">
        {scene.beats.map((beat, index) => {
          const e = draft.beats[index];
          return (
            <li key={index}>
              {draft.editing ? (
                <div className="stack-sm">
                  <textarea aria-label={`Narração do trecho ${index + 1}`} rows={2} value={e?.text ?? beat.text} onChange={(ev) => setBeat(index, { text: ev.target.value })} />
                  <input aria-label={`Texto na tela do trecho ${index + 1}`} placeholder="Texto na tela (opcional)" value={e?.keyword ?? beat.keyword ?? ''} onChange={(ev) => setBeat(index, { keyword: ev.target.value })} />
                </div>
              ) : (
                <>
                  <p className="narration">{beat.text}</p>
                  {beat.keyword && (
                    <p className="small">
                      <span className="muted">Na tela: </span>
                      <strong>{beat.keyword}</strong>
                    </p>
                  )}
                </>
              )}
              <p className="small muted clamp">
                <span className="visual-tag">{VISUAL[beat.visual] ?? beat.visual}</span>
                {beat.imagePrompt && ` · ${beat.imagePrompt}`}
                {beat.diagramBrief && ` · ${beat.diagramBrief}`}
              </p>
            </li>
          );
        })}
      </ol>
      <Chips items={pronunciations} verdicts={verdicts} readOnly={readOnly} onChange={onPronunciation} />
      {checks.length > 0 && (
        <Disclosure summary={`Checagem de fatos (${checks.length})`} open={failing > 0}>
          <ul className="checks">
            {checks.map((c, i) => (
              <li key={i}>
                <div className="row-start">
                  <Badge tone={VERDICT[c.verdict].tone}>{VERDICT[c.verdict].label}</Badge>
                  <span>{c.claim}</span>
                </div>
                {c.note && <p className="small muted">{c.note}</p>}
                {c.evidence && <p className="small muted italic">Artigo: “{c.evidence}”</p>}
                {c.suggestedFix && <p className="small">Sugestão: {c.suggestedFix}</p>}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {!readOnly && (
        <div className="stack-sm">
          <div className="row-between">
            <label htmlFor={`c-${scene.id}`} className="label">
              Comentário para esta cena
            </label>
            <Button size="sm" variant="ghost" onClick={() => onDraft(draft.editing ? { ...draft, editing: false, beats: {} } : { ...draft, editing: true })}>
              {draft.editing ? 'Desfazer edição' : 'Editar texto'}
            </Button>
          </div>
          <textarea id={`c-${scene.id}`} rows={2} placeholder="Opcional: o que mudar nesta cena" value={draft.comment} onChange={(e) => onDraft({ ...draft, comment: e.target.value })} />
        </div>
      )}
    </Card>
  );
}

export function ScriptReview({ video, onDone }: { video: VideoDetail; onDone: () => void }) {
  const script = video.script;
  const request = video.requests.roteiro;
  const open = video.waiting === 'roteiro' && !video.decisionPending && !video.running;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [verdicts, setVerdicts] = useState<Record<string, PronunciationVerdict>>({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checks = useMemo(() => {
    const map = new Map<string, Check[]>();
    for (const c of video.factcheck?.checks ?? []) map.set(c.sceneId, [...(map.get(c.sceneId) ?? []), c]);
    return map;
  }, [video.factcheck]);

  if (!script || !request) {
    return (
      <Card>
        <p className="muted">O roteiro aparece aqui assim que o pipeline terminar a escrita e as checagens (alguns minutos).</p>
      </Card>
    );
  }

  const scenesInput: SceneInput[] = script.scenes
    .map((s) => ({ sceneId: s.id, comment: drafts[s.id]?.comment.trim() || null, beats: edited(s, drafts[s.id]) }))
    .filter((s) => s.comment || s.beats.length);
  const changedTerms = Object.values(verdicts).filter((v) => v.verdict === 'alterar' && v.spoken?.trim());
  const hasComments = Boolean(comment.trim()) || scenesInput.some((s) => s.comment);
  const hasEdits = scenesInput.some((s) => s.beats?.length) || changedTerms.length > 0;

  const submit = async (verdict: 'aprovado' | 'ajustes') => {
    setBusy(true);
    setError(null);
    try {
      await api.decide(video.slug, { gate: 'roteiro', revision: request.revision, verdict, comment: comment.trim() || undefined, scenes: scenesInput, pronunciations: changedTerms });
      setDrafts({});
      setVerdicts({});
      setComment('');
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const hook = script.hooks[script.chosenHook];
  return (
    <div className="stack">
      <Card title={`Revisão ${request.revision} do roteiro`} aside={request.applies && <Badge tone="info">responde à decisão {request.applies}</Badge>}>
        <p>{request.summary}</p>
        {request.note && <p className="small muted">{request.note}</p>}
      </Card>

      <div className="grid-2">
        <Card title="Gancho escolhido">
          <p className="lead">“{hook?.verbal}”</p>
          <p className="small">
            <span className="muted">Na tela: </span>
            <strong>{hook?.onScreenText}</strong>
          </p>
          <p className="small muted">{script.chosenWhy}</p>
          <Disclosure summary={`Alternativas (${script.hooks.length - 1})`}>
            <ul className="plain">
              {script.hooks.map((h, i) =>
                i === script.chosenHook ? null : (
                  <li key={i}>
                    <Badge>{h.archetype}</Badge> “{h.verbal}” <span className="muted small">· {h.why}</span>
                  </li>
                ),
              )}
            </ul>
          </Disclosure>
        </Card>
        <Card title="Ponto focal e fonte">
          <p className="lead">{script.pontoFocal ?? '(sem ponto focal)'}</p>
          {video.authority && (
            <p className="small">
              <span className="muted">Atribuição: </span>
              {video.authority.atribuicaoSugerida}
              {video.authority.instituicao && <span className="muted"> · {video.authority.instituicao}</span>}
            </p>
          )}
          {video.atribuicao && <p className="small muted">{video.atribuicao}</p>}
          {video.factcheckResumo && <p className="small muted">Checagem (última rodada): {video.factcheckResumo}</p>}
        </Card>
      </div>

      {script.scenes.map((scene) => (
        <SceneCard
          key={scene.id}
          scene={scene}
          checks={checks.get(scene.id) ?? []}
          draft={drafts[scene.id] ?? emptyDraft()}
          readOnly={!open}
          pronunciations={video.pronuncias.filter((p) => p.cenas.includes(scene.id))}
          verdicts={verdicts}
          onDraft={(d) => setDrafts({ ...drafts, [scene.id]: d })}
          onPronunciation={(term, v) => {
            const next = { ...verdicts };
            if (v) next[term] = v;
            else delete next[term];
            setVerdicts(next);
          }}
        />
      ))}

      {(video.idioma?.changes.length ?? 0) > 0 && (
        <Card title="Revisão de idioma">
          <Disclosure summary={`${video.idioma!.changes.length} trecho(s) ajustado(s) para soar como dev brasileiro`}>
            <table className="table">
              <thead>
                <tr>
                  <th>Cena</th>
                  <th>Antes</th>
                  <th>Depois</th>
                </tr>
              </thead>
              <tbody>
                {video.idioma!.changes.map((c, i) => (
                  <tr key={i}>
                    <td className="mono">{c.sceneId}</td>
                    <td className="muted">{c.antes}</td>
                    <td>{c.depois}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Disclosure>
        </Card>
      )}

      <Card title="Descrição do upload (prévia)">
        <p className="pre">{`${script.videoTitle}\n\n${script.description}\n\n${script.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')}`}</p>
      </Card>

      {open ? (
        <Card title="Sua decisão" className="decision">
          <label htmlFor="geral" className="label">
            Comentário geral
          </label>
          <textarea id="geral" rows={3} placeholder="Opcional: o que mudar no roteiro como um todo" value={comment} onChange={(e) => setComment(e.target.value)} />
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="row-end">
            <Button disabled={busy || (!hasComments && !hasEdits)} onClick={() => submit('ajustes')}>
              Pedir ajustes
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => submit('aprovado')}>
              <Icon name="check" />
              {hasEdits || hasComments ? 'Aprovar com estas mudanças' : 'Aprovar roteiro'}
            </Button>
          </div>
          <p className="small muted">Aprovar leva ao estilo. Nada foi gasto com voz ou imagem ainda.</p>
        </Card>
      ) : (
        video.waiting !== 'roteiro' && <Alert tone="success">Roteiro aprovado. As edições a partir daqui acontecem na revisão final.</Alert>
      )}
    </div>
  );
}
