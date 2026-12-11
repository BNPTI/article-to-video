// Local review GUI: the list of videos and the page of each video with its gates.
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Catalog, dateTime, int, mmss, type Stage, status, STAGES, usd, type VideoDetail, type VideoSummary } from './api';
import { FinalReview } from './final-review';
import { Publication } from './publication';
import { ScriptReview } from './script-review';
import { StylePicker } from './style-picker';
import { Alert, Badge, Button, Card, Disclosure, Icon, Steps, usePolling } from './ui';

// ---------- tiny router ----------

function usePath(): [string, (to: string) => void] {
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const onPop = () => setPath(location.pathname + location.search);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  const go = (to: string) => {
    history.pushState(null, '', to);
    setPath(to);
    scrollTo(0, 0);
  };
  return [path, go];
}

const Link = ({ to, go, children, className }: { to: string; go: (to: string) => void; children: React.ReactNode; className?: string }) => (
  <a
    href={to}
    className={className}
    onClick={(e) => {
      if (e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      go(to);
    }}
  >
    {children}
  </a>
);

// ---------- list ----------

type Filter = 'abertos' | 'voce' | 'pipeline' | 'concluidos';
const FILTERS: { value: Filter; label: string; match: (v: VideoSummary) => boolean }[] = [
  { value: 'abertos', label: 'Em andamento', match: (v) => v.phase !== 'concluido' },
  { value: 'voce', label: 'Aguardando você', match: (v) => Boolean(v.waiting && !v.decisionPending && !v.running && !v.error) },
  { value: 'pipeline', label: 'Com o pipeline', match: (v) => Boolean(v.running || v.decisionPending || v.error) },
  { value: 'concluidos', label: 'Concluídos', match: (v) => v.phase === 'concluido' },
];

function NewVideo({ go }: { go: (to: string) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card title="Novo vídeo">
      <form
        className="row-start new-video"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const { slug } = await api.create(url.trim());
            go(`/v/${slug}`);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <input type="url" required placeholder="https://link-do-artigo..." value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link do artigo" />
        <Button variant="primary" disabled={busy || !url.trim()} type="submit">
          Criar vídeo
        </Button>
      </form>
      <p className="small muted">O pipeline lê o artigo, escreve o roteiro e checa os fatos (5 a 8 minutos). Nada é cobrado antes de você aprovar o roteiro e escolher o estilo.</p>
      {error && <Alert tone="danger">{error}</Alert>}
    </Card>
  );
}

function VideoRow({ v, go }: { v: VideoSummary; go: (to: string) => void }) {
  const st = status(v);
  const views = v.publicacao.metrics.reduce((n, m) => n + (m.views ?? 0), 0);
  return (
    <Card className={`video-row${st.tone === 'warning' ? ' attention' : ''}`}>
      <div className="row-start wrap">
        <Badge>{STAGES.find((s) => s.key === v.stage)?.label}</Badge>
        <Badge tone={st.tone}>{st.label}</Badge>
        {v.controller === 'agente' && <Badge tone="neutral">agente</Badge>}
        <span className="small muted push">{dateTime(v.updatedAt)}</span>
      </div>
      <Link to={`/v/${v.slug}`} go={go} className="video-title">
        {v.title}
      </Link>
      <p className="small muted">{[v.article.author, v.article.institution || v.article.site].filter(Boolean).join(' · ') || v.article.url}</p>
      {v.running && v.progress && <p className="small">{v.progress.message}</p>}
      <p className="small muted">
        {[v.seconds ? mmss(v.seconds) : '', v.costUsd ? usd(v.costUsd) : '', views ? `${int(views)} visualizações` : ''].filter(Boolean).join(' · ')}
      </p>
    </Card>
  );
}

function PresetComparison({ videos, catalog, kind }: { videos: VideoSummary[]; catalog: Catalog; kind: 'imagem' | 'legenda' }) {
  const rows = catalog[kind].presets
    .map((p) => {
      const used = videos.filter((v) => v.presets?.[kind] === p.id && v.phase === 'concluido');
      const measured = used.filter((v) => v.publicacao.metrics.length);
      const latest = measured.map((v) => {
        const byPlatform = new Map<string, (typeof v.publicacao.metrics)[number]>();
        for (const m of v.publicacao.metrics) byPlatform.set(m.platform, m);
        const ms = [...byPlatform.values()];
        const ret = ms.filter((m) => m.retentionPercent !== undefined);
        return { views: ms.reduce((n, m) => n + (m.views ?? 0), 0), retention: ret.length ? ret.reduce((n, m) => n + m.retentionPercent!, 0) / ret.length : null };
      });
      const rets = latest.filter((l) => l.retention !== null);
      return {
        id: p.id,
        nome: p.nome,
        videos: used.length,
        measured: measured.length,
        viewsPerVideo: latest.length ? latest.reduce((n, l) => n + l.views, 0) / latest.length : null,
        retention: rets.length ? rets.reduce((n, l) => n + l.retention!, 0) / rets.length : null,
      };
    })
    .filter((r) => r.videos > 0);
  return (
    <Card title={kind === 'imagem' ? 'Presets de imagem' : 'Presets de texto'}>
      {rows.length === 0 ? (
        <p className="small muted">Nenhum vídeo aprovado ainda.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Preset</th>
              <th className="num">Vídeos</th>
              <th className="num">Visualizações por vídeo</th>
              <th className="num">Retenção média</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.nome}</td>
                <td className="num">
                  {r.videos}
                  {r.measured < r.videos && <span className="muted"> ({r.measured} com métricas)</span>}
                </td>
                <td className="num">{r.viewsPerVideo === null ? '–' : int(Math.round(r.viewsPerVideo))}</td>
                <td className="num">{r.retention === null ? '–' : `${r.retention.toFixed(1).replace('.', ',')}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function ListPage({ go, catalog }: { go: (to: string) => void; catalog: Catalog | null }) {
  const { data, error } = usePolling(api.list, 4000, []);
  const [filter, setFilter] = useState<Filter>('abertos');
  const videos = data?.items ?? [];
  const shown = videos.filter(FILTERS.find((f) => f.value === filter)!.match);
  return (
    <div className="page stack-lg">
      <header className="page-header">
        <h1>Vídeos</h1>
        <p className="muted">Shorts de 45 a 60 s a partir de artigos. Aqui você aprova o roteiro, escolhe o estilo, revisa o vídeo e registra onde publicou.</p>
      </header>
      <NewVideo go={go} />
      {error && <Alert tone="danger">Sem conexão com o servidor da GUI: {error}</Alert>}
      <div className="row-start wrap">
        {FILTERS.map((f) => (
          <Button key={f.value} size="sm" variant={filter === f.value ? 'primary' : 'secondary'} onClick={() => setFilter(f.value)}>
            {f.label} <span className="count">{videos.filter(f.match).length}</span>
          </Button>
        ))}
      </div>
      <div className="stack">
        {data && shown.length === 0 && <p className="muted">Nenhum vídeo aqui.</p>}
        {shown.map((v) => (
          <VideoRow key={v.slug} v={v} go={go} />
        ))}
      </div>
      {catalog && (
        <section className="stack">
          <h2>Métricas por preset</h2>
          <p className="small muted">Compare os estilos pelos vídeos publicados: é isso que orienta a escolha nos próximos.</p>
          <div className="grid-2">
            <PresetComparison videos={videos} catalog={catalog} kind="imagem" />
            <PresetComparison videos={videos} catalog={catalog} kind="legenda" />
          </div>
        </section>
      )}
    </div>
  );
}

// ---------- detail ----------

function Banner({ v, reload }: { v: VideoDetail; reload: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  let body: React.ReactNode = null;
  if (v.error) {
    body = (
      <Alert tone="danger">
        <strong>O pipeline parou com erro</strong> em <code>pnpm video {v.error.command.join(' ')}</code>: {v.error.message}
        <div className="row-end">
          <Button size="sm" onClick={() => act(() => api.retry(v.slug))}>
            Tentar de novo
          </Button>
        </div>
      </Alert>
    );
  } else if (v.running) {
    body = (
      <Alert tone="info">
        <div>
          <span className="spinner" aria-hidden="true" /> <strong>Pipeline trabalhando:</strong> {v.progress?.message ?? `pnpm video ${v.running.command.join(' ')}`}
          <span className="small"> · desde {dateTime(v.running.since)}</span>
        </div>
      </Alert>
    );
  } else if (v.waiting && v.decisionPending) {
    body =
      v.controller === 'agente' ? (
        <Alert tone={v.waiter ? 'info' : 'warning'}>
          {v.waiter ? (
            <>
              <strong>Decisão entregue ao agente.</strong> O Claude Code que está aguardando este vídeo acorda agora e aplica.
            </>
          ) : (
            <>
              <strong>Decisão registrada, mas nenhum agente está aguardando.</strong> Abra o Claude Code neste repositório e diga “continua o vídeo {v.slug}”, ou aplique pela GUI.
            </>
          )}
          {!v.waiter && (
            <div className="row-end">
              <Button size="sm" onClick={() => act(() => api.applyNow(v.slug))}>
                Aplicar pela GUI agora
              </Button>
            </div>
          )}
        </Alert>
      ) : (
        <Alert tone="info">
          <strong>Decisão registrada.</strong> O pipeline começa em instantes.
        </Alert>
      );
  } else if (v.waiting) {
    body = (
      <Alert tone="warning">
        <strong>Sua vez:</strong> {v.waiting === 'roteiro' ? 'revise e aprove o roteiro.' : v.waiting === 'presets' ? 'escolha o estilo das imagens e do texto.' : 'assista e aprove o vídeo.'}
        {v.controller === 'agente' && (
          <span className="small">{v.waiter ? ' O Claude Code está aguardando e aplica assim que você decidir.' : ' Nenhum agente está aguardando agora: depois de decidir, aplique pela GUI ou peça ao Claude Code.'}</span>
        )}
      </Alert>
    );
  } else if (v.phase !== 'concluido') {
    body = <Alert tone="info">Iniciando o pipeline…</Alert>;
  }
  return (
    <div className="stack-sm">
      {body}
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  );
}

function Production({ v }: { v: VideoDetail }) {
  return (
    <div className="stack">
      <Card title="Custo e tempo por etapa" aside={<Badge tone="neutral">total cobrado {usd(v.costs.totalUsd)}</Badge>}>
        {v.costs.steps.length === 0 ? (
          <p className="muted small">Nenhuma etapa rodou ainda.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Etapa</th>
                <th>Provedor</th>
                <th className="num">Tempo</th>
                <th className="num">Cobrado</th>
                <th className="num">Equivalente em API</th>
              </tr>
            </thead>
            <tbody>
              {v.costs.steps.map((m) => (
                <tr key={m.step}>
                  <td className="mono">
                    {m.step}
                    {(m.runs ?? 1) > 1 && <span className="muted"> ×{m.runs}</span>}
                  </td>
                  <td className="small">{m.provider}</td>
                  <td className="num">{Math.round(m.seconds)} s</td>
                  <td className="num">{usd(m.costUsd)}</td>
                  <td className="num muted">{m.apiEquivalentUsd ? usd(m.apiEquivalentUsd) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="small muted">“Equivalente em API” é quanto as chamadas do Claude custariam por token; com o login de assinatura do Claude Code elas não são cobradas à parte.</p>
      </Card>
      {v.contactSheet && (
        <Card title="Imagens geradas">
          <img className="contact" src={v.contactSheet} alt="Folha de contato com todas as imagens do vídeo" />
        </Card>
      )}
      {v.log && (
        <Card title="Log do último comando" aside={<span className="small muted mono">{v.log.file}</span>}>
          <pre className="log">{v.log.lines.join('\n')}</pre>
        </Card>
      )}
      <Disclosure summary="Histórico do vídeo">
        <ul className="plain small">
          {[...v.history].reverse().map((h, i) => (
            <li key={i}>
              <span className="muted">{dateTime(h.at)}</span> {h.event}
            </li>
          ))}
        </ul>
      </Disclosure>
    </div>
  );
}

function DetailPage({ slug, go, catalog, initialStep }: { slug: string; go: (to: string) => void; catalog: Catalog | null; initialStep: Stage | null }) {
  const { data: v, error, reload } = usePolling(() => api.detail(slug), 2500, [slug]);
  const [selected, setSelected] = useState<Stage | null>(initialStep);
  const [lastStage, setLastStage] = useState<Stage | null>(null);
  // Follow the video to its new step when it moves (unless the reviewer is reading an earlier one on purpose).
  useEffect(() => {
    if (!v) return;
    if (lastStage !== v.stage) {
      if (selected === null || selected === lastStage) setSelected(v.stage);
      setLastStage(v.stage);
    }
  }, [v?.stage]);
  const step = selected ?? v?.stage ?? 'roteiro';
  const select = (s: Stage) => {
    setSelected(s);
    history.replaceState(null, '', `/v/${slug}?etapa=${s}`);
  };
  const controllerToggle = useMemo(
    () =>
      v && (
        <label className="small muted toggle" title="Quem aplica as suas decisões">
          Decisões aplicadas por
          <select
            value={v.controller}
            onChange={async (e) => {
              await api.setController(slug, e.target.value as 'gui' | 'agente');
              reload();
            }}
          >
            <option value="gui">esta GUI (automático)</option>
            <option value="agente">agente (Claude Code)</option>
          </select>
        </label>
      ),
    [v?.controller, slug],
  );
  // A video created a second ago has no state.json yet: the pipeline is starting.
  if (error && !v) return /não encontrado/.test(error) ? <p className="page muted">Preparando o vídeo…</p> : <div className="page"><Alert tone="danger">{error}</Alert></div>;
  if (!v) return <p className="page muted">Carregando…</p>;
  return (
    <div className="page stack-lg">
      <div className="stack-sm">
        <Link to="/" go={go} className="back small">
          <Icon name="back" size={14} /> Vídeos
        </Link>
        <h1>{v.title}</h1>
        <p className="muted small">
          {[v.meta?.author, v.authority?.instituicao || v.meta?.site].filter(Boolean).join(' · ')}{' '}
          <a href={v.article.url} target="_blank" rel="noreferrer">
            artigo original <Icon name="external" size={12} />
          </a>
        </p>
        <div className="row-start wrap">
          <Badge tone={status(v).tone}>{status(v).label}</Badge>
          {v.costUsd > 0 && <Badge>custo {usd(v.costUsd)}</Badge>}
          {v.seconds && <Badge>{mmss(v.seconds)}</Badge>}
          <span className="push">{controllerToggle}</span>
        </div>
      </div>
      <Banner v={v} reload={reload} />
      <Steps current={v.stage} finished={v.phase === 'concluido' && Object.keys(v.publicacao.links).length > 0} selected={step} onSelect={select} />
      {step === 'roteiro' && <ScriptReview key={`r${v.requests.roteiro?.revision}`} video={v} onDone={reload} />}
      {step === 'estilo' && <StylePicker key={`e${v.requests.presets?.revision}`} video={v} catalog={catalog} onDone={reload} />}
      {step === 'producao' && <Production v={v} />}
      {step === 'revisao' && <FinalReview key={`f${v.requests['revisao-final']?.revision}`} video={v} onDone={reload} />}
      {step === 'publicacao' && <Publication video={v} onDone={reload} />}
      {v.decisions.length > 0 && (
        <Disclosure summary={`Decisões já aplicadas (${v.decisions.length})`}>
          <ul className="plain small">
            {[...v.decisions].reverse().map((d) => (
              <li key={d.decision.ref}>
                <span className="muted">{dateTime(d.processedAt)}</span> <strong>{d.decision.gate}</strong>
                {d.decision.verdict ? ` (${d.decision.verdict})` : ''}: {d.summary}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}

// ---------- app ----------

function App() {
  const [path, go] = usePath();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => {
    api.catalog().then(setCatalog, () => undefined);
  }, []);
  const url = new URL(path, location.origin);
  const match = url.pathname.match(/^\/v\/([a-z0-9][a-z0-9_-]*)/);
  return (
    <>
      <header className="topbar">
        <Link to="/" go={go} className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Icon name="play" size={12} />
          </span>
          article-to-video
        </Link>
        <span className="small muted">GUI local · tudo fica em out/</span>
      </header>
      <main>{match ? <DetailPage key={match[1]} slug={match[1]} go={go} catalog={catalog} initialStep={(url.searchParams.get('etapa') as Stage) || null} /> : <ListPage go={go} catalog={catalog} />}</main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
