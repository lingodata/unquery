# Implementação de referência do UnQuery (2026-11-12 a 2026-11-13)

Resumo da sessão que construiu a implementação de referência do UnQuery 0.1.0 num repositório novo, na branch `feat/reference-implementation`. Detalhes de cada decisão estão em `docs/decisions.md` (Dnn) e de cada lacuna da spec em `docs/spec-issues.md` (Snn).

## Objetivo

Entregar `@unquery/core` (modelo, três sintaxes, avaliador em memória, limites de segurança), três tradutores (`@unquery/mongodb`, `@unquery/postgres`, `@unquery/notion`) e vetores de conformidade em JSON, cada vetor ligado a um código de regra da spec. A spec em `spec/` não foi alterada.

## Principais eventos

1. **Plano.** O design (`docs/superpowers/specs/2026-11-12-implementation-design.md`) e o plano (`docs/superpowers/plans/2026-11-12-unquery-reference-implementation.md`) foram escritos antes do código. O plano tinha duas fases: a primeira sem depender do ECSON, a segunda com a integração.
2. **Aviso do ECSON.** Durante a sessão o coordenador avisou que o `@ecson/core` estava estável (commit `b10ef6b`) e que existia um formato comum de vetores. O plano foi emendado: operandos passam a ser valores ECSON (D21), os vetores adotam o formato comum (D22) e a tarefa 12 (vetores) foi absorvida pelas tarefas 8, 9 e 10, para não escrever os vetores duas vezes.
3. **Ordem de execução das tarefas:** 1, 2, 3, 11, 4, 5, 6, 7, 8, 9, 10, 13.
   - 1: estrutura do monorepo.
   - 2: caminhos, erros e executor de conformidade.
   - 3: modelo, semântica de valores e avaliador.
   - 11: operandos ECSON e formato comum de vetores (antecipada pelo aviso).
   - 4, 5, 6: analisadores JSON, SQL e query string.
   - 7: opções de segurança e declaração de conformidade do núcleo.
   - 8: tradutor MongoDB (8a sem tipos, 8b com operandos tipados, vetores e README).
   - 9: tradutor PostgreSQL (9a colunas, 9b caminhos JSONB, 9c vetores e README).
   - 10: tradutor Notion (10a tradutor, 10b vetores e README).
   - 13: documentação, cobertura final e este changelog.
4. **Bug do Bun 1.2.19 com vários arquivos.** O `node:test` do Bun 1.2.19 descarta resultados quando vários arquivos rodam numa só execução (uma falha no primeiro arquivo não era reportada, medido com dois arquivos mínimos). `test:bun` passou a executar `scripts/test-bun.ts`, um arquivo por processo (D29).
5. **Adoção do PGlite.** Sem Docker nem servidor PostgreSQL na máquina, as formas de SQL da tarefa 9a nunca tinham sido executadas. O coordenador aprovou `@electric-sql/pglite` (PostgreSQL 18 em WebAssembly) como dependência de desenvolvimento (D02). O primeiro teste achou uma forma inválida (D26) e o teste diferencial contra o avaliador (123 vetores `evaluate` mais cerca de 28 mil verificações cruzadas) passou a rodar em toda execução de `test:node` e `test:bun`.
6. **Interrupções da sessão.** O turno do controlador foi interrompido uma vez por queda de sessão, e revisores subagentes travaram por carga alta da máquina e tempo esgotado da API. O coordenador orientou continuar do último commit, redespachar o mesmo passo e só encerrar com o resumo final. A revisão da tarefa 7 foi feita pelo controlador sobre o diff. As tarefas 8, 9 e 10 foram divididas em passos menores a pedido do coordenador.
7. **Reescrita de histórico.** Os trailers de commit de `f026da6` em diante foram corrigidos com `filter-branch` para o modelo certo; por isso os SHAs do registro da sessão em `.superpowers/sdd/` anteriores a essa data não batem com o histórico final.
8. **Fechamento (tarefa 13).** Vetores que faltavam (colunas `bigint`, `instant`, `plaindate`, `plaindatetime` e `plaintime` no PostgreSQL; `NaN` e `Infinity` no MongoDB, via `{"$number":"NaN"}`), README da raiz, cobertura regenerada sem regra `missing` e este documento.

