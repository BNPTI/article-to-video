// Dynamic Shorts layout (docs/estilo.md): full-screen images that move or change every 2-4 s,
// kinetic keyword, 2-4 word captions in the lower-third safe zone, no titles, no slide boxes.
import { loadFont as loadBebas } from '@remotion/google-fonts/BebasNeue';
import { loadFont as loadSerif } from '@remotion/google-fonts/DMSerifDisplay';
import { loadFont as loadInter } from '@remotion/google-fonts/Inter';
import { loadFont as loadMontserrat } from '@remotion/google-fonts/Montserrat';
import type { CSSProperties } from 'react';
import { AbsoluteFill, Audio, Easing, Img, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionStyle, CaptionWord, Shot, VideoProps } from './types';

// Fonts the caption presets can use (presets/legenda.json).
const FONTS: Record<string, string> = {
  Inter: loadInter('normal', { weights: ['600', '700', '800', '900'], subsets: ['latin', 'latin-ext'] }).fontFamily,
  Montserrat: loadMontserrat('normal', { weights: ['700', '800', '900'], subsets: ['latin', 'latin-ext'] }).fontFamily,
  'Bebas Neue': loadBebas('normal', { weights: ['400'], subsets: ['latin', 'latin-ext'] }).fontFamily,
  'DM Serif Display': loadSerif('normal', { weights: ['400'], subsets: ['latin', 'latin-ext'] }).fontFamily,
};
const fontFor = (name: string) => FONTS[name] ?? FONTS.Inter;

