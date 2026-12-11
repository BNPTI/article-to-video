// Small UI kit: the look comes from styles.css (design tokens), no component library.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STAGES, type Stage } from './api';

export type Tone = 'info' | 'warning' | 'success' | 'danger' | 'neutral';

export const Badge = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) => <span className={`badge badge-${tone}`}>{children}</span>;

export function Button({
  variant = 'secondary',
  size,
  children,
  ...props
}: { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`btn btn-${variant}${size ? ` btn-${size}` : ''}`} {...props}>
      {children}
    </button>
  );
}

export const Card = ({ title, aside, children, className = '' }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>
    {(title || aside) && (
      <header className="card-header">
        {title && <h3>{title}</h3>}
        {aside && <div className="card-aside">{aside}</div>}
      </header>
    )}
    <div className="card-body">{children}</div>
  </section>
);

export const Disclosure = ({ summary, children, open }: { summary: ReactNode; children: ReactNode; open?: boolean }) => (
  <details className="disclosure" open={open}>
    <summary>{summary}</summary>
    <div className="disclosure-body">{children}</div>
  </details>
);

export const Alert = ({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) => <div className={`alert alert-${tone}`}>{children}</div>;

const path = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  play: 'M8 5.5v13l11-6.5z',
  pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  external: 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5',
  back: 'M15 18l-6-6 6-6',
  alert: 'M12 8v5M12 16.5v.5M10.3 4.2L2.6 18a2 2 0 001.7 3h15.4a2 2 0 001.7-3L13.7 4.2a2 2 0 00-3.4 0z',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
};
export const Icon = ({ name, size = 16 }: { name: keyof typeof path; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path[name]} />
  </svg>
);

// Step navigation: finished steps get a check, the current one is solid, any step can be opened.
export function Steps({ current, finished, selected, onSelect }: { current: Stage; finished: boolean; selected: Stage; onSelect: (s: Stage) => void }) {
  const currentIndex = STAGES.findIndex((s) => s.key === current);
  return (
    <nav className="steps" aria-label="Etapas do vídeo">
      <ol>
        {STAGES.map((step, index) => {
          const done = finished || index < currentIndex;
          const active = !finished && index === currentIndex;
          return (
            <li key={step.key}>
              {index > 0 && <span className={`steps-line${done || active ? ' on' : ''}`} aria-hidden="true" />}
              <button type="button" className={`steps-item${selected === step.key ? ' selected' : ''}`} aria-current={selected === step.key ? 'step' : undefined} onClick={() => onSelect(step.key)}>
                <span className={`steps-dot${active ? ' active' : ''}${done ? ' done' : ''}`}>{done ? <Icon name="check" size={13} /> : index + 1}</span>
                <span>{step.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function CopyButton({ text, label = 'Copiar' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
      {copied ? 'Copiado' : label}
    </Button>
  );
}

// One shared <audio> for every play button on the page.
let shared: HTMLAudioElement | null = null;
export function PlayButton({ src, label }: { src: string; label: string }) {
  const [playing, setPlaying] = useState(false);
  const mine = useRef(false);
  useEffect(() => () => {
    if (mine.current) shared?.pause();
  }, []);
  return (
    <button
      type="button"
      className="play"
      aria-label={playing ? `Parar ${label}` : `Ouvir ${label}`}
      onClick={() => {
        if (playing && shared) {
          shared.pause();
          return;
        }
        shared?.pause();
        shared = new Audio(src);
        mine.current = true;
        shared.onended = shared.onpause = () => setPlaying(false);
        void shared.play();
        setPlaying(true);
      }}
    >
      <Icon name={playing ? 'pause' : 'play'} size={12} />
    </button>
  );
}

export function usePolling<T>(load: () => Promise<T>, ms: number, deps: unknown[]): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      try {
        const value = await load();
        if (!alive) return;
        setData(value);
        setError(null);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
      if (alive) timer = setTimeout(run, document.hidden ? ms * 4 : ms);
    };
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}