9. **Revisão final do branch e correções.** A revisão final (modelo mais capaz) achou um defeito crítico e quatro importantes, todos corrigidos e conferidos numa revisão delimitada:
   - `@all` e `@size` do MongoDB em caminho com mais de um segmento passaram a falhar (`PATH_ARRAYS`): o MongoDB aplica `$all` como um `$and` sobre os valores, o que casava documentos a mais;
   - os tradutores passaram a validar cada condição com `checkCondition` do núcleo (um nó montado à mão com `gte null` virava `$gte: null` no MongoDB, que casa ausentes);
   - PostgreSQL: faixas em colunas numéricas não casam `NaN`, e caminhos JSONB tratam os números especiais guardados como `{"$number": ...}` (`-0`, `Infinity`, `-Infinity`, `NaN`) como o avaliador;
   - os tradutores declaram nível e conjuntos (`CONFORMANCE_DECLARE`): MongoDB e PostgreSQL "Core + Array"; Notion sem nível Core (faltam `like` e `size`);
   - estouro numérico na sintaxe SQL passou a falhar com `JSON_OPERANDS_ECSON`, e filtros muito profundos montados à mão falham com `SEC_LIMITS_FAIL` em vez de estourar a pilha.
10. **Rebase sobre a spec atual.** O branch foi rebaseado sobre o `main` `94bd894` (nova seção 6.3 com a regra `SPEC_SEMVER`, marcada como não testável no relatório de cobertura).

## Resumo das decisões (docs/decisions.md)

- Ferramentas e pacotes: D01 testes com `node:test`; D02 dependências (ECSON, PGlite); D03 resolução entre pacotes pela condição `source`; D04 sintaxe TypeScript apagável.
- Modelo: D05 tipos do modelo; D06 forma JSON do modelo; D07 normalização; D08 validação de operandos; D09 erros e categorias.
- Avaliador (oráculo): D10 resolução de caminho; D11 casamento de uma condição; D12 igualdade e ordem; D13 `like`; D14 `regex`; D15 conjuntos suportados; D28 igualdade de `Temporal.Duration`.
- Sintaxes: D16 JSON; D17 SQL; D18 geoespacial no parser; D19 query string; D31 detalhes do parser JSON; D32 detalhes do parser SQL.
- Segurança e API: D20 limites e campos ocultos; D33 forma malformada e API pública (`TypeError`).
- ECSON: D21 ponto de decodificação; D29 consumo do `@ecson/core` e Bun 1.2.19; D30 Temporal opaco e `UnknownTag`.
- Conformidade: D22 formato comum de vetores; D23 declaração de conformidade.
- Tradutores: D24 regras comuns; D25 MongoDB; D26 PostgreSQL; D27 Notion.

## Resumo dos problemas da spec (docs/spec-issues.md)

- S01: arrays em caminhos (o array inteiro também é comparado, um nível de desembrulho).
- S02: várias condições sobre o mesmo array valem para elementos diferentes.
- S03: igualdade de objetos (ordem das chaves não importa).
- S04: números e tipos numéricos (`1` e `1.0` iguais; `$bigint` é outro tipo).
- S05: ordem de strings por ponto de código Unicode.
- S06: faixas com operandos não ordenáveis são erro.
- S07: `%` e `_` em `like` são sempre curingas.
- S08: objeto misto em valor de query string falha, sem cair para texto.
- S09: coleções vazias (arrays lógicos vazios e `@all: []` são erro; `{}` casa tudo).
- S10: espaço em branco no SQL é só espaço e tabulação; palavras-chave exigem fronteira.
- S11: comparações com `NULL` no SQL.
- S12: literal tipado inválido na query string falha.
- S13: `$undefined` como valor de campo é presente e tem tipo próprio.
- S14: MongoDB compara tipos numéricos como uma família; o tradutor supõe um tipo por campo.
- S15: MongoDB compara documentos pela ordem das chaves; objeto com mais de uma chave falha.
- S16: semântica do Notion não documentada; complementos explícitos e `like` não suportado.
- S17: `@regex` não é suportado por nenhum tradutor.
- S18: `@all` e `@size` só casam em campos que são arrays.
- S19: parâmetro `@` desconhecido (marca `known`, modo estrito falha).
- S20: complexidade de regex limitada pelo tamanho do `source`.
- S21: substitutos UTF-16 isolados e ponto final em caminhos são rejeitados.
- S22: `in` com `null` na lista segue `eq null`.
- S23: GeoJSON vazio, `bbox` e membros estrangeiros são rejeitados.
- S24: `NOT NOT` no SQL é rejeitado ao pé da letra.
- S25: igualdade de decimais (`$numberDecimal`) difere entre PostgreSQL e avaliador.

