import './lib/env.js'; // .env first: the settings below read process.env

// Production defaults. Taste decisions already made for this pipeline (see docs/estilo.md):
// ElevenLabs voice at 1.1x, no background music, no channel name or title anywhere in the video,
// visual identity from the versioned presets in presets/ (image and caption), chosen per video at the style gate.
export const CHANNEL = {
  showNameInVideo: false,
};

export const VIDEO = {
  width: 1080,
  height: 1920,
  fps: 30,
  // Only the short is produced: 45-60 s; whoever wants depth reads the article (link in the description).
  targetSeconds: 52,
  minSeconds: 45,
  maxSeconds: 60,
  hardMaxSeconds: 300,
  tailSeconds: 0.5, // no end card: the source goes in description.txt; just let the last word breathe
  closingLine: 'O link do artigo está na descrição.', // spoken after the conclusion, no extra screen
  sceneGapSeconds: 0.35,
};

export const TTS = {
  // Default voice: "Matheus" (pt-BR, male) from the ElevenLabs voice library. Override with ELEVENLABS_VOICE_ID.
  elevenLabsVoiceId: process.env.ELEVENLABS_VOICE_ID || '36rVQA1AOIPwpA3Hg1tC',
  elevenLabsVoiceName: process.env.ELEVENLABS_VOICE_ID ? 'personalizada' : 'Matheus',
  elevenLabsModel: 'eleven_multilingual_v2',
  elevenLabsSpeed: 1.1, // 1.0 reads ~136 words per minute; 1.1 keeps a ~150-word script inside 60 s
  geminiTtsModels: ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'],
  geminiVoice: 'Kore',
};

// Public list prices used to estimate cost. Update when the providers change them (docs/custos.md).
export const PRICES = {
  // ElevenLabs Starter: US$ 5 for 30k credits a month; eleven_multilingual_v2 uses 1 credit per character.
  elevenLabsPer1kChars: 0.167,
  geminiTtsPer1kChars: 0.02, // rough estimate, only for the optional Gemini TTS sample
  geminiImagePerImage: 0.067, // Nano Banana 2 (gemini-3.1-flash-image), ~1K image, estimate
  geminiOcrCheck: 0.0005, // one gemini-2.5-flash vision call, only when macOS Vision is not available
};

// Second opinions (fact-check and language review) through the Gemini API. Price estimate per 1M tokens.
export const GEMINI_TEXT = {
  // 'api' (default) = paid Gemini API with GEMINI_API_KEY. 'antigravity' = Gemini through the Antigravity CLI on a
  // Google AI subscription (no API cost), falling back to the API when it fails. See docs/setup.md.
  provider: (process.env.VIDEO_TEXT_PROVIDER === 'antigravity' ? 'antigravity' : 'api') as 'antigravity' | 'api',
  models: ['gemini-3.1-pro-preview', 'gemini-2.5-pro', 'gemini-2.5-flash'],
  pricePerMTokens: { input: 2, output: 12 },
  visionModel: 'gemini-2.5-flash',
};

export const IMAGE = {
  // 'api' (default) = paid Gemini API (~10 s per image). 'antigravity' = Nano Banana through the Antigravity CLI on a
  // Google AI subscription (40-90 s per image, subscription quota, no API cost), falling back to the API when it fails.
  provider: (process.env.VIDEO_IMAGE_PROVIDER === 'antigravity' ? 'antigravity' : 'api') as 'antigravity' | 'api',
  antigravityConcurrency: 3,
  geminiModel: 'gemini-3.1-flash-image', // "Nano Banana 2"
};

// Neutral palette for the Remotion layout and the SVG fallback (when there is no Gemini key).
export const STYLE = {
  palette: {
    background: '#0B1020',
    surface: '#151C33',
    ink: '#F4F6FB',
    muted: '#9AA4C0',
    primary: '#5EC8F2', // cyan
    accent: '#FFB547', // amber
    danger: '#FF6B81', // coral
    success: '#7BE0A0', // mint
  },
  // Fallback style when there is no Gemini key: Claude draws the scene as SVG.
  illustrationBrief: `Flat editorial vector illustration, geometric shapes, thick rounded strokes, soft long shadows, generous negative space, no gradients except subtle background ones.
Use ONLY this palette: background #0B1020, surface #151C33, ink #F4F6FB, muted #9AA4C0, cyan #5EC8F2, amber #FFB547, coral #FF6B81, mint #7BE0A0.
Anonymous people only (silhouettes, hands, seen from behind). Never draw letters, words, numbers or logos inside illustrations. No real brands, no real people.`,
};

// Local review GUI.
export const GUI = {
  port: Number(process.env.VIDEO_GUI_PORT || 4747),
};
