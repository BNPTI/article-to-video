import { Composition } from 'remotion';
import type { VideoProps } from './types';
import { Video } from './Video';

const placeholder: VideoProps = {
  fps: 30,
  durationInFrames: 300,
  shots: [],
  words: [],
  voice: [],
  sfx: [],
  palette: {},
  caption: { id: 'impacto', fonte: 'Inter', peso: 900, caixaAlta: true, destaque: '#FFB547', barraKeyword: '#FF6B81', animacaoKeyword: 'pop', estiloLegenda: 'contorno' },
};

export const Root = () => (
  <Composition
    id="Video"
    component={Video}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={300}
    defaultProps={placeholder}
    calculateMetadata={({ props }) => ({ durationInFrames: props.durationInFrames, fps: props.fps })}
  />
);