## Aprendizados

- Código SQL que nunca foi executado esconde erros: rodar o tradutor PostgreSQL num PostgreSQL de verdade em WebAssembly achou uma forma inválida no primeiro teste e deu um oráculo para a comparação com o avaliador.
- Um avaliador em memória como oráculo de semântica (D10 a D14) permite testes diferenciais: o mesmo vetor `evaluate` serve ao avaliador e à execução do SQL gerado.
- Dois valores do mesmo texto JSON podem ter tipos diferentes: a sintaxe JSON consegue expressar operandos tipados como árvores ECSON (`{"$bigint":"42"}`, `{"$plaindate":"2024-01-15"}`, `{"$number":"NaN"}`); a crença de que não conseguia atrasou esses vetores até a tarefa 13.
- Analogia do Notion: o filtro dele só tem campos prontos, sem constante verdadeira ou falsa; por isso `FALSE` vira uma contradição na primeira propriedade e os complementos são escritos de forma explícita, sem negar condições já traduzidas.
- O formato comum de vetores do ECSON serviu de base e foi adotado sem mudanças; o que é específico do UnQuery (operações, categorias de erro) ficou em `conformance/README.md`.
- Falhar é melhor que aproximar: todo tradutor falha com `OPS_UNSUPPORTED_FAIL` ou `NO_COERCION` quando a fonte não representa o operando com exatidão.

## Lacunas e contornos

- Nenhuma execução contra um servidor MongoDB, um servidor PostgreSQL ou a API real do Notion: não havia mongod nem Docker. Os testes de integração de MongoDB (`UNQUERY_MONGODB_URL`) e PostgreSQL (`UNQUERY_POSTGRES_URL`) são pulados sem a variável de ambiente (são os 3 testes pulados de `test:node`). O PostgreSQL foi coberto por PGlite; MongoDB e Notion só por vetores e testes de modelo.
- Semântica do Notion não confirmada (S16): comportamento de `does_not_*` em propriedade vazia, diferenciação de maiúsculas e minúsculas em `equals` e `contains`, e propriedade `date` tratada como só de data. O contorno são complementos explícitos com `is_empty` e a recusa de `like`.
- Decimais (S25): o PostgreSQL compara `numeric` por valor (`1.0 = 1.00`) e o avaliador compara o texto bruto da etiqueta.
- MongoDB nunca executado num servidor real: a revisão final recomenda rodar o teste de integração antes de publicar, em especial nulos e ausentes através de arrays. Divergência conhecida, sem tratamento; faixas com operando decimal são rejeitadas.
- Tipos sem mapeamento acordado para o MongoDB (Temporal, `Set`, `Map`, bytes, `undefined`, `RegExp`) falham com `NO_COERCION`; `$oid` e `$numberDecimal` passam como EJSON porque `@ecson/bson` não estava disponível.
- `@ecson/core` passou do commit `b10ef6b` para `32d7af2` (cópia congelada `ecson-core-32d7af2`, D29): Temporal só em forma canônica (D30), `decode` rejeita nós fora do JSON, `maxDepth` inteiro finito, `UnknownTag` com valor JSON. Quebrou apenas testes e um vetor com texto não canônico (`…00.500Z`, `[u-ca=iso8601]`); o código da UnQuery que descartava `[u-ca=iso8601]` foi removido. `@ecson/core` ainda é uma cópia congelada por `file:` (D29); a troca por uma versão do npm depende da publicação.
- Bun 1.2.19 em vez do 1.3.3 pedido na spec do projeto; `test:bun` roda um arquivo por processo.
- Conjunto geoespacial não suportado (os operandos são só validados como GeoJSON, `GEO_GEOJSON`).

## Próximos passos

- Rodar os testes de integração contra um MongoDB e um PostgreSQL reais (definir `UNQUERY_MONGODB_URL` e `UNQUERY_POSTGRES_URL`) e testar o tradutor do Notion contra a API real, para confirmar S16.
- Trocar o `@ecson/core` por `file:` por uma versão publicada quando existir, e usar `@ecson/bson` para mapear `$oid` e `$numberDecimal` com tipos.
- Reavaliar `test:bun` num Bun mais novo, para voltar a uma única chamada.
- Decidir sobre decimais (S25) e sobre faixas com operando decimal em conjunto com a spec.
- Decidir se o conjunto geoespacial entra em algum tradutor.
- Levar à spec as lacunas S01 a S25 que merecem texto normativo.
- Publicar os pacotes quando o ECSON for publicado.
