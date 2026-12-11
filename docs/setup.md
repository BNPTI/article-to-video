# Setup do zero

Tempo: uns 20 minutos, a maior parte criando as contas. No fim, `pnpm run doctor` diz se está tudo certo.

Funciona em macOS e Linux. No Windows, use o WSL2 (Ubuntu) e siga os passos de Linux dentro dele.

## 1. Node.js 20.11+ e pnpm

```bash
node --version        # precisa ser v20.11 ou mais novo (o 22 LTS é o recomendado)
```

Se não tiver: macOS `brew install node@22`; Linux pelo [nvm](https://github.com/nvm-sh/nvm) (`nvm install 22`). Depois ative o pnpm, que já vem com o Node:

```bash
corepack enable
corepack prepare pnpm@latest --activate
pnpm --version
```

## 2. ffmpeg

Usado para tratar o áudio da narração (cortar silêncio, normalizar volume) e medir durações.

```bash
brew install ffmpeg            # macOS
sudo apt install -y ffmpeg     # Ubuntu / WSL
ffprobe -version               # tem que funcionar também
```

No macOS, instale também as ferramentas de linha de comando do Xcode (`xcode-select --install`), se ainda não tiver: elas trazem o `swiftc`, que compila o OCR local que detecta texto pintado nas imagens. Sem ele, o OCR usa o Gemini (frações de centavo por imagem).

## 3. O repositório

```bash
git clone https://github.com/BNPTI/article-to-video.git
cd article-to-video
pnpm install
cp .env.example .env
```

O `.env` fica só na sua máquina (está no `.gitignore`). Nunca o commite nem cole o conteúdo dele em chat, issue ou PR.

## 4. Claude Code (roteiro, checagem, revisão)

O Claude escreve o roteiro e faz as revisões chamando a CLI `claude` em modo headless. Instale e faça login uma vez:

```bash
curl -fsSL https://claude.ai/install.sh | bash     # ou: npm install -g @anthropic-ai/claude-code
claude                                              # abre a sessão; siga o login no navegador e saia com /exit
claude --version                                    # versão 2.x; atualize com: claude update
```

Duas formas de pagar, escolha uma:

| Forma | Como | Custo por vídeo |
|---|---|---|
| **Assinatura** (recomendado) | login com uma conta Claude Pro, Max, Team ou Enterprise | entra na cota da assinatura; nada a mais |
| **API** | ponha `ANTHROPIC_API_KEY=` no `.env` (chave do [Console da Anthropic](https://console.anthropic.com)) | cobrado por token: um vídeo usa o equivalente a US$ 5 a 10 com o modelo padrão, porque o roteiro passa por várias rodadas. O relatório soma esse valor no custo. |

## 5. ElevenLabs (narração)

1. Crie a conta em [elevenlabs.io](https://elevenlabs.io).
2. Assine o plano **Starter** (US$ 5/mês, 30 mil créditos por mês, com licença comercial). O modelo usado (`eleven_multilingual_v2`) gasta 1 crédito por caractere: um vídeo usa cerca de 1.000 a 1.300 créditos, então o Starter dá para uns 20 vídeos por mês. O plano gratuito não serve: não tem licença comercial e não usa as vozes da biblioteca pela API.
3. Em **Developers → API Keys**, crie uma chave com permissão de **Text to Speech** (e, se quiser que o `doctor` mostre os créditos, **User: Read**).
4. Cole no `.env`: `ELEVENLABS_API_KEY=...`

A voz padrão é a "Matheus" (pt-BR, masculina) da biblioteca de vozes. Para usar outra, escolha em **Voices**, copie o *voice ID* e ponha em `ELEVENLABS_VOICE_ID=`.

## 6. Gemini (imagens e segunda opinião)

1. Entre em [aistudio.google.com/apikey](https://aistudio.google.com/apikey) com uma conta Google e crie uma chave (ela fica num projeto do Google Cloud).
2. **Ative o faturamento do projeto** (no AI Studio: *Billing* / *Set up billing*). A geração de imagem (Nano Banana) não tem cota gratuita: sem faturamento, as imagens falham. Cada imagem custa cerca de US$ 0,07.
3. **Crie um alerta de orçamento:** em [console.cloud.google.com/billing](https://console.cloud.google.com/billing) → *Budgets & alerts* → *Create budget*, por exemplo US$ 10/mês com avisos em 50%, 90% e 100%. O alerta avisa; ele não bloqueia o gasto.
4. Cole no `.env`: `GEMINI_API_KEY=...`

Sem a chave do Gemini o pipeline ainda roda: as imagens viram ilustrações vetoriais desenhadas pelo Claude (bem mais simples) e a revisão de idioma perde um revisor.

### Alternativa: imagens e Gemini pela assinatura Google AI (Antigravity)

Se você tem uma assinatura Google AI (Pro ou Ultra), dá para gerar as imagens e rodar o revisor Gemini **dentro da cota da assinatura**, sem pagar a API, pelo [Antigravity CLI](https://antigravity.google) (`agy`):

1. Instale o Antigravity CLI pelo site oficial e rode `agy` uma vez para entrar com a conta Google da assinatura.
2. No `.env`: `VIDEO_IMAGE_PROVIDER=antigravity` (imagens) e/ou `VIDEO_TEXT_PROVIDER=antigravity` (revisor Gemini).
3. `pnpm run doctor` confere se o `agy` responde.

A troca: cada imagem leva **40 a 90 s** pelo Antigravity contra **~10 s** pela API (o vídeo inteiro, umas 12 imagens com 3 em paralelo, passa de ~1 para 3 a 6 minutos), e a geração consome a cota diária de imagens da assinatura. Qualquer falha (cota esgotada, login expirado) cai na API paga para aquela imagem, se a `GEMINI_API_KEY` estiver configurada; o relatório mostra quantas imagens foram por cada caminho. O padrão continua `api`, a opção que funciona com uma chave só.

## 7. Codex (opcional)

Se você tem ChatGPT Plus/Pro/Team, o Codex vira o checador de fatos (um modelo diferente do roteirista é o melhor checador) e um terceiro revisor de idioma, sem custo extra:

```bash
npm install -g @openai/codex
codex login
```

Sem o Codex, a checagem usa o Gemini (centavos) ou, sem Gemini, uma chamada separada do Claude. Para desligar o Codex mesmo instalado: `VIDEO_SEM_CODEX=1` no `.env`.

## 8. Verificação

```bash
pnpm run doctor
```

> É `pnpm run doctor`, com `run`: `pnpm doctor` sozinho é um comando do próprio pnpm.

Ele confere Node, pnpm, ffmpeg, o login do Claude (com uma chamada mínima), a chave e a voz do ElevenLabs (sintetiza "Olá.", 4 créditos), a chave e o modelo de imagem do Gemini, o Codex, o Antigravity (se configurado), o OCR, baixa o Chrome headless do Remotion (~140 MB, uma vez só) e vê se a porta da GUI está livre. Cada item que falta vem com o que fazer.

- `pnpm run doctor --rapido`: não usa as contas (só confere instalação e chaves presentes).
- `pnpm run doctor --completo`: gera também uma imagem de teste no Gemini (~US$ 0,07) para provar que o faturamento está ativo.

## 9. Primeiro vídeo

```bash
pnpm gui        # abre em http://localhost:4747
```

Cole o link de um artigo em **Novo vídeo** e siga a página. Ou peça ao Claude Code, dentro da pasta do repositório: "faz um vídeo deste artigo: <link>" (skill `novo-video`). Veja o `README.md` para o fluxo completo.

## Variáveis do `.env`

| Variável | Obrigatória | Para quê |
|---|---|---|
| `ELEVENLABS_API_KEY` | sim | narração |
| `GEMINI_API_KEY` | recomendada | imagens, OCR fora do macOS, segunda opinião |
| `ELEVENLABS_VOICE_ID` | não | outra voz (padrão: Matheus) |
| `ANTHROPIC_API_KEY` | não | usar o Claude pela API em vez da assinatura (cobra por token) |
| `VIDEO_GUI_PORT` | não | porta da GUI (padrão 4747) |
| `VIDEO_SEM_CODEX` | não | `1` ignora o Codex mesmo instalado |
| `TTS_GEMINI_SAMPLE` | não | `1` grava também uma amostra de voz do Gemini TTS para comparar |
| `VIDEO_IMAGE_PROVIDER` | não | `api` (padrão) ou `antigravity` (assinatura Google AI, com a API de reserva) |
| `VIDEO_TEXT_PROVIDER` | não | `api` (padrão) ou `antigravity` para o revisor Gemini |
| `AGY_BIN` | não | caminho do `agy`, se não estiver no PATH nem em `~/.local/bin` |
| `VIDEO_ENV_PATH` | não | (no shell) usar um `.env` em outro lugar |
