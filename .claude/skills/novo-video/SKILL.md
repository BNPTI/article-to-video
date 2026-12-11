---
name: novo-video
description: Conduz a produção de UM Short de 45 a 60 s a partir do link de um artigo, do roteiro ao vídeo aprovado, parando nos portões de decisão do humano (roteiro, estilo, revisão final) na GUI local (pnpm gui, http://localhost:4747). Use quando alguém colar o link de um artigo ou disser "faz um vídeo deste artigo", "novo vídeo <url>", "continua o vídeo <slug>", quando um `pnpm video aguardar` em segundo plano terminar, ou quando pedirem status ou ajuste de um vídeo em andamento.
---

# Novo vídeo

Você conduz um vídeo por vez. Quem decide é o humano, na GUI; você roda o pipeline, confere o resultado e espera a próxima decisão **sem polling**: um comando bloqueante em segundo plano reativa esta sessão quando a decisão chega.

## Antes de tudo

1. Rode `pnpm run doctor --rapido`. Se faltar algo, mostre a linha que falta e aponte o passo do `docs/setup.md`; pare aí.
2. Garanta a GUI no ar: `curl -s localhost:${VIDEO_GUI_PORT:-4747}/api/videos >/dev/null || (pnpm gui &)` em segundo plano (`run_in_background: true`). Diga à pessoa para abrir `http://localhost:4747`.

## Passo a passo

1. **Início** (a pessoa colou um link):
   - `pnpm video novo <url> --controle agente` com `run_in_background: true`. Leva de 5 a 8 minutos. Encerre o turno e espere a notificação de término.
   - Quando terminar: leia `out/<slug>/03-factcheck/factcheck.md`. Se sobrou afirmação "SEM SUPORTE" ou "DISTORCIDA", ou "ATRIBUIÇÃO AUSENTE", conte isso à pessoa em uma linha (ela decide na GUI se pede ajuste).
   - Mande o link `http://localhost:4747/v/<slug>` e 1 linha de resumo.
   - Rode **`pnpm video aguardar <slug>`** com `run_in_background: true` e `timeout: 7200000`. Encerre o turno.
2. **Quando o `aguardar` terminar**, leia a saída:
   - **código 0 com uma decisão:** rode `pnpm video avancar <slug>` em segundo plano e espere terminar. Ele aplica a decisão e roda a fase seguinte:
     - roteiro aprovado → abre o portão de estilo (rápido);
     - roteiro com ajustes ou comentários → reescreve, refaz checagem e idioma (5 min);
     - presets escolhidos → voz, imagens e render (3 a 8 min, ~US$ 1);
     - ajustes na revisão final → o Claude muda só as cenas comentadas e o vídeo é refeito com cache;
     - vídeo aprovado → fim.
     Depois, confira o resultado (o `factcheck.md` depois de reescritas; o `report.md` e a duração depois do render), mande 1 ou 2 linhas com o link e rode de novo `pnpm video aguardar <slug>` em segundo plano. Se o vídeo foi aprovado, informe o caminho do MP4 e do `description.txt` e não rode mais nada.
   - **código 3 (tempo esgotado):** ninguém decidiu ainda. Rode `pnpm video aguardar <slug>` de novo em segundo plano, sem mensagem para a pessoa.
   - **código 4 (erro):** o último comando falhou. Leia `pnpm video status <slug>` e o log em `out/<slug>/logs/` (ou a saída do comando), corrija a causa se for do ambiente (chave, crédito, rede) ou explique à pessoa, e rode o mesmo comando de novo: ele retoma de onde parou.
3. **Status:** `pnpm video status <slug>` (ou `pnpm video lista`).

## Ajustes pedidos no chat

- "Troca a frase X da cena s03 por Y": edite `out/<slug>/02-script/script.json` (só o `text` do beat; mantenha ids e visuais), rode `pnpm video travar <slug> s03 "Y"` e:
  - se o vídeo está no portão do roteiro com uma decisão pendente: `pnpm video aplicar <slug> --resumo "..."`;
  - se está na revisão final: `pnpm video refazer <slug> --resumo "..."` (voz e imagens das outras cenas vêm do cache).
- "Refaz a imagem da cena s05": `pnpm visuals <slug> s05-b0` e depois `pnpm video refazer <slug>`.
- Decisões ("aprova", "usa o preset X") só se a pessoa disser explicitamente no chat: `pnpm video decidir <slug> <portão> ...`. Na dúvida, peça para decidir na GUI.

## Regras

- **Nunca** use `sleep`, laço de `status`, `/loop` ou agendamento para esperar decisão. Só `pnpm video aguardar` em segundo plano.
- Um comando do pipeline por vez por vídeo (há um lock). Se der "já há um comando rodando", espere a notificação dele.
- Nunca gaste com voz ou imagem antes do roteiro aprovado e dos presets escolhidos.
- Não publique em rede nenhuma: o upload é manual, com o `description.txt` e o rótulo de IA.
- Chat curto: link da GUI e 1 ou 2 linhas. Detalhes ficam na GUI e no `report.md`.
- Se a pessoa fechar esta sessão, o vídeo não se perde: ela pode continuar pela GUI ("Aplicar pela GUI agora") ou abrir outra sessão e dizer "continua o vídeo <slug>" (você rode `pnpm video aguardar <slug>` em segundo plano, ou `avancar` se já houver decisão pendente).
