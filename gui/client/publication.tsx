// After approval: where the video was published and how it performed. The list page compares presets with these
// numbers, which is how the next videos choose their style.
import { useState } from 'react';
import { api, int, PLATFORM_LABEL, type Platform, type VideoDetail } from './api';
import { Alert, Button, Card, Icon } from './ui';

const PLATFORMS: Platform[] = ['youtube', 'instagram', 'tiktok'];

export function Publication({ video, onDone }: { video: VideoDetail; onDone: () => void }) {
  const [links, setLinks] = useState<Partial<Record<Platform, string>>>({});
  const [form, setForm] = useState({ platform: 'youtube' as Platform, views: '', retentionPercent: '', averageViewSeconds: '', likes: '', measuredAt: new Date().toISOString().slice(0, 10) });
  const [error, setError] = useState<string | null>(null);
  if (video.phase !== 'concluido') {
    return (
      <Card>
        <p className="muted">Disponível depois que o vídeo for aprovado na revisão final.</p>
      </Card>
    );
  }
  const saveLink = async (platform: Platform) => {
    setError(null);
    try {
      await api.publish(video.slug, platform, links[platform] ?? video.publicacao.links[platform] ?? '');
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const saveMetrics = async () => {
    setError(null);
    try {
      await api.metrics(video.slug, form);
      setForm({ ...form, views: '', retentionPercent: '', averageViewSeconds: '', likes: '' });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="stack">
      {error && <Alert tone="danger">{error}</Alert>}
      <Card title="Onde foi publicado">
        <div className="stack-sm">
          {PLATFORMS.map((p) => (
            <div key={p} className="row-start link-row">
              <label htmlFor={`pub-${p}`} className="label w-24">
                {PLATFORM_LABEL[p]}
              </label>
              <input id={`pub-${p}`} placeholder="https://..." value={links[p] ?? video.publicacao.links[p] ?? ''} onChange={(e) => setLinks({ ...links, [p]: e.target.value })} />
              <Button size="sm" onClick={() => saveLink(p)}>
                Salvar
              </Button>
              {video.publicacao.links[p] && (
                <a href={video.publicacao.links[p]} target="_blank" rel="noreferrer" aria-label={`Abrir no ${PLATFORM_LABEL[p]}`}>
                  <Icon name="external" />
                </a>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card title="Métricas (lançamento manual)">
        <div className="metrics-form">
          <label>
            Plataforma
            <select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value as Platform })}>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Visualizações
            <input inputMode="numeric" value={form.views} onChange={(e) => setForm({ ...form, views: e.target.value })} />
          </label>
          <label>
            Retenção (%)
            <input inputMode="decimal" value={form.retentionPercent} onChange={(e) => setForm({ ...form, retentionPercent: e.target.value })} />
          </label>
          <label>
            Tempo médio (s)
            <input inputMode="decimal" value={form.averageViewSeconds} onChange={(e) => setForm({ ...form, averageViewSeconds: e.target.value })} />
          </label>
          <label>
            Curtidas
            <input inputMode="numeric" value={form.likes} onChange={(e) => setForm({ ...form, likes: e.target.value })} />
          </label>
          <label>
            Medido em
            <input type="date" value={form.measuredAt} onChange={(e) => setForm({ ...form, measuredAt: e.target.value })} />
          </label>
        </div>
        <div className="row-end">
          <Button variant="primary" onClick={saveMetrics}>
            Registrar métricas
          </Button>
        </div>
        {video.publicacao.metrics.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Plataforma</th>
                <th className="num">Visualizações</th>
                <th className="num">Retenção</th>
                <th className="num">Tempo médio</th>
                <th className="num">Curtidas</th>
              </tr>
            </thead>
            <tbody>
              {[...video.publicacao.metrics].reverse().map((m, i) => (
                <tr key={i}>
                  <td>{m.measuredAt}</td>
                  <td>{PLATFORM_LABEL[m.platform]}</td>
                  <td className="num">{m.views !== undefined ? int(m.views) : '–'}</td>
                  <td className="num">{m.retentionPercent !== undefined ? `${m.retentionPercent}%` : '–'}</td>
                  <td className="num">{m.averageViewSeconds !== undefined ? `${m.averageViewSeconds} s` : '–'}</td>
                  <td className="num">{m.likes !== undefined ? int(m.likes) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
