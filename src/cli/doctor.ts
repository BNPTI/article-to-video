// pnpm run doctor (plain "pnpm doctor" is a pnpm built-in): checks the setup of docs/setup.md, one line per item, with what to do when something is missing.
//   --rapido     skips the calls that use your accounts (Claude, ElevenLabs, Gemini)
//   --completo   also generates one test image on Gemini (~US$ 0.07) to prove billing is on
import { existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { GUI, IMAGE, TTS } from '../config.js';
import { claudeBilledByApi, ENV_PATH, hasCommand, loadKeys, ROOT, run } from '../lib/common.js';

type Level = 'ok' | 'aviso' | 'falta';
const results: { level: Level; item: string; detail: string }[] = [];
const add = (level: Level, item: string, detail: string) => {
  results.push({ level, item, detail });
  const mark = level === 'ok' ? '\x1b[32m OK  \x1b[0m' : level === 'aviso' ? '\x1b[33mAVISO\x1b[0m' : '\x1b[31mFALTA\x1b[0m';
  console.log(`${mark} ${item.padEnd(22)} ${detail}`);
};
const quick = process.argv.includes('--rapido');
const full = process.argv.includes('--completo');

async function version(cmd: string, args = ['--version']): Promise<string | null> {
  if (!(await hasCommand(cmd))) return null;
  const { stdout, stderr } = await run(cmd, args, { allowFail: true, timeoutMs: 30_000 }).catch(() => ({ stdout: '', stderr: '' }));
  return (stdout || stderr).split('\n')[0].trim();
}

console.log('Verificando o ambiente do article-to-video (docs/setup.md)\n');

// 1. Base tools
const [major, minor] = process.versions.node.split('.').map(Number);
if (major > 20 || (major === 20 && minor >= 11)) add('ok', 'Node.js', `v${process.versions.node}`);
else add('falta', 'Node.js', `v${process.versions.node}: instale o Node 20.11 ou mais novo (22 LTS recomendado)`);

const pnpm = await version('pnpm');
pnpm ? add('ok', 'pnpm', pnpm) : add('falta', 'pnpm', 'instale com: corepack enable && corepack prepare pnpm@latest --activate');

existsSync(join(ROOT, 'node_modules', 'remotion')) && existsSync(join(ROOT, 'node_modules', 'sharp'))
  ? add('ok', 'dependências', 'node_modules instalado')
  : add('falta', 'dependências', 'rode: pnpm install');

const ffmpeg = await version('ffmpeg', ['-version']);
const ffprobe = await version('ffprobe', ['-version']);
ffmpeg && ffprobe
  ? add('ok', 'ffmpeg', ffmpeg.replace(/ Copyright.*/, ''))
  : add('falta', 'ffmpeg', 'instale o ffmpeg (com ffprobe): macOS "brew install ffmpeg"; Ubuntu "sudo apt install ffmpeg"; Windows: use o WSL');

// 2. Claude Code (writer and editor)
const claude = await version('claude');
if (!claude) add('falta', 'Claude Code', 'instale: npm install -g @anthropic-ai/claude-code (ou o instalador oficial) e rode "claude" uma vez para logar');
else if (quick) add('aviso', 'Claude Code', `${claude}; login não testado (--rapido)`);
else {
  try {
    const { claudeJson } = await import('../lib/claude.js');
    const r = await claudeJson<{ ok: boolean }>({
      system: 'Responda apenas o JSON pedido.',
      prompt: 'Responda ok=true.',
      schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } },
      timeoutMs: 180_000,
    });
    add('ok', 'Claude Code', `${claude}; modelo ${r.model}; ${claudeBilledByApi() ? 'cobrança por API (ANTHROPIC_API_KEY): o roteiro custa de verdade, veja docs/custos.md' : 'usando o login (assinatura)'}`);
  } catch (error) {
    add('falta', 'Claude Code', `${claude} instalado, mas "claude -p" falhou: rode "claude" uma vez e faça login (${(error as Error).message.slice(0, 160)})`);
  }
}

