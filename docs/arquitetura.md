# Arquitetura

## Visão geral

```
 artigo (URL)
    │
    ▼
 ┌─────────────────────────── Fase A ───────────────────────────┐
 │ 01 ingestão        fetch + Readability → article.md, meta.json│
 │                    Claude → authority.json (quem, instituição)│
 │ 02 roteiro         Claude → script.json (ganchos, cenas, beats)│
 │ 03 checagem        Codex | Gemini | Claude → factcheck.md     │
 │                    Claude corrige as cenas apontadas (1 vez)  │
 │ 03b idioma         Claude + (Codex) + (Gemini) → idioma.md    │
 │ 03 checagem final  só leitura                                 │
 │ 03c pronúncia      glossário → pronuncia.json + amostras mp3  │
 └───────────────────────────────────────────────────────────────┘
    │  portão "roteiro"  (nada pago com voz ou imagem até aqui)
    ▼
 ┌─────────── Fase B ───────────┐
 │ nada roda                    │
 └──────────────────────────────┘
    │  portão "presets"  (preset de imagem + preset de legenda)
    ▼
 ┌─────────────────────────── Fase C ───────────────────────────┐
 │ 04 voz       ElevenLabs com timestamps por caractere          │
 │ 05 imagens   Nano Banana (Gemini) no preset; OCR e detector   │
 │              de faixas refazem a imagem com defeito           │
 │ 06 render    Remotion (Chrome headless local) → <slug>.mp4    │
 │ 07 relatório report.md + description.txt + custo por etapa    │
 └───────────────────────────────────────────────────────────────┘
    │  portão "revisao-final"
    │     ajustes → 08 ajuste (Claude muda só as cenas comentadas)
    │               → fase C de novo, com cache de voz e imagem
    ▼
 aprovado → upload manual → links e métricas na GUI
```

Tudo roda na máquina de quem usa. Os únicos serviços externos são as contas da própria pessoa: Claude Code (login ou `ANTHROPIC_API_KEY`), ElevenLabs, Gemini (API, ou a assinatura Google AI pelo Antigravity CLI com a API de reserva) e, opcionalmente, Codex.

## Estado em arquivos

Cada vídeo é uma pasta `out/<slug>/`. Não há banco nem nuvem: apagar a pasta apaga o vídeo.

| Arquivo | Quem escreve | Para quê |
|---|---|---|
| `state.json` | pipeline (só quem segura o `.lock`) | fase, portão aguardado, revisão de cada portão, progresso, último erro, histórico |
| `.lock` | pipeline | um comando por vídeo de cada vez (pid + comando) |
| `controle.json` | GUI ou `pnpm video controle` | quem aplica as decisões: `gui` ou `agente` |
| `agente.json` | `pnpm video aguardar` | existe enquanto alguém está bloqueado esperando a decisão |
| `gates/<portão>.request.json` | pipeline | o que está em revisão (número da revisão, resumo) |
| `gates/<portão>.decision.json` | GUI ou `pnpm video decidir` | a decisão do revisor, ainda não aplicada |
| `gates/historico/*.json` | pipeline | cada decisão aplicada, com o resumo do que foi feito |
| `01-ingest/` … `06-render/` | etapas | artefatos de cada etapa (veja `README.md`) |
| `metrics.json` | etapas | tempo e custo por etapa, somando as rodadas |
| `publicacao.json` | GUI | links publicados e métricas por plataforma |
| `review-notes.md`, `locked.json` | pipeline | comentários acumulados e trechos travados, lidos em toda reescrita |

A GUI só valida e grava a decisão: ela aceita decisão apenas para o portão aberto e para a revisão atual (se o pipeline publicou uma revisão nova enquanto você lia, ela pede para recarregar).

## Comunicação entre a GUI e o agente

O problema: a GUI é uma página no navegador e o agente é uma sessão do Claude Code no terminal. O agente não pode ficar perguntando "já decidiu?" em laço (isso gasta tokens a cada volta), e a GUI não tem como "digitar" na sessão.

A solução escolhida usa um recurso padrão do Claude Code: **um comando rodado em segundo plano (`run_in_background`) reativa a sessão quando termina**. A skill `novo-video` roda, em segundo plano, um comando que **bloqueia** até a decisão aparecer em disco:

