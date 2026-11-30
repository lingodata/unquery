# @unquery/core

Núcleo da implementação de referência do **UnQuery**: o modelo de filtro, os analisadores das três sintaxes (JSON, SQL e query string), o avaliador em memória, os limites de segurança e a declaração de conformidade. Não conhece nenhuma fonte de dados; os tradutores (`@unquery/mongodb`, `@unquery/postgres`, `@unquery/notion`) recebem o modelo e produzem a consulta de cada uma.

Analogia: o núcleo é o tradutor simultâneo que entende as três línguas de entrada e as reduz a uma só ata (o modelo). Cada tradutor de fonte de dados lê a ata, nunca o texto original.

## Instalação

```sh
npm install @unquery/core
# ou: bun add @unquery/core
```

Somente ESM, requer Node 24 ou superior (também roda em Bun). O pacote traz o `@ecson/core` como dependência, para ler e escrever operandos tipados. As declarações de tipo usam `URLSearchParams`: em TypeScript, inclua `"dom"` em `lib` ou `@types/node` (a maioria dos projetos já tem um dos dois).

## Uso

```ts
import { parseJsonFilter, parseSqlFilter, parseQueryString, evaluate, toModelJson } from "@unquery/core";

const a = parseJsonFilter({ status: "paid", total: { "@gte": 100 } });
const b = parseSqlFilter("status = 'paid' AND total >= 100");
const { filter: c, controls } = parseQueryString("status=paid&total=>=100&@sort=-total", { controls: ["@sort"] });

evaluate(a, { status: "paid", total: 150 }); // true
toModelJson(b); // forma JSON do modelo (D06)
```

## API

- Modelo: `condition`, `and`, `or`, `nor`, `not`, os tipos `Filter`, `Condition`, `Logical` e `Not`, `CORE_OPERATORS`, `OPERATOR_SETS`, `assertSupported(filter, operadoresSuportados, nome)` (falha com `OPS_UNSUPPORTED_FAIL`) e `forEachCondition`.
- Caminhos: `parsePath` e `formatPath` (notação de ponto da seção 1.2 da spec).
- Análise: `parseJsonFilter(texto ou objeto, opções?)`, `parseSqlFilter(texto, opções?)` e `parseQueryString(texto ou URLSearchParams, opções?)`. A última devolve `{ filter, controls }`, onde `controls` lista os parâmetros que começam com `@` (`known` indica se são conhecidos; a opção `strict` transforma os desconhecidos em erro).
- Validação: `checkCondition(condition)` revalida uma condição montada à mão, inclusive se o operando está no modelo do ECSON (`JSON_OPERANDS_IN_MODEL`); o avaliador e os tradutores a chamam em toda condição.
- Avaliação: `evaluate(filter, documento)`, `createMatcher(filter)`, `candidates`, `evaluatorOperators`, `typeOf`, `valuesEqual`, `compareValues` e `MISSING`.
- Segurança: `checkLimits(filter, limits)`, `assertReadable(filter, canRead)` e `assertBuiltinDepth(filter)` (confere de forma iterativa o teto embutido de 256 níveis, D20; `createMatcher`, `evaluate`, `toModelJson` e os tradutores o chamam antes de percorrer o filtro, então um filtro montado à mão com 200 000 níveis falha com `SEC_LIMITS_FAIL` em vez de estourar a pilha); as mesmas opções valem nos analisadores (veja abaixo).
- Modelo em JSON: `toModelJson(filter, codec?)` e `fromModelJson(json, codec?)`. Condição: `{ path: ["a", "b"], op: "gt", operand: <árvore ECSON> }`; nós lógicos: `{ and: [...] }`, `{ or: [...] }`, `{ nor: [...] }` e `{ not: {...} }`. `fromModelJson` recria o filtro pelos construtores, então um modelo inválido falha como uma entrada analisada. `toModelJson` falha com `JSON_OPERANDS_IN_MODEL` se um operando estiver fora do modelo do ECSON, também com um `codec` do chamador (os tipos e classes registrados nele contam como parte do modelo).
- Declaração: `conformance`.

## Erros

Há duas famílias, de propósito:

