# Custos

**Um vídeo custa tipicamente US$ 1 a 1,70**, quase tudo em imagens (o vídeo de validação custou US$ 1,66; detalhe no fim). Nada é cobrado antes de você aprovar o roteiro e escolher o estilo: até ali só rodam o Claude (na sua assinatura) e, se configurado, centavos de Gemini.

Cada etapa registra o próprio custo em `out/<slug>/metrics.json`, somando todas as rodadas (refazer o roteiro ou uma imagem soma). A GUI mostra o total no topo da página do vídeo e o detalhe na aba **Produção**; o `report.md` traz a mesma tabela.

## Onde vai o dinheiro

| Etapa | Provedor | Quanto | Por quê |
|---|---|---|---|
| Roteiro, checagem, idioma, ajustes | Claude Code com login de assinatura | US$ 0 a mais | entra na cota da sua assinatura (Pro, Max, Team) |
| Checagem de fatos e revisão de idioma | Codex (assinatura ChatGPT) | US$ 0 a mais | opcional |
| Revisão de idioma (e checagem, sem Codex) | Gemini Pro | US$ 0,05 a 0,15 por rodada | segunda opinião independente |
| Amostras de pronúncia | ElevenLabs | ~50 créditos | só os termos em dúvida |
| Narração | ElevenLabs | 1.000 a 1.300 créditos | ~150 palavras + a frase de fecho; 1 crédito por caractere |
| Imagens | Gemini (Nano Banana) | US$ 0,07 por imagem, 8 a 13 imagens: US$ 0,55 a 0,90 | mais as refeitas quando o OCR acha texto pintado ou o detector acha faixas (0 a 3 por vídeo) |
| Imagens pelo Antigravity (opcional) | assinatura Google AI | US$ 0 a mais, dentro da cota | 40 a 90 s por imagem em vez de ~10 s; falha cai na API |
| OCR das imagens | Apple Vision (macOS) ou Gemini Flash | US$ 0 ou ~US$ 0,0005 por imagem | detecta texto pintado |
| Render | Remotion, local | US$ 0 | roda no seu computador |

**ElevenLabs:** no plano Starter (US$ 5 por 30 mil créditos no mês), um vídeo usa cerca de 4% dos créditos, o equivalente a US$ 0,20. O relatório converte créditos em dólar por esse preço (`PRICES.elevenLabsPer1kChars` em `src/config.ts`). Créditos não usados no mês não acumulam: a conta real é a assinatura.

## Claude pela API

Com `ANTHROPIC_API_KEY` no `.env`, as chamadas do Claude são cobradas por token e entram no custo cobrado. Um vídeo passa por várias rodadas de roteiro, checagem e revisão com o modelo padrão do Claude Code: o equivalente fica entre **US$ 5 e 10 por vídeo**. A coluna "Equivalente em API" da aba Produção mostra esse valor mesmo quando você usa a assinatura, para referência.

## Como gastar menos

- **Aprove o roteiro com calma.** Mudar texto depois do vídeo pronto refaz a voz das cenas alteradas e, se a imagem mudar, a imagem; o resto vem do cache.
- **Nos ajustes finais, comente só as cenas que precisam mudar.** Um comentário geral pode mexer em qualquer cena.
- **Trocar o preset de imagem depois** refaz todas as imagens (US$ 0,60 a 0,90).
- **Alerta de orçamento no Google Cloud** (passo 6 do `docs/setup.md`): avisa antes de surpresas.
- As prévias dos presets já vêm no repositório; `pnpm preset-previews` só gera as que faltarem (preset novo).

## Referência medida

Vídeo de validação deste repositório (11/12/2026, clone limpo, macOS, Claude por assinatura, Codex instalado, imagens pela API): artigo `https://claude.dev/blog/our-prs-doubled-every-45-days/`, presets papercraft + caixa limpa, um ajuste pedido na revisão final (só a cena de conclusão).

| Etapa | Custo | Observação |
|---|---:|---|
| Ingestão, roteiro, checagem (Codex) | US$ 0,00 | assinaturas |
| Revisão de idioma (Gemini 3.1 Pro) | US$ 0,12 | uma rodada |
| Amostras de pronúncia | US$ 0,01 | 2 termos |
| Narração | US$ 0,18 | 1.071 créditos (971 + 100 no ajuste) |
| Imagens | US$ 1,34 | 20 gerações para 12 imagens: 8 refeitas pelo detector de faixas e 1 pelo OCR (o preset papercraft, com camadas de papel, aciona mais o detector) |
| Ajuste final | US$ 0,00 a mais de imagem | só a voz da cena alterada; o resto veio do cache |
| **Total** | **US$ 1,66** | vídeo de 52,7 s |

Tempo: fase A em ~6 min; fase C em ~1,5 min (voz 4 s, imagens 53 s, render 23 s); o ajuste final em ~1 min. Sem refações de imagem, o mesmo vídeo ficaria perto de US$ 1,10.