```
 Navegador (GUI)               Servidor da GUI (pnpm gui)             Claude Code (sessão do vídeo)
 ───────────────               ──────────────────────────             ─────────────────────────────
                                                                      pnpm video novo <url>   (fase A)
                                                                      pnpm video aguardar <slug>
                                                                        └─ em segundo plano; bloqueia
                                                                           (processo Node, 0 token,
                                                                            olha o disco a cada 2 s)
 revisor aprova ─── POST /decisao ──► grava gates/roteiro.decision.json
                                      controle = agente → não roda nada
                                                                        aguardar vê o arquivo e TERMINA
                                                                        (imprime a decisão)
                                                                      ◄─ o Claude Code reativa a sessão
                                                                      pnpm video avancar <slug>
                                                                        aplica, roda a fase seguinte,
                                                                        abre o próximo portão
                                                                      pnpm video aguardar <slug> ...
```

Por que esta e não outra:

| Opção | Avaliação |
|---|---|
| **Comando bloqueante em segundo plano** (escolhida) | Funciona com qualquer instalação do Claude Code, sem configurar nada: nem servidor MCP, nem hook. Zero token enquanto espera; a sessão acorda uma vez por decisão. Se o comando passar do tempo máximo (o Claude Code encerra comandos em segundo plano depois de até 2 h), ele sai com código 3 e a skill manda rodar de novo: no pior caso, uma reativação a cada ~2 h de espera. |
| Servidor MCP local com uma ferramenta "esperar decisão" | Uma chamada de ferramenta bloqueia o turno inteiro (a sessão fica presa, sem conversar) e tem timeout de ferramenta. Exige registrar o servidor em cada máquina. Não acrescenta nada ao comando bloqueante. |
| Hooks do Claude Code (`Stop`, `SessionStart`) | Hook roda em eventos da própria sessão, não em eventos externos. Um hook `Stop` que bloqueia até a decisão trava a interface e tem timeout curto. Serve para validar, não para acordar. |
| Polling dentro da LLM (`/loop`, `sleep` + `status`) | Gasta tokens a cada volta e polui o contexto. Proibido no `CLAUDE.md` do projeto. |

### Sem agente

O agente é opcional. Há três jeitos de rodar sem ele:

1. **Só a GUI** (padrão para vídeo criado pela GUI): `controle = gui`. Ao gravar a decisão, o próprio servidor da GUI dispara `pnpm video avancar <slug>` como processo destacado (log em `out/<slug>/logs/`). O botão "Tentar de novo" reexecuta o último comando que falhou.
2. **Terminal em piloto automático:** `pnpm video piloto <slug>` faz `aguardar` + `avancar` em laço até o vídeo ser aprovado.
3. **Terminal à mão:** `pnpm video decidir <slug> roteiro aprovar` e `pnpm video avancar <slug>`.

O seletor "Decisões aplicadas por" na página do vídeo troca entre `gui` e `agente`. Se o controle é do agente mas ninguém está aguardando (a sessão fechou), a GUI avisa e oferece "Aplicar pela GUI agora".

### Garantias

- **Um comando por vez:** `.lock` com pid; um segundo `avancar` falha com mensagem clara em vez de aplicar a mesma decisão duas vezes.
- **Retomada:** a decisão só sai de `gates/` depois que a fase seguinte terminou. Se algo falhar no meio, o erro vai para `state.json` (e para a GUI), a decisão continua pendente e rodar de novo o mesmo comando retoma; voz e imagens que não mudaram vêm do cache.
- **Nada exposto:** o servidor da GUI escuta só em `127.0.0.1`, recusa POST de outra origem e só serve arquivos de dentro de `out/<slug>/` e `presets/previews/`.

## Código

| Pasta | Conteúdo |
|---|---|
| `src/cli/video.ts` | orquestrador das fases e portões (`pnpm video ...`) |
| `src/cli/doctor.ts` | verificação do ambiente (`pnpm run doctor`) |
| `src/steps/` | uma etapa por arquivo, cada uma roda sozinha (`pnpm script <slug>` etc.) |
| `src/lib/state.ts` | estado, portões, lock e quem aguarda |
| `src/lib/claude.ts`, `codex.ts`, `gemini.ts`, `antigravity.ts`, `second-opinion.ts` | chamadas aos modelos |
| `src/remotion/` | a composição do vídeo (layout, legendas, palavras-chave, efeitos) |
| `gui/server.ts`, `gui/client/` | a GUI local (Node `http` + React empacotado pelo esbuild na subida) |
| `presets/` | presets de imagem e legenda, glossário pt-BR e prévias |
