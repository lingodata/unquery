# Vetores de conformidade

Os vetores seguem o **formato comum** dos vetores de conformidade da família LingoData, definido em `conformance/README.md` do ECSON (versão de formato `1`; o ECSON define, o UnQuery adota; D22). Este documento só lista o que é específico do UnQuery. Seções abaixo citam as do formato comum: arquivos e casos (1 e 2), operações (3), linguagem de descrição de valores hospedeiros (4) e capacidades (5).

## Arquivos

Em `conformance/vectors/<alvo>/*.json`, com `<alvo>` igual a `core`, `mongodb`, `postgres` ou `notion` (coluna do relatório de cobertura). Cada arquivo:

```json
{
  "format": 1,
  "spec": "unquery",
  "specVersion": "0.1.0",
  "title": "texto livre",
  "cases": [ ]
}
```

Caso: `{ name, rule, op, input, expect | error: { rule, category? }, options?, requires?, note? }`. `error.rule` é comparado com o `code` do `UnQueryError` e `error.category`, quando presente, com a `category` (D09). A mensagem nunca é comparada.

## Categorias de erro do UnQuery

`syntax`, `operand`, `unsupported`, `limit`, `access`, `translation` (D09). Elas substituem as categorias do ECSON na seção 2 do formato comum.

## Operações (`op`)

Entradas que são a sintaxe sob teste (texto JSON, texto SQL, query string, operandos tipados como árvores ECSON) aparecem como escritas. Valores hospedeiros (documentos, operandos esperados) usam a linguagem de descrição de valores da seção 4 do formato comum. A sintaxe JSON (seção 2 da spec) é a forma de intercâmbio de filtros nos vetores: toda operação que recebe um filtro o recebe em sintaxe JSON (texto ou árvore), inclusive os vetores dos tradutores. A forma JSON do modelo (D06) aparece só como `expect` das operações de análise (`parseJson`, `parseSql`, `parseQueryString`), com `operand` escrito como descrição de valor.

- `parsePath` (disponível): `input` é o texto do caminho; `expect` é um array de strings (descrição de valor).
- `parseJson` (disponível): `input` é o filtro JSON (texto ou árvore); `expect` é o modelo (D06) com `operand` em descrição de valor (um objeto vira `{ "type": "object", "value": { ... } }`).
- `parseSql` (disponível): `input` é o texto SQL; `expect` é o modelo.
- `parseQueryString` (disponível): `input` é a query string; `expect` é `{ filter, controls }` com o filtro no formato do modelo.

As três operações de análise (e `evaluate`, que analisa o filtro antes de avaliar) aceitam em `options`: `limits` (`{ maxDepth, maxConditions, maxListLength, maxRegexLength }`, D20; excesso dá `SEC_LIMITS_FAIL`) e `hiddenFields` (lista de caminhos com ponto; o executor a transforma em `canRead`, que proíbe cada campo listado e tudo abaixo dele, e um campo proibido dá `SEC_HIDDEN_FIELDS`). `parseQueryString` aceita ainda `controls`, `ignore` e `strict` (D19).
- `evaluate` (disponível): `input` é `{ "filter": <filtro em sintaxe JSON>, "doc": <descrição de valor> }`, um documento por caso; `expect` é `true` ou `false`, ou `error` quando o filtro não pode ser avaliado (por exemplo, operador geoespacial).
- `translateMongo`, `translatePostgres`, `translateNotion`: `input` é o filtro em sintaxe JSON mais as opções do tradutor em `options`; `expect` é a saída do tradutor em JSON puro. Em `translateNotion`, `options` é `{ properties }` e `expect: null` representa o resultado `undefined` do tradutor (o filtro casa com todas as páginas); o `null` não é um filtro do Notion.

- `evaluateModel`, `toModelJson`, `translateMongoModel`, `translatePostgresModel`, `translateNotionModel` (disponíveis; `JSON_OPERANDS_IN_MODEL`, D35): o filtro vem como o modelo (D06), com cada `operand` escrito em descrição de valor, porque um operando fora do modelo do ECSON (descrições `host` e `toJSON`, abaixo) não cabe na sintaxe JSON. O executor monta o filtro com `condition()`, que não confere o modelo; é a operação sob teste que deve falhar. `evaluateModel` recebe `{ filter, doc }` como `evaluate`; `toModelJson` tem como `expect` a forma JSON do modelo (JSON puro, operandos como árvores ECSON); as três de tradução recebem as mesmas `options` e têm o mesmo `expect` das operações `translate*`.

Operações ainda não registradas em `conformance/runner/operations.ts` fazem o caso ser pulado, com o motivo no nome do teste.

## Descrições de valor suportadas

As da seção 4 do formato comum, menos `symbol`, `ref` e `class` (nenhum vetor do UnQuery precisa delas; uma descrição desconhecida é erro do executor, não caso pulado). `{ "type": "host", "name": ... }` (seção 4.1, todos os nomes: `function`, `function-with-tojson`, `class-constructor`, `class-instance`, `error`, `weakmap`, `weakset`, `dataview`, `boxed-string`, `boxed-number`, `boxed-boolean`, `symbol-key-object`, `promise`) e `{ "type": "toJSON", "value": <d> }` constroem os mesmos valores que o executor TypeScript do ECSON; aparecem só em `input` das operações `*Model`.

## Capacidades (`requires`) e `typeSets`

`temporal-native`, `float16array` e `buffer`, como na seção 5 do formato comum; o executor as detecta no ambiente. Não há capacidade `ecson`: casos com operandos tipados sempre rodam (sem `Temporal` nativo, o ECSON entrega `OpaqueTemporal`, D30). `typeSets` não é usado pelo UnQuery; um arquivo que o declare é pulado por inteiro.

## Executar

- `bun run conformance` roda os vetores com `node --test`; `bun run test:node` e `bun run test:bun` também os incluem.
- `bun run coverage` lê os blocos `yaml rule` de `spec/sections/*.md`, conta casos por regra e por alvo, imprime a tabela e grava `conformance/COVERAGE.md`.
- Regras sem vetor entram em `conformance/runner/not-testable.json`, com justificativa: `notTestable` para o que não pode ser testado por vetor e `unsupported` para regras de conjuntos opcionais não suportados ou de `MAY` não suportado.
- O executor (`conformance/runner/`): `vectors.ts` carrega e valida o formato; `describe.ts` converte descrições em valores (`fromDescription`) e compara valores (`hostEquals`, seção 3 do formato comum, estendida para `OpaqueTemporal` e `UnknownTag`); `operations.ts` registra as operações.