// 3. Keys
existsSync(ENV_PATH) ? add('ok', '.env', ENV_PATH.replace(ROOT + '/', '')) : add('falta', '.env', 'copie: cp .env.example .env e preencha as chaves');
const keys = loadKeys();

if (!keys.elevenLabs) add('falta', 'ElevenLabs', 'ELEVENLABS_API_KEY vazia no .env (docs/setup.md, passo 5)');
else if (quick) add('aviso', 'ElevenLabs', 'chave presente; não testada (--rapido)');
else {
  const headers = { 'xi-api-key': keys.elevenLabs, 'content-type': 'application/json' };
  const sub = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers }).catch(() => null);
  let plan = '';
  if (sub?.ok) {
    const s = (await sub.json()) as { tier: string; character_count: number; character_limit: number };
    plan = `plano ${s.tier}, ${(s.character_limit - s.character_count).toLocaleString('pt-BR')} créditos livres no mês`;
  }
  const tts = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${TTS.elevenLabsVoiceId}?output_format=mp3_22050_32`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: 'Olá.', model_id: TTS.elevenLabsModel }),
  }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }) as Response);
  if (tts.ok) add('ok', 'ElevenLabs', `voz ${TTS.elevenLabsVoiceName} respondeu${plan ? `; ${plan}` : ''}`);
  else {
    const body = (await tts.text()).slice(0, 200);
    const hint = /voice/i.test(body)
      ? 'a voz padrão não está disponível na sua conta: escolha uma voz pt-BR em elevenlabs.io (Voices) e ponha o id em ELEVENLABS_VOICE_ID'
      : tts.status === 401
        ? 'chave inválida ou sem a permissão "Text to Speech"'
        : 'confira o plano e os créditos';
    add('falta', 'ElevenLabs', `HTTP ${tts.status}: ${hint} (${body})`);
  }
}

if (!keys.gemini && IMAGE.provider === 'antigravity') add('aviso', 'Gemini', 'GEMINI_API_KEY vazia: imagens só pelo Antigravity, sem a API de reserva');
else if (!keys.gemini) add('aviso', 'Gemini', 'GEMINI_API_KEY vazia: imagens viram ilustrações SVG do Claude e a revisão de idioma perde um revisor');
else if (quick) add('aviso', 'Gemini', 'chave presente; não testada (--rapido)');
else {
  const models = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': keys.gemini } }).catch(() => null);
  if (!models?.ok) add('falta', 'Gemini', `a chave não lista modelos (HTTP ${models?.status ?? 'sem rede'}): gere outra em aistudio.google.com/apikey`);
  else {
    const names = ((await models.json()) as { models: { name: string }[] }).models.map((m) => m.name.replace('models/', ''));
    if (!names.includes(IMAGE.geminiModel)) add('aviso', 'Gemini', `chave ok, mas o modelo ${IMAGE.geminiModel} não aparece para ela; ajuste IMAGE.geminiModel em src/config.ts`);
    else if (!full) add('ok', 'Gemini', `chave ok, ${IMAGE.geminiModel} disponível; faturamento não testado (pnpm run doctor --completo gera 1 imagem, ~US$ 0,07)`);
    else {
      const { geminiImage } = await import('../lib/gemini.js');
      const { tmpdir } = await import('node:os');
      try {
        await geminiImage(keys.gemini, 'A small paper boat on calm blue water, flat illustration, no text.', join(tmpdir(), 'article-to-video-doctor'), '3:4');
        add('ok', 'Gemini', `chave ok e imagem de teste gerada: faturamento ativo`);
      } catch (error) {
        add('falta', 'Gemini', `a imagem de teste falhou: ative o faturamento do projeto no Google AI Studio (${(error as Error).message.slice(0, 160)})`);
      }
    }
  }
}

// 4. Optional reviewers and OCR
const codex = await version('codex');
if (!codex) add('aviso', 'Codex (opcional)', 'não instalado: a checagem de fatos usa o Gemini (ou o próprio Claude) como segunda opinião');
else {
  const { codexAvailable } = await import('../lib/second-opinion.js');
  (await codexAvailable()) ? add('ok', 'Codex (opcional)', `${codex}, logado`) : add('aviso', 'Codex (opcional)', `${codex} sem login: rode "codex login" ou ignore`);
}

// Antigravity CLI (optional): Nano Banana and Gemini text on a Google AI subscription instead of the paid API.
{
  const { agyBin, agyJson } = await import('../lib/antigravity.js');
  const { GEMINI_TEXT } = await import('../config.js');
  const bin = await agyBin();
  const wanted = [IMAGE.provider === 'antigravity' ? 'imagens' : '', GEMINI_TEXT.provider === 'antigravity' ? 'texto' : ''].filter(Boolean);
  const agyVersion = bin ? await version(bin) : null;
  if (!wanted.length) {
    add('ok', 'Antigravity (opcional)', bin ? `${agyVersion} encontrado; para usar a assinatura Google AI, ponha VIDEO_IMAGE_PROVIDER=antigravity no .env (docs/setup.md)` : 'não usado (padrão: API do Gemini)');
  } else if (!bin) {
    add('aviso', 'Antigravity (opcional)', `${wanted.join(' e ')} pedidos via Antigravity, mas o agy não foi encontrado: o pipeline usa a API do Gemini`);
  } else if (quick) {
    add('aviso', 'Antigravity (opcional)', `${agyVersion} para ${wanted.join(' e ')}; login não testado (--rapido)`);
  } else {
    try {
      await agyJson<{ ok: boolean }>('Answer ok=true.', { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] });
      add('ok', 'Antigravity (opcional)', `${agyVersion} logado; ${wanted.join(' e ')} pela assinatura (imagem 40 a 90 s cada), com a API do Gemini de reserva`);
    } catch (error) {
      add('aviso', 'Antigravity (opcional)', `${agyVersion} não respondeu: rode "agy" uma vez e faça login com a conta Google da assinatura (${(error as Error).message.slice(0, 120)}). Até lá, a API do Gemini é usada.`);
    }
  }
}

const { ocrEngine } = await import('../lib/ocr.js');
const ocr = await ocrEngine();
ocr === 'apple-vision'
  ? add('ok', 'OCR das imagens', 'Apple Vision (grátis, local)')
  : ocr === 'gemini'
    ? add('ok', 'OCR das imagens', 'Gemini (fora do macOS ou sem swiftc): ~US$ 0,0005 por imagem')
    : add('aviso', 'OCR das imagens', 'sem OCR: imagens com texto pintado não são refeitas automaticamente');

// 5. Remotion's headless browser (downloaded once, ~100 MB)
try {
  const { ensureBrowser } = await import('@remotion/renderer');
  await ensureBrowser();
  add('ok', 'Navegador do render', 'Chrome Headless Shell do Remotion pronto');
} catch (error) {
  add('falta', 'Navegador do render', `não deu para baixar o Chrome Headless Shell: ${(error as Error).message.slice(0, 160)}`);
}

// 6. Presets and GUI port
const previews = existsSync(join(ROOT, 'presets', 'previews')) ? readdirSync(join(ROOT, 'presets', 'previews')).filter((f) => f.endsWith('.jpg')).length : 0;
previews ? add('ok', 'Presets', `${previews} prévias em presets/previews`) : add('aviso', 'Presets', 'sem prévias: rode pnpm preset-previews (gera só as que faltam)');

const free = await new Promise<boolean>((resolve) => {
  const server = createServer()
    .once('error', () => resolve(false))
    .once('listening', () => server.close(() => resolve(true)))
    .listen(GUI.port, '127.0.0.1');
});
free ? add('ok', 'Porta da GUI', `${GUI.port} livre`) : add('aviso', 'Porta da GUI', `${GUI.port} ocupada (a GUI já está no ar? Se não, defina VIDEO_GUI_PORT no .env)`);

const missing = results.filter((r) => r.level === 'falta');
console.log(missing.length ? `\n${missing.length} item(ns) faltando. Siga docs/setup.md e rode pnpm run doctor de novo.` : '\nTudo pronto. Suba a GUI com: pnpm gui');
process.exit(missing.length ? 1 : 0);