- `UnQueryError` para entrada de cliente: sintaxe, operando, operador não suportado, limite excedido, campo proibido. Traz `code` (o código da regra da spec violada, por exemplo `JSON_FILTER`, `SQL_REJECT`, `SEC_LIMITS_FAIL`), `category` (`syntax`, `operand`, `unsupported`, `limit`, `access` ou `translation`) e, quando existe, `path`.
- `TypeError` para erro de programação: nó do modelo montado à mão e malformado (por exemplo `and` recebendo algo que não é array, ou um nó de tipo desconhecido) e JSON de modelo com forma errada em `fromModelJson`. O conteúdo inválido de um nó bem formado (caminho, operador, operando) continua sendo `UnQueryError`.

## Limites e campos ocultos (D20)

Opções aceitas pelos três analisadores (e por `checkLimits` e `assertReadable` diretamente):

- `limits.maxDepth`: profundidade do modelo final. A raiz conta 1 e cada `and`, `or`, `nor` ou `not` soma 1; a definição é a mesma nas três sintaxes (`a = 1` é 1, `a = 1 AND b = 2` é 2, `((a = 1))` é 1).
- `limits.maxConditions`: total de condições do filtro final (na query string, do filtro combinado de todas as chaves).
- `limits.maxListLength`: itens de uma lista de `in` ou `nin`.
- `limits.maxRegexLength`: tamanho do texto de uma expressão regular de `regex`.
- `canRead(path)`: devolve `true` para os campos que o cliente pode ler; qualquer outro resultado proíbe o campo (falha fechada) e o analisador falha com `SEC_HIDDEN_FIELDS`.

Um limite excedido falha com `SEC_LIMITS_FAIL`; o filtro nunca é truncado nem simplificado. Independentemente de `limits`, há um teto embutido de 256 níveis de aninhamento durante a análise, que protege a pilha contra entrada hostil. Um limite que não seja inteiro não negativo lança `TypeError`.

## Operandos tipados (ECSON)

Os operandos dos filtros em sintaxe JSON e dos valores JSON da query string são lidos como árvores ECSON: `{"$date": "2024-01-01T00:00:00.000Z"}` vira `Date`, `{"$bigint": "10"}` vira `bigint`, e assim por diante; `{"$$price": 1}` é o objeto `{ "$price": 1 }`. Na sintaxe SQL, os literais `TIMESTAMP '...'` e `DATE '...'` passam pelo mesmo ponto de decodificação. A opção `ecson` recebe um codec do `@ecson/core` para tipos de extensão. Sem `Temporal` nativo no ambiente (Node 24 e Bun), os tipos Temporal chegam como `OpaqueTemporal`, texto validado só pela sintaxe do tipo (D29, D30). Uma árvore que não é JSON, ou um número JSON que estoura para infinito (`1e999`), falha com `JSON_OPERANDS_ECSON`.

Um operando que o ECSON só serializaria com perda (função, instância de classe sem tag, primitivo embrulhado como `new String("x")`, objeto com chave símbolo, em qualquer profundidade) faz o filtro falhar com `JSON_OPERANDS_IN_MODEL` (categoria `operand`) ao ser avaliado (`evaluate`, `createMatcher`), traduzido (MongoDB, PostgreSQL, Notion) ou convertido (`toModelJson`). Ele nunca vira `null` nem é omitido: `{ a: fn }` não vira `{}`, e uma função não vira `null`, que em `eq` casaria campos ausentes. `condition()` não confere isso ao montar a condição (D35). Um valor que o ECSON não serializa de jeito nenhum (referência circular, símbolo bem conhecido como `Symbol.iterator`) falha com `JSON_OPERANDS_ECSON`.

## Conformidade

`conformance` declara o que este pacote cumpre (D23):

```ts
{ spec: "unquery", version: "0.1.0", level: "Core", sets: ["Array", "Regex"] }
```

Nível **Core** mais os conjuntos de operadores **Array** (`@all`, `@size`, `@elemMatch`) e **Regex** (`@regex`, interpretado como ECMAScript, `REGEX_DIALECT`; as flags `d` e `g` são ignoradas e `y` prende o casamento ao início da string, `REGEX_FLAGS`). O conjunto **Geospatial** não é suportado: os operandos de `@geoWithin`, `@geoIntersects` e `@near` são validados como GeoJSON (`GEO_GEOJSON`; geometria vazia falha com `GEO_GEOJSON_EMPTY`), mas o avaliador falha com `OPS_UNSUPPORTED_FAIL` ao avaliá-los, e `assertSupported` faz o mesmo para os tradutores.

Os vetores de conformidade ficam em `conformance/vectors/core/`, e a tabela de cobertura por regra em `conformance/COVERAGE.md`. Rode `npm run test:node` na raiz para executá-los junto dos testes unitários.
