# article-to-video: regras para o agente

Este repositório transforma um artigo num Short de 45 a 60 s em pt-BR, com três portões de revisão humana numa GUI local. Leia `README.md` e `docs/arquitetura.md` antes de mexer no código.

## Conduzindo um vídeo

- Use a skill `novo-video` (`.claude/skills/novo-video/SKILL.md`) sempre que alguém pedir um vídeo a partir de um link, ou para continuar, revisar ou ajustar um vídeo em andamento.
- **Quem decide é o humano, na GUI.** Nunca aprove, escolha preset ou rejeite em nome dele com `pnpm video decidir`. A única exceção é quando a pessoa diz a decisão no chat, com todas as letras ("aprova o roteiro", "usa low-poly com impacto"): aí registre exatamente o que ela disse.
- **Sem polling dentro da LLM.** Para esperar uma decisão, rode `pnpm video aguardar <slug>` com `run_in_background: true` (e o timeout máximo do Bash) e encerre o turno. O comando termina quando a decisão chega e a sessão é reativada. Nada de `sleep`, laço de `status`, `/loop` ou agendamento.
- Comandos longos (`novo`, `avancar`, `refazer`) levam minutos: rode em segundo plano e espere a notificação de término.
- Nunca gaste com voz ou imagem antes do roteiro aprovado e dos presets escolhidos. A fase C só roda por `pnpm video avancar` depois do portão de presets.
- Texto que o revisor escreveu ou pediu literalmente: `pnpm video travar <slug> <cena> "texto"` antes de qualquer reescrita.
- Não invente fato, número, cargo ou afiliação. A atribuição da fonte vem de `out/<slug>/01-ingest/authority.json`.
- O upload é sempre manual, pelo humano. Nunca publique em rede nenhuma.
- No chat, seja curto: o link da GUI (`http://localhost:4747/v/<slug>`) e uma ou duas linhas. O detalhe está na GUI e em `out/<slug>/report.md`.

## Mexendo no código

- TypeScript rodado com `tsx`; sem build. Antes de concluir: `pnpm typecheck` e `pnpm test`.
- Código, identificadores e comentários em inglês; textos para o usuário (GUI, logs de progresso, docs) em pt-BR.
- Estado só em arquivos de `out/<slug>/` (veja `src/lib/state.ts`). Só o processo que segura o `.lock` escreve `state.json`; a GUI escreve apenas decisões, `controle.json` e `publicacao.json`.
- Etapas novas registram tempo e custo com `recordMetric` (o relatório e a GUI somam tudo).
- Preços dos provedores ficam em `src/config.ts` (`PRICES`); ao mudar, atualize `docs/custos.md`.
- As regras de roteiro estão no prompt de `src/steps/02-script.ts` e em `docs/estilo.md` (lido pelo prompt). Mude os dois juntos e atualize `docs/roteiro.md`.
- O servidor da GUI escuta só em `127.0.0.1`. Mantenha assim.

## Repositório público

- Nunca commite `.env`, chaves, `out/`, logs, nomes de clientes, e-mails ou caminhos da sua máquina.
- Não inclua texto nem imagens de artigos de terceiros: nos exemplos, use só a URL.
- Antes de cada push: `git grep -nE '(sk-|AIza|xi-api-key: [A-Za-z0-9])' -- . ':!CLAUDE.md'` não pode achar nada, e `git status` não pode listar `.env` nem `out/`.