// Safe zones for Shorts/Reels/TikTok on 1080x1920.
const SAFE = { side: 80, right: 140, keywordTop: 420, keywordBottom: 900, captionTop: 1180, captionBottom: 1440 };
const POP = Easing.bezier(0.16, 1, 0.3, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

const ShotView = ({ shot }: { shot: Shot }) => {
  const frame = useCurrentFrame();
  const d = shot.durationFrames;
  const t = interpolate(frame, [0, d], [0, 1], clamp);
  const ease = Easing.inOut(Easing.sin)(t);
  let scale = 1;
  let x = 0;
  let y = 0;
  let blur = 0;
  switch (shot.move) {
    case 'cut-in': {
      if (shot.hook) {
        // First frame must read on a paused player: no blur, just a push-in from frame 0.
        scale = interpolate(frame, [0, d], [1.0, 1.14], { ...clamp, easing: Easing.out(Easing.quad) });
        break;
      }
      const intro = interpolate(frame, [0, 7], [0, 1], { ...clamp, easing: POP });
      scale = interpolate(intro, [0, 1], [1.18, 1.06]) + ease * 0.06;
      x = (1 - intro) * 70;
      blur = (1 - intro) * 18;
      break;
    }
    case 'punch-in':
      scale = interpolate(frame, [0, 5], [1.12, 1.34], { ...clamp, easing: POP }) + ease * 0.05;
      break;
    case 'pan-left':
    case 'pan-right': {
      const dir = shot.move === 'pan-left' ? -1 : 1;
      scale = 1.3;
      x = interpolate(ease, [0, 1], [-dir * 90, dir * 90]);
      break;
    }
    case 'pull-out':
      scale = interpolate(ease, [0, 1], [1.42, 1.08]);
      break;
    case 'reveal':
      scale = 1 + ease * 0.05;
      break;
    case 'drift':
      scale = 1.05 + ease * 0.06;
      break;
  }
  const origin = `${(shot.focusX * 100).toFixed(1)}% ${(shot.focusY * 100).toFixed(1)}%`;
  const reveal = shot.move === 'reveal' ? interpolate(frame, [0, 24], [0, 100], { ...clamp, easing: POP }) : 100;
  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#0B1020' }}>
      <AbsoluteFill
        style={{
          transform: `translate(${x}px, ${y}px) scale(${scale})`,
          transformOrigin: origin,
          filter: blur > 0.2 ? `blur(${blur}px)` : undefined,
          clipPath: `inset(0 0 ${100 - reveal}% 0)`,
        }}
      >
        <Img src={staticFile(shot.image)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Keyword = ({ shot, palette, caption }: { shot: Shot; palette: Record<string, string>; caption: CaptionStyle }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!shot.keyword || shot.kind === 'diagram') return null; // diagrams carry their own labels
  // The hook text is already on screen at frame 0 (it must work on mute and on a paused first frame).
  const enter = shot.hook ? 1 : spring({ frame: frame - 2, fps, config: { damping: 14, stiffness: 180, mass: 0.6 } });
  const exit = interpolate(frame, [shot.durationFrames - 5, shot.durationFrames], [1, 0], clamp);
  const bar = shot.hook ? 100 : interpolate(frame, [4, 14], [0, 100], { ...clamp, easing: POP });
  const condensed = caption.fonte === 'Bebas Neue';
  const base = shot.hook ? (shot.keyword.length > 22 ? 96 : 116) : shot.keyword.length > 14 ? 104 : 132;
  const size = condensed ? base * 1.3 : base;
  // Keyword animation from the caption preset.
  let transform = '';
  let filter: string | undefined;
  let text = shot.keyword;
  switch (caption.animacaoKeyword) {
    case 'pop':
      transform = `scale(${interpolate(enter, [0, 1], [0.7, 1])}) rotate(${interpolate(enter, [0, 1], [-4, -1.5])}deg)`;
      break;
    case 'slide-up':
      transform = `translateY(${interpolate(enter, [0, 1], [70, 0])}px)`;
      break;
    case 'zoom-blur': {
      transform = `scale(${interpolate(enter, [0, 1], [1.45, 1])})`;
      const blur = interpolate(enter, [0, 1], [14, 0]);
      filter = blur > 0.3 ? `blur(${blur}px)` : undefined;
      break;
    }
    case 'typewriter':
      if (!shot.hook) text = shot.keyword.slice(0, Math.max(1, Math.floor((frame - 1) * 1.6)));
      break;
  }
  const style: CSSProperties = {
    fontFamily: fontFor(caption.fonte),
    fontWeight: caption.peso,
    fontSize: size,
    lineHeight: condensed ? 0.95 : 1.02,
    letterSpacing: condensed ? 1 : -2,
    textTransform: caption.caixaAlta ? 'uppercase' : 'none',
    color: palette.ink,
    // Strong shadow: illustration presets often have light backgrounds behind the keyword.
    textShadow: '0 0 3px rgba(0,0,0,0.9), 0 4px 0 rgba(0,0,0,0.6), 0 8px 34px rgba(0,0,0,0.85)',
    textWrap: 'balance',
  } as CSSProperties;
  return (
    <div
      style={{
        position: 'absolute',
        left: SAFE.side,
        right: SAFE.right,
        top: SAFE.keywordTop,
        height: SAFE.keywordBottom - SAFE.keywordTop,
        display: 'flex',
        alignItems: 'center',
        opacity: caption.animacaoKeyword === 'typewriter' ? exit : Math.min(enter, exit),
        transform,
        filter,
        transformOrigin: 'left center',
      }}
    >
      <div style={{ position: 'relative', display: 'inline-block' }}>
        <div
          style={{
            position: 'absolute',
            left: -18,
            right: -18,
            bottom: '8%',
            height: '42%',
            background: caption.barraKeyword,
            opacity: 0.92,
            clipPath: `inset(0 ${100 - bar}% 0 0)`,
            borderRadius: 6,
          }}
        />
        <div style={{ ...style, position: 'relative' }}>{text}</div>
      </div>
    </div>
  );
};

type Page = { words: CaptionWord[]; start: number; end: number };

// 2-4 words per page, breaking on punctuation.
function pages(words: CaptionWord[]): Page[] {
  const out: Page[] = [];
  let current: CaptionWord[] = [];
  const flush = () => {
    if (current.length) out.push({ words: current, start: current[0].start, end: current[current.length - 1].end });
    current = [];
  };
  for (const word of words) {
    current.push(word);
    const chars = current.map((w) => w.word).join(' ').length;
    const punct = /[.!?:;,…]$/.test(word.word);
    if ((punct && current.length >= 2) || current.length >= 4 || chars >= 20 || /[.!?]$/.test(word.word)) flush();
  }
  flush();
  return out;
}

const OUTLINE = '0 0 2px #000, 0 4px 0 rgba(0,0,0,0.85), 4px 0 0 rgba(0,0,0,0.85), -4px 0 0 rgba(0,0,0,0.85), 0 -4px 0 rgba(0,0,0,0.85), 0 10px 30px rgba(0,0,0,0.6)';

const Captions = ({ words, palette, caption }: { words: CaptionWord[]; palette: Record<string, string>; caption: CaptionStyle }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const all = pages(words);
  const index = all.findIndex((p, i) => t >= p.start - 0.04 && t < Math.min(all[i + 1]?.start ?? p.end + 0.5, p.end + 0.5));
  if (index < 0) return null;
  const page = all[index];
  const pop = interpolate(t - page.start, [0, 0.1], [0.85, 1], { ...clamp, easing: POP });
  const family = caption.fonteLegenda ?? caption.fonte;
  const condensed = family === 'Bebas Neue';
  const box: CSSProperties =
    caption.estiloLegenda === 'caixa-clara'
      ? { background: '#FFFFFF', borderRadius: 22, padding: '14px 30px', boxShadow: '0 10px 30px rgba(0,0,0,0.35)' }
      : caption.estiloLegenda === 'faixa-escura'
        ? { background: 'rgba(8,10,20,0.72)', borderRadius: 14, padding: '12px 28px' }
        : {};
  const ink = caption.estiloLegenda === 'caixa-clara' ? '#111827' : palette.ink;
  const shadow = caption.estiloLegenda === 'contorno' ? OUTLINE : caption.estiloLegenda === 'sombra' ? '0 4px 24px rgba(0,0,0,0.9), 0 2px 4px rgba(0,0,0,0.8)' : undefined;
  return (
    <div
      style={{
        position: 'absolute',
        left: SAFE.side,
        right: SAFE.right - 40,
        top: SAFE.captionTop,
        height: SAFE.captionBottom - SAFE.captionTop,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          transform: `scale(${pop})`,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          columnGap: condensed ? 22 : 30,
          rowGap: 4,
          textAlign: 'center',
          fontFamily: fontFor(family),
          fontWeight: caption.pesoLegenda ?? caption.peso,
          fontSize: condensed ? 96 : caption.estiloLegenda === 'caixa-clara' || caption.estiloLegenda === 'faixa-escura' ? 66 : 78,
          lineHeight: 1.08,
          letterSpacing: condensed ? 1 : -1,
          textTransform: caption.caixaAlta ? 'uppercase' : 'none',
          ...box,
        }}
      >
        {page.words.map((w, i) => {
          const active = t >= w.start - 0.02 && t < w.end + 0.06;
          return (
            <span
              key={i}
              style={{
                display: 'inline-block',
                color: w.key ? caption.destaque : ink,
                transform: `scale(${active ? 1.06 : 1})`,
                textShadow: shadow,
              }}
            >
              {w.word.replace(/[,;:]$/, '')}
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const Video = (props: VideoProps) => {
  const { palette } = props;
  return (
    <AbsoluteFill style={{ backgroundColor: palette.background }}>
      {props.shots.map((shot) => (
        <Sequence key={shot.id} from={shot.startFrame} durationInFrames={shot.durationFrames} layout="none">
          <ShotView shot={shot} />
        </Sequence>
      ))}
      {/* Legibility gradients behind keyword and captions. */}
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(180deg, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 52%, rgba(0,0,0,0.55) 72%, rgba(0,0,0,0.25) 100%)',
        }}
      />
      {props.shots.map((shot) => (
        <Sequence key={`k-${shot.id}`} from={shot.startFrame} durationInFrames={shot.durationFrames} layout="none">
          <Keyword shot={shot} palette={palette} caption={props.caption} />
        </Sequence>
      ))}
      <Captions words={props.words} palette={palette} caption={props.caption} />
      {props.voice.map((clip) => (
        <Sequence key={`v-${clip.src}`} from={clip.startFrame} layout="none">
          <Audio src={staticFile(clip.src)} volume={clip.volume} />
        </Sequence>
      ))}
      {props.sfx.map((clip, i) => (
        <Sequence key={`s-${i}`} from={clip.startFrame} layout="none">
          <Audio src={staticFile(clip.src)} volume={clip.volume} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
