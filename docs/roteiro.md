# Regras de roteiro

O roteiro é escrito pelo Claude a partir do artigo, com as regras abaixo. Elas estão no prompt de `src/steps/02-script.ts` (função `scriptSystemPrompt`) e o guia de estilo inteiro (`docs/estilo.md`) vai junto. Para mudar o comportamento, mude os dois arquivos: o documento explica, o código manda.

## O que o roteiro precisa ter

| Item | Regra | Quem confere |
|---|---|---|
| Gancho | 5 ganchos de arquétipos diferentes (contraste, número, pergunta, contraintuitivo, consequência...), 1 escolhido. Falado em menos de 2 s, com texto na tela de 3 a 7 palavras e imagem em movimento desde o primeiro quadro. | Revisor, no portão do roteiro (vê o escolhido e as alternativas) |
| Autoridade da fonte | Nos primeiros ~6 s: quem fez e de onde vêm os números, com o **nome da instituição** primeiro quando ele existe ("num teste interno da Anthropic..."). Nunca "um estudo", nunca cargo inventado. | Checagem de fatos (LLM) e regra fixa: a instituição ou o sobrenome do autor nas primeiras ~18 palavras |
| Voz | Primeira pessoa, com autoridade: o narrador leu, entendeu e concorda. Proibido "para o autor", "o artigo diz", "segundo o autor". | Regra fixa (expressão regular) na checagem |
| Estrutura | Gancho → tensão → 1 ou 2 ideias com mini-payoff e um reengate curto → payoff → conclusão. | Revisor |
| Conclusão de bebedouro | `pontoFocal`: a única ideia que fica. A última cena (`conclusao`) entrega essa ideia em até 30 palavras, como um dev sênior falando com o colega no café: sem detalhe técnico, sem número novo, sem passo a passo. | Regra fixa (exige `pontoFocal` e a cena `conclusao`) |
| Fecho | O pipeline fala sozinho "O link do artigo está na descrição." Não escreva cena nem frase de fonte. | Pipeline |
| Tamanho | 45 a 60 s: entre ~133 e ~148 palavras. Beats de 5 a 12 palavras (2 a 4 s falados). | Revisor (a página mostra a contagem) |
| Imagens | Cada cena começa com imagem nova (ou diagrama). Depois alterne imagem nova com movimento de câmera sobre a anterior; no máximo 2 beats seguidos sem imagem nova. Entre 8 e 13 imagens novas, no máximo 1 diagrama. O `imagePrompt` descreve só o conteúdo (assunto, ação, cenário, metáfora, enquadramento), nunca o estilo artístico: ele vem do preset. | Revisor |
| Palavra-chave na tela | 1 a 3 palavras em cerca de metade dos beats; nunca a legenda inteira. | Revisor |
| Números | Em dígitos (23%, 6 mil tokens). Nada de "uns 45 dias": número direto, ou "quase"/"cerca de" quando a aproximação importa. | Revisão de idioma |
| Fidelidade | Parafrasear sempre, nunca traduzir trechos. Nenhum fato, número ou exemplo que o artigo não tenha. Metáfora é do roteirista e tem que soar como metáfora. | Checagem de fatos (2 rodadas) |
| Linguagem | pt-BR de dev brasileiro, coloquial, "você". Jargão que o time usa em inglês fica em inglês (PR, merge, deploy, review, prompt). Expressão idiomática vira o que um dev diria, nunca decalque ("carimbar PR" não existe; "dar LGTM sem ler" existe). | Revisão de idioma (Claude + Codex + Gemini, com o glossário) |
| Neutralidade | Sem nome de canal, empresa empregadora do público ou pessoas além do autor do artigo. Hashtags só de tema. | Revisor |

## O que acontece depois de escrito

1. **Checagem de fatos** (`03-factcheck`): um segundo modelo confere cada afirmação contra o artigo. É o Codex quando ele está instalado e logado; senão o Gemini; senão uma chamada separada do Claude. As cenas com problema são reescritas uma vez pelo Claude e checadas de novo. O resultado fica em `out/<slug>/03-factcheck/factcheck.md` e aparece por cena na revisão.
2. **Revisão de idioma** (`03b-idioma`): o Claude reescreve com o glossário; o Codex e o Gemini, se houver, apontam de forma independente o que ainda soa traduzido; o Claude consolida. Fatos, números, ordem das cenas e visuais não mudam. Relatório em `03-factcheck/idioma.md`.
3. **Checagem final só de leitura** sobre o texto revisado.
4. **Pronúncia** (`03c-pronuncia`): cada termo em inglês ou sigla vira um chip com a forma falada; os que não são de confiança alta ganham uma amostra de áudio de centavos.

## Como o revisor muda o roteiro

- **Aprovar:** segue para o estilo.
- **Editar o texto de um trecho e aprovar:** o texto entra exatamente como escrito e fica **travado** (nenhuma reescrita posterior pode mudá-lo).
- **Comentar uma cena (ou o roteiro todo) e aprovar:** o Claude reescreve a partir do roteiro atual seguindo os comentários, refaz checagem e idioma, e segue para o estilo.
- **Pedir ajustes:** o Claude reescreve com os comentários, refaz as checagens e uma nova revisão do roteiro aparece para você.
- **Alterar a pronúncia de um termo:** a forma nova vai para o glossário e vale para todos os próximos vídeos.

Os comentários se acumulam em `out/<slug>/review-notes.md`, que o roteirista lê em toda reescrita.
