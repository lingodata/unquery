# Changelog

## 2026-11-13

- Implementação de referência do UnQuery 0.1.0: `@unquery/core`, `@unquery/mongodb`, `@unquery/postgres` e `@unquery/notion`, com vetores de conformidade e relatório de cobertura. Resumo da sessão, decisões, problemas da spec, lacunas e próximos passos em [`docs/changelog/2026-11-13-implementacao-de-referencia.md`](docs/changelog/2026-11-13-implementacao-de-referencia.md).

## 2026-11-27

- Troca da dependência `@ecson/core` para o commit `c94d306` (valores fora do modelo agora seguem `JSON.stringify` no ECSON; a UnQuery continua falhando com `JSON_OPERANDS_ECSON` no codec padrão). Resumo em [`docs/changelog/2026-11-27-ecson-c94d306.md`](docs/changelog/2026-11-27-ecson-c94d306.md).
- Regra `JSON_OPERANDS_IN_MODEL` da spec (S26 resolvido): operando fora do modelo do ECSON faz o filtro falhar na avaliação, nos tradutores e em `toModelJson` (também com codec do chamador), com o código `JSON_OPERANDS_IN_MODEL`; nunca vira `null` nem é omitido. 62 vetores novos. Resumo em [`docs/changelog/2026-11-27-json-operands-in-model.md`](docs/changelog/2026-11-27-json-operands-in-model.md).
- 2026-11-27: lacunas S01 a S05, S07 e S25 decididas pelo autor: índice em caminhos (`items[0].price`), regras de arrays, `@elemMatch` no conjunto Array, igualdade e ordem (código Unicode, decimais por valor), escape `\` no `@like`
- 2026-11-27: lacunas S06, S08 a S13, S18, S22 e S24 decididas: tipos ordenáveis, listas vazias falham, valor da query string não cai para texto, quebra de linha e NOT encadeado no SQL, = NULL, `undefined` como ausente, `in` com null, conjunto Array só em arrays
- 2026-11-27: últimas lacunas da UnQuery: `@regex` repassado ao dialeto da fonte, GeoJSON conforme a RFC 7946 (bbox e membros extras ignorados), caracteres Unicode válidos na gramática, notas de MongoDB e Notion para providers, medidas de complexidade de regex
- 2026-11-27: interpretações da implementação levadas à spec: índice usa o elemento como está (PATH_ARRAYS), complementos em array vazio seguem NULL_NE (PATH_ARRAY_EMPTY), `undefined` como operando e elemento (NULL_UNDEFINED_OPERAND), ordem de `$zoneddatetime` e `$duration` e valores não ordenáveis (ORDER_TEMPORAL), formas do `@elemMatch` (ELEM_MATCH_FORMS), flags `d`, `g` e `y` ignoradas (REGEX_DIALECT)
- Regras novas da spec das três rodadas de 2026-11-27 (S01 a S18 e S20 a S25 resolvidos): índice em caminhos, `@elemMatch`, `LIKE_ESCAPE`, decimais por valor, `ORDER_TYPES`, `undefined` como ausente, `JSON_EMPTY_LISTS`, `NOT` encadeado e CR/LF no SQL, `@regex` no dialeto da fonte (MongoDB e PostgreSQL passam a declarar Regex) e GeoJSON com `bbox`. 433 vetores novos, cobertura sem regra faltando, conferido em MongoDB 8 e PostgreSQL 17 reais. Resumo em [`docs/changelog/2026-11-27-regras-s01-s25.md`](docs/changelog/2026-11-27-regras-s01-s25.md).

## 2026-11-30

- Revisão da spec (relatório de 2026-11-27, parte C): 7 erros corrigidos (Rationale de 4.3, complementos em arrays, `PATH_ARRAY_EMPTY`, colchetes e RFC 3986, nomes a partir de U+0020, flag `y` do regex, nomes com índice no SQL), regras que acumulavam obrigações divididas e dúvidas resolvidas por regra ou decisão registrada (`$number`, `$zoneddatetime`, `@size`, tipo sem suporte). 20 regras novas (62 para 82), nenhum código antigo renomeado.
- Decisões do autor sobre a revisão (83 regras): `undefined` dentro de operando faz o filtro falhar, exceto na lista de `in`/`nin` (`NULL_UNDEFINED_IN_OPERAND`); `eq undefined` não casa `[undefined]`
- 2026-11-30: specs revisadas e aprovadas pelo autor (`reviewed: 2026-11-30` em todas as seções)
- Libs na revisão de 2026-11-30: flag `y` prende o regex ao início da string no avaliador e falha no MongoDB e no PostgreSQL (`REGEX_FLAGS`, `REGEX_UNSUPPORTED_FAIL`); `undefined` dentro de operando falha (`NULL_UNDEFINED_IN_OPERAND`); `eq undefined` não casa `[undefined]`; elemento `undefined` do documento é `null` também no PostgreSQL (`NULL_UNDEFINED_ELEMENT`); CR/LF depois de `TIMESTAMP`/`DATE`; códigos `SQL_TYPED_LITERAL_INVALID`, `ELEM_MATCH_OPERAND`, `GEO_GEOJSON_EMPTY`. 72 vetores novos, cobertura sem regra testável sem vetor, integração conferida no MongoDB 8 e no PostgreSQL 17. Lacunas S35 a S38. Resumo em [`docs/changelog/2026-11-30-revisao.md`](docs/changelog/2026-11-30-revisao.md).
- 2026-11-30: lacunas S35 a S38 da implementação: `eq undefined` segue PATH_ARRAYS, `undefined` em `$set`/`$map` de operando falha, membro `undefined` ausente na igualdade de objetos, coordenadas vazias e linhas/anéis curtos
- S35 a S38 resolvidos pela spec: `eq undefined` segue a regra de arrays como `eq null` (avaliador; PostgreSQL passa a traduzir; MongoDB traduz caminho de um segmento como `$exists: false` e falha nos mais longos) e `undefined` dentro de `$set`/`$map` de operando falha. 21 vetores novos, integração conferida no MongoDB 8 e no PostgreSQL 17. Resumo em [`docs/changelog/2026-11-30-s35-s38.md`](docs/changelog/2026-11-30-s35-s38.md).
- 2026-11-30: código e specs sob Apache 2.0 (antes, código em MIT), copyright 2026 Gustavo Gondim
- 2026-11-30: nome da família como LingoData
- [Preparação da primeira publicação no npm](docs/changelog/2026-11-30-npm.md): versão 0.1.0, metadados, `@ecson/core` pelo npm, condição `@unquery/source`, vetor do zero negativo, `bun run link-local`, workflow `release.yml` (token ou trusted publishing)
