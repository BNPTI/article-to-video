// Style gate: one image preset and one caption preset, each with its preview (same neutral theme for all).
import { useState } from 'react';
import { api, type Catalog, type PresetCard, type VideoDetail } from './api';
import { Alert, Badge, Button, Card, Icon } from './ui';

function Grid({ items, selected, onSelect, disabled, tall }: { items: PresetCard[]; selected: string; onSelect: (id: string) => void; disabled: boolean; tall?: boolean }) {
  return (
    <div className={`preset-grid${tall ? ' tall' : ''}`} role="radiogroup">
      {items.map((p) => (
        <button
          key={p.id}
          type="button"
          role="radio"
          aria-checked={selected === p.id}
          disabled={disabled && selected !== p.id}
          className={`preset${selected === p.id ? ' selected' : ''}`}
          onClick={() => onSelect(p.id)}
        >
          {p.preview ? <img src={p.preview} alt={`Prévia: ${p.nome}`} loading="lazy" /> : <div className="preset-empty">sem prévia</div>}
          <span className="preset-name">
            {selected === p.id && <Icon name="check" size={14} />} {p.nome}
          </span>
          <span className="preset-desc">{p.descricao}</span>
        </button>
      ))}
    </div>
  );
}

export function StylePicker({ video, catalog, onDone }: { video: VideoDetail; catalog: Catalog | null; onDone: () => void }) {
  const request = video.requests.presets;
  const open = video.waiting === 'presets' && !video.decisionPending && !video.running;
  const [imagem, setImagem] = useState<string | null>(null);
  const [legenda, setLegenda] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!catalog) return null;
  if (!request && !video.presetChoice) {
    return (
      <Card>
        <p className="muted">O estilo é escolhido depois que o roteiro for aprovado.</p>
      </Card>
    );
  }
  const img = imagem ?? video.presetChoice?.imagem ?? catalog.imagem.padrao;
  const cap = legenda ?? video.presetChoice?.legenda ?? catalog.legenda.padrao;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.decide(video.slug, { gate: 'presets', revision: request!.revision, imagem: img, legenda: cap, comment: comment.trim() || undefined });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      {request && open && (
        <Card>
          <p>{request.summary}</p>
        </Card>
      )}
      <Card title="Estilo das imagens" aside={<Badge>catálogo v{catalog.imagem.version}</Badge>}>
        <Grid items={catalog.imagem.presets} selected={img} onSelect={setImagem} disabled={!open} />
      </Card>
      <Card title="Estilo de texto e legenda" aside={<Badge>catálogo v{catalog.legenda.version}</Badge>}>
        <Grid items={catalog.legenda.presets} selected={cap} onSelect={setLegenda} disabled={!open} tall />
      </Card>
      {open ? (
        <Card title="Sua decisão" className="decision">
          <label htmlFor="estilo-obs" className="label">
            Observação (opcional)
          </label>
          <textarea id="estilo-obs" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Fica registrada nas notas do vídeo" />
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="row-end">
            <Button variant="primary" disabled={busy} onClick={submit}>
              <Icon name="check" />
              Usar estes presets e produzir o vídeo
            </Button>
          </div>
          <p className="small muted">Agora o pipeline gasta: voz (ElevenLabs) e imagens (Gemini), cerca de US$ 1. Leva de 3 a 8 minutos.</p>
        </Card>
      ) : (
        video.presetChoice && <Alert tone="success">Presets escolhidos: imagem “{catalog.imagem.presets.find((p) => p.id === video.presetChoice!.imagem)?.nome}” e texto “{catalog.legenda.presets.find((p) => p.id === video.presetChoice!.legenda)?.nome}”.</Alert>
      )}
    </div>
  );
}
