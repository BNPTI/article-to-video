---
name: configurar-ambiente
description: Acompanha a pessoa no setup do article-to-video do zero (Node, pnpm, ffmpeg, Claude Code, chaves do ElevenLabs e do Gemini, Codex e Antigravity opcionais) até o pnpm run doctor ficar todo OK. Use quando alguém disser "configura o ambiente", "acabei de clonar", "o doctor falhou", "como crio a chave do ElevenLabs/Gemini" ou quando o novo-video parar por falta de setup.
---

# Configurar o ambiente

O roteiro completo está em `docs/setup.md`. Sua parte é rodar o que dá para rodar e guiar o que é da pessoa (contas, pagamentos e chaves).

1. Rode `pnpm run doctor --rapido` e mostre só as linhas AVISO e FALTA.
2. Para cada FALTA, na ordem do `docs/setup.md`:
   - **Instalação** (Node, pnpm, ffmpeg, `pnpm install`): proponha o comando exato para o sistema da pessoa (`uname -s`) e rode se ela concordar. Comandos com `sudo` ou que instalam algo global: peça antes.
   - **Contas e chaves** (ElevenLabs, Gemini, login do Claude, Codex): explique o passo do `docs/setup.md` (plano, onde criar a chave, faturamento e alerta de orçamento do Gemini) e peça para a pessoa colar a chave **direto no arquivo `.env`**, não no chat. Se ela colar no chat mesmo assim, grave no `.env` e avise que a chave ficou no histórico da conversa e que é bom gerar outra depois.
   - Nunca imprima o conteúdo do `.env` nem o valor de uma chave (nem com `cat`, `echo` ou `grep`). Para conferir se existe, use `grep -c '^GEMINI_API_KEY=.\+' .env`.
3. Rode `pnpm run doctor` (sem `--rapido`) no fim. Ele faz chamadas mínimas às contas (4 créditos do ElevenLabs, uma resposta curta do Claude). Para provar o faturamento do Gemini, ofereça `pnpm run doctor --completo` (uma imagem, ~US$ 0,07).
4. Com tudo OK, sugira o primeiro vídeo: `pnpm gui` e colar um link em "Novo vídeo", ou a skill `novo-video`.
