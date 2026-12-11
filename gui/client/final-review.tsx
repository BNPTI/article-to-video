// Gate 2: the rendered video. Player, the minute of each scene (click to seek), a comment per scene and the
// upload description to copy; approve or ask for adjustments.
import { useRef, useState } from 'react';
import { api, mmss, type VideoDetail } from './api';
import { Alert, Badge, Button, Card, CopyButton, Icon } from './ui';

export function FinalReview({ video, onDone }: { video: VideoDetail; onDone: () => void }) {
  const request = video.requests['revisao-final'];
  const open = video.waiting === 'revisao-final' && !video.decisionPending && !video.running;
  const player = useRef<HTMLVideoElement>(null);
  const [current, setCurrent] = useState(0);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!video.video || !request) {
    return (
      <Card>
        <p className="muted">O vídeo aparece aqui quando a produção terminar.</p>
      </Card>
    );
  }
  const scenes = (video.timeline ?? []).map((t) => ({ ...t, scene: video.script?.scenes.find((s) => s.id === t.sceneId) }));
  const playing = scenes.find((s) => current >= s.start && current < s.end)?.sceneId;
  const seek = (t: number) => {
    if (!player.current) return;
    player.current.currentTime = t + 0.01;
    void player.current.play();
  };
  const sceneInput = Object.entries(comments)
    .filter(([, c]) => c.trim())
    .map(([sceneId, c]) => ({ sceneId, comment: c.trim() }));
  const submit = async (verdict: 'aprovado' | 'ajustes') => {
    setBusy(true);
    setError(null);
    try {
      await api.decide(video.slug, { gate: 'revisao-final', revision: request.revision, verdict, comment: comment.trim() || undefined, scenes: sceneInput });
      setComments({});
      setComment('');
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Card title={`Versão ${request.revision} do vídeo`} aside={request.applies && <Badge tone="info">responde à decisão {request.applies}</Badge>}>
        <p>{request.summary}</p>
      </Card>
      <div className="final-grid">
        <div className="stack-sm">
          <video ref={player} className="player" src={video.video.url} controls playsInline preload="metadata" onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)} />
          <div className="row-between small muted">
            <span>{mmss(video.video.seconds)} · 1080x1920</span>
            <a href={video.video.url} download>
              Baixar MP4
            </a>
          </div>
          {video.contactSheet && (
            <a className="small" href={video.contactSheet} target="_blank" rel="noreferrer">
              Ver todas as imagens (folha de contato)
            </a>
          )}
        </div>
        <Card className="flush">
          <ul className="timeline">
            {scenes.map((s) => (
              <li key={s.sceneId} className={playing === s.sceneId ? 'active' : ''}>
                <div className="row-start">
                  <button type="button" className="seek" onClick={() => seek(s.start)} aria-label={`Tocar a partir de ${mmss(s.start)}`}>
                    <Icon name="play" size={11} />
                    {mmss(s.start)}
                  </button>
                  <span className="mono muted">{s.sceneId}</span>
                </div>
                {s.scene && <p className="small">{s.scene.narration}</p>}
                {open && (
                  <textarea rows={1} aria-label={`Comentário para ${s.sceneId}`} placeholder="Comentário para esta cena (opcional)" value={comments[s.sceneId] ?? ''} onChange={(e) => setComments({ ...comments, [s.sceneId]: e.target.value })} />
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {video.description && (
        <Card title="Descrição para colar no upload" aside={<CopyButton text={video.description} />}>
          <p className="pre">{video.description}</p>
        </Card>
      )}
      {open ? (
        <Card title="Sua decisão" className="decision">
          <label htmlFor="final-geral" className="label">
            Comentário geral
          </label>
          <textarea id="final-geral" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Opcional: o que mudar no vídeo como um todo" />
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="row-end">
            <Button disabled={busy || (!comment.trim() && !sceneInput.length)} onClick={() => submit('ajustes')}>
              Pedir ajustes
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => submit('aprovado')}>
              <Icon name="check" />
              Aprovar o vídeo
            </Button>
          </div>
          <p className="small muted">Nos ajustes, só as cenas comentadas mudam; voz e imagens do resto vêm do cache.</p>
        </Card>
      ) : (
        video.phase === 'concluido' && <Alert tone="success">Vídeo aprovado. Publique à mão com a descrição acima e marque o rótulo de conteúdo gerado por IA.</Alert>
      )}
    </div>
  );
}
