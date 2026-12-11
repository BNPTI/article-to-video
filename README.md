# article-to-video

Transforma um artigo técnico num **Short de 45 a 60 segundos** (vertical, 1080x1920, em português do Brasil) que explica a ideia central do artigo, com narração, imagens num estilo escolhido, legendas animadas e a descrição pronta para o upload.

Você não precisa saber nada de edição de vídeo: cola o link, aprova o roteiro, escolhe o estilo e assiste ao resultado. Tudo roda na sua máquina, com as suas contas, e cada etapa que custa dinheiro só começa depois da sua aprovação. Custo típico: **US$ 1 a 1,50 por vídeo** ([docs/custos.md](docs/custos.md)).

## Exemplo

```bash
pnpm gui
# abra http://localhost:4747 e cole: https://claude.dev/blog/unhobbling-agent-harnesses/
```

Uns 6 minutos depois, a página mostra o roteiro: o gancho escolhido (e 4 alternativas), cada cena com a narração, o texto na tela e a ideia da imagem, a checagem de fatos de cada afirmação contra o artigo e como cada termo em inglês vai ser falado (com play). Você aprova, edita um trecho ou pede ajustes. Depois escolhe um dos 7 estilos de imagem e um dos 4 de legenda, olhando as prévias. Em 3 a 8 minutos o vídeo aparece com player, a lista de cenas com o minuto de cada uma e a descrição para copiar.

## Fluxo

```
 link do artigo
   │  Fase A: lê o artigo, identifica quem fez o estudo, escreve o roteiro,
   │          checa os fatos, revisa o português, confere a pronúncia     (≈ US$ 0,10)
   ▼
 [você] portão 1: roteiro ─── ajustes? o roteiro é refeito com seus comentários
   ▼
 [você] portão 2: estilo (preset de imagem + preset de legenda)
   │  Fase C: narração (ElevenLabs), imagens (Gemini), montagem (Remotion) (≈ US$ 1)
   ▼
 [você] portão 3: revisão final ─── ajustes? só as cenas comentadas são refeitas
   ▼
 aprovado: out/<slug>/06-render/<slug>.mp4 + out/<slug>/description.txt
   ▼
 upload manual (YouTube, Instagram, TikTok) → links e métricas na GUI
```

O que o roteiro sempre tem: gancho nos primeiros 3 segundos, a fonte dita cedo ("num teste interno da Anthropic..."), narração em primeira pessoa, uma conclusão que dá para repetir para um colega no café, e a frase "O link do artigo está na descrição." no fim. Regras completas: [docs/roteiro.md](docs/roteiro.md) e [docs/estilo.md](docs/estilo.md).

## Como começar

1. Siga o [docs/setup.md](docs/setup.md): Node, pnpm, ffmpeg, Claude Code, chaves do ElevenLabs e do Gemini (Codex opcional).
2. Rode `pnpm run doctor` até tudo ficar OK.
3. Escolha como conduzir:
   - **Pela GUI:** `pnpm gui` e cole o link em "Novo vídeo". A própria GUI roda o pipeline a cada decisão.
   - **Com o Claude Code:** abra o `claude` na pasta do repositório e diga "faz um vídeo deste artigo: <link>". A skill `novo-video` conduz o vídeo e acorda sozinha a cada decisão que você toma na GUI ([como funciona](docs/arquitetura.md#comunicação-entre-a-gui-e-o-agente)).
   - **Só no terminal:** os comandos abaixo.

## Comandos

```bash
pnpm gui                                   # GUI de revisão em http://localhost:4747
pnpm run doctor                            # verifica o setup

pnpm video novo <url> [slug]               # fase A e para no portão do roteiro
pnpm video aguardar <slug>                 # bloqueia até você decidir na GUI (usado pelo agente)
pnpm video avancar <slug>                  # aplica a decisão e roda a fase seguinte
pnpm video piloto <slug>                   # aguardar + avancar em laço, até o vídeo ser aprovado
pnpm video decidir <slug> roteiro aprovar  # decidir pelo terminal (também: ajustar --comentario "...")
pnpm video decidir <slug> presets --imagem low-poly --legenda impacto
pnpm video status <slug>  |  pnpm video lista
pnpm video travar <slug> s03 "texto exato"  # trecho que nenhuma reescrita pode mudar
pnpm video refazer <slug>                  # depois de editar o roteiro à mão: voz, imagens e render de novo (com cache)
```

Cada etapa também roda sozinha, para quem quer mexer: `pnpm ingest <url>`, `pnpm script <slug> [--revisar]`, `pnpm factcheck <slug> [--sem-correcao]`, `pnpm idioma <slug>`, `pnpm pronuncia <slug>`, `pnpm tts <slug>`, `pnpm visuals <slug> [s03-b0,s05-b2]`, `pnpm render <slug> [sem-efeitos]`, `pnpm report <slug>`.

## O que fica em `out/<slug>/`

| Caminho | Conteúdo |
|---|---|
| `06-render/<slug>.mp4` | o vídeo final |
| `description.txt` | título, resumo, link e autor do artigo, hashtags e aviso de IA, pronto para colar |
| `report.md` | ganchos, custo e tempo por etapa, o que foi fallback, checklist de upload |
| `02-script/script.json` | o roteiro (cenas e beats) |
| `03-factcheck/factcheck.md`, `idioma.md` | checagem de fatos e revisão de idioma |
| `05-visuals/contact-sheet.png` | todas as imagens numa folha |
| `metrics.json` | custo e tempo de cada etapa, somando as rodadas |
| `state.json`, `gates/` | em que portão o vídeo está e as decisões tomadas |

A pasta `out/` não vai para o git.

## Regras de conteúdo

- Parafrasear sempre. Nenhuma imagem ou figura do artigo é reutilizada: a ingestão descarta as imagens e guarda só a legenda delas.
- Canal neutro: sem nome de canal, marca de empresa ou nome pessoal no vídeo.
- Não publique sem assistir. No upload, marque o rótulo de conteúdo gerado ou alterado por IA da plataforma; o `description.txt` já traz o aviso.
- O upload é manual: o pipeline nunca publica nada.

## Documentação

- [docs/setup.md](docs/setup.md): instalação, contas, chaves, planos e alerta de orçamento
- [docs/roteiro.md](docs/roteiro.md): as regras do roteiro e o que acontece em cada revisão
- [docs/estilo.md](docs/estilo.md): o estilo dos vídeos (também vai no prompt do roteiro)
- [docs/arquitetura.md](docs/arquitetura.md): fases, estado em arquivos e a comunicação GUI ↔ agente
- [docs/custos.md](docs/custos.md): quanto custa um vídeo e onde
