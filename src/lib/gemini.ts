// Gemini API (Google AI Studio key, GEMINI_API_KEY): JSON answers from a text model, images (Nano Banana) and a
// cheap vision check used as OCR when macOS Vision is not available.
import { readFileSync, writeFileSync } from 'node:fs';
import { GEMINI_TEXT, IMAGE } from '../config.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { data: string; mimeType: string } }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
};

async function call(apiKey: string, model: string, body: unknown): Promise<GeminiResponse> {
  const response = await fetch(`${BASE}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${model} HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return (await response.json()) as GeminiResponse;
}

// Structured JSON from the first text model that answers. Cost estimated from the token counts.
export async function geminiJson<T>(apiKey: string, prompt: string, schema: object): Promise<{ data: T; model: string; usd: number }> {
  let lastError = '';
  for (const model of GEMINI_TEXT.models) {
    try {
      const json = await call(apiKey, model, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0.2 },
      });
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      const u = json.usageMetadata ?? {};
      const usd =
        ((u.promptTokenCount ?? 0) * GEMINI_TEXT.pricePerMTokens.input +
          ((u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0)) * GEMINI_TEXT.pricePerMTokens.output) /
        1_000_000;
      return { data: JSON.parse(text) as T, model, usd };
    } catch (error) {
      lastError = (error as Error).message;
    }
  }
  throw new Error(`Gemini failed: ${lastError}`);
}

// One image (Nano Banana). Returns the written file (png or jpg, by the returned mime type).
export async function geminiImage(apiKey: string, prompt: string, basePath: string, aspectRatio = '3:4'): Promise<string> {
  const data = await call(apiKey, IMAGE.geminiModel, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } },
  });
  const image = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!image) throw new Error('Gemini returned no image');
  const file = `${basePath}.${/png/.test(image.mimeType) ? 'png' : 'jpg'}`;
  writeFileSync(file, Buffer.from(image.data, 'base64'));
  return file;
}

// Words painted in an image, read by a small vision model. Used only where macOS Vision is unavailable.
export async function geminiTextIn(apiKey: string, file: string): Promise<string[]> {
  const mimeType = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const json = await call(apiKey, GEMINI_TEXT.visionModel, {
    contents: [
      {
        parts: [
          { inlineData: { mimeType, data: readFileSync(file).toString('base64') } },
          { text: 'List every legible word, letter sequence or number painted in this image (signs, labels, screens, paper). Ignore abstract marks that do not read as letters. Answer as JSON.' },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: { type: 'object', properties: { words: { type: 'array', items: { type: 'string' } } }, required: ['words'] },
      temperature: 0,
    },
  });
  const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '{"words":[]}';
  return ((JSON.parse(text) as { words: string[] }).words ?? []).filter((w) => (w.match(/\p{L}/gu)?.length ?? 0) >= 3);
}
