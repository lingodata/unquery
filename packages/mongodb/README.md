# @unquery/mongodb

Tradutor do **UnQuery** para MongoDB: recebe o modelo de filtro (`Filter`, de `@unquery/core`) e devolve um documento de filtro do MongoDB em Extended JSON v2 canônico.

Analogia: o `@unquery/core` entrega a ata da reunião; este pacote a reescreve na língua do MongoDB, sem nunca consultar o banco. A saída é só um papel escrito (JSON puro); quem o lê e o entrega ao banco é o driver.

## Instalação

O pacote ainda não foi publicado. Dentro do monorepo ele é um pacote do workspace:

```json
{ "dependencies": { "@unquery/core": "0.0.0", "@unquery/mongodb": "0.0.0" } }
```

Requer Node 24 ou superior (também roda em Bun). O driver `mongodb` não é dependência deste pacote.

## Uso

```ts
import { parseJsonFilter } from "@unquery/core";
import { toMongoFilter } from "@unquery/mongodb";
import { BSON, MongoClient } from "mongodb";

const filter = parseJsonFilter({ status: "paid", total: { "@gte": 100 }, name: { "@like": "ana%" } });
const mongoFilter = toMongoFilter(filter); // JSON puro, em EJSON v2 canônico

const client = new MongoClient(url);
const docs = await client.db("app").collection("orders").find(BSON.EJSON.deserialize(mongoFilter)).toArray();
```

A saída é Extended JSON v2 canônico, não o filtro "nativo" do driver: números viram `{ "$numberInt": "5" }`, datas viram `{ "$date": { "$numberLong": "..." } }`, e assim por diante. Sempre passe o resultado por `EJSON.deserialize` (exportada como `BSON.EJSON` pelo driver `mongodb`, ou como `EJSON` pelo pacote `bson`) antes de usá-lo em `find`, `countDocuments` ou `aggregate`. Sem isso, o MongoDB leria `{ "$numberInt": "5" }` como um documento comum.

## API

- `toMongoFilter(filter): MongoFilter`: traduz o filtro. `MongoFilter` é `Record<string, unknown>` (JSON puro). Falha com `UnQueryError`: `OPS_UNSUPPORTED_FAIL` (categoria `unsupported`) para operador não suportado, e `PATH_ARRAYS`, `PATH_DOT_NOTATION`, `OPS_CORE` ou `NO_COERCION` (categoria `translation`) para caminho ou operando que o MongoDB não representa com exatidão.
- `supportedOperators`: o conjunto de operadores aceito: o núcleo (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`, `like`) mais `all` e `size`. `regex` e os operadores geoespaciais não são suportados.
- `conformance`: declaração `{ spec: "unquery", version: "0.1.0", translator: "mongodb", level: "Core", sets: ["Array", "Regex"], operators }` (D23): cumpre o nível Core e os conjuntos Array e Regex.
- `encodeOperand(valor)`: o codificador de operandos para EJSON v2 usado internamente, exportado para quem monta filtros à mão.

## Mapeamento

- Caminho: segmentos unidos por `.`. Segmento só de dígitos falha (`PATH_NUMERIC_SEGMENT`: no MongoDB seria índice de array); índice `[n]` falha (`PATH_INDEX`: o segmento numérico do MongoDB também nomeia membro de objeto); segmento com `.` ou começando com `$` falha (`PATH_DOT_NOTATION`).
- `elemMatch`: forma de documento vira `{ p: { $elemMatch: <filtro> } }`, e falha (`ELEM_MATCH`) quando o filtro casaria um documento sem campos (o MongoDB pula elementos que não são documentos); forma de valor vira `{ p: { $elemMatch: { $gte: ..., $lt: ... } } }` com `eq`, faixas, `in` sem `null` e `like`, cada operador uma vez; o resto falha (D37).
- `regex` (`REGEX_DIALECT`, `REGEX_PROVIDER_PASSTHROUGH`): `{ p: { $regex: { $regularExpression: { pattern, options } } } }`, com o padrão sem tradução (dialeto PCRE2 do MongoDB) e as flags `i`, `m`, `s` como opções; `d` e `g` são ignoradas (`REGEX_FLAGS`); `y` (prende o casamento ao início da string, sem opção no MongoDB), `u`, `v` e NUL no padrão falham com `REGEX_UNSUPPORTED_FAIL`.
- `undefined` (`NULL_UNDEFINED`): o tradutor supõe que o driver não guarda `undefined` (opção `ignoreUndefined`; o tipo BSON `undefined` é obsoleto). Um campo guardado como BSON `undefined` ou `null` no lugar de `undefined` seria presente para `$exists`. Elemento `undefined` de array o driver escreve como `null`, que é o que `NULL_UNDEFINED_ELEMENT` pede (conferido no MongoDB 8).
- Operando `undefined` (`NULL_UNDEFINED_OPERAND`): em caminho de um segmento, `eq undefined` é `{ p: { $exists: false } }`, `ne` é o `$nor` dele, e `in`/`nin` com `undefined` na lista juntam `$exists: false` ao `$in` do resto. Em caminho com mais de um segmento falha (`NULL_UNDEFINED_OPERAND`, categoria `translation`): o modelo casa quando o campo falta em pelo menos um elemento, e o `$exists: false` do MongoDB pede que falte em todos.
- `eq`: `{ p: { $eq: v } }`; `eq null`: `{ p: null }` (casa `null` e campo ausente); `ne`: `$ne`; `in`, `nin`: `$in`, `$nin`; `gt`, `gte`, `lt`, `lte`: os operadores homônimos; `exists`: `$exists`.
- `like`: expressão regular `\A...\z` com a opção `s`; `%` vira `.*`, `_` vira `.`, `\%`, `\_` e `\\` viram o literal (`LIKE_ESCAPE`), e o restante é escapado. Pressupõe que o PCRE2 do MongoDB roda em modo UTF, de modo que `_` e `.` casam um ponto de código e não um byte. Se a instalação do MongoDB não estiver em modo UTF, `like` com caracteres fora do ASCII pode se comportar diferente da avaliação em memória.
- `all`: `{ p: { $all: [{ $elemMatch: { $eq: v } }, ...] } }` (só casa arrays); `size`: `$size`.
- Lógicos: `and`, `or`, `nor` viram `$and`, `$or`, `$nor` explícitos; `not` vira `{ $nor: [x] }`; `and([])` e `nor([])` viram `{}`; `or([])` vira `{ $nor: [{}] }` (o MongoDB rejeita `$or: []`).

- `all` e `size` em caminho de mais de um segmento falham (`PATH_ARRAYS`): `$all` casaria valores de candidatos diferentes ao atravessar arrays, e `$size` em caminho com pontos não foi verificado (D25).

## Operandos

- Direto: string, booleano e `null`. Número inteiro de 32 bits: `$numberInt`; qualquer outro número: `$numberDouble` (inclusive `Infinity`, `-Infinity`, `NaN` e `-0.0`). Arrays e objetos, recursivamente.
- `Date`: `{ "$date": { "$numberLong": "<ms desde a época>" } }`. `Date` inválida falha (`NO_COERCION`).
- `bigint`: `{ "$numberLong": "<decimal>" }` se couber em inteiro de 64 bits com sinal; fora disso falha (`NO_COERCION`).
- Etiquetas ECSON desconhecidas (como `UnknownTag`, enquanto `@ecson/bson` não existe): `$oid` com 24 caracteres hexadecimais vira `{ "$oid": "<minúsculas>" }` e `$numberDecimal` com valor string vira `{ "$numberDecimal": valor }`. Qualquer outra etiqueta, ou valor malformado, falha (`NO_COERCION`).
- Sem mapeamento de armazenamento, e portanto falham com `NO_COERCION`: tipos Temporal (nativos ou `OpaqueTemporal`), `Set`, `Map`, bytes, `RegExp` e símbolos (e `undefined` fora dos casos acima).
- Objeto com mais de uma chave, em qualquer nível, falha (`OPS_CORE`, S15). Chave de objeto começando com `$` ou contendo `.` falha (`OPS_CORE`).

## Limites conhecidos

- **S14 (tipos numéricos).** O MongoDB compara int32, int64, double e Decimal128 como uma só família, então `5` casa `5.0` e `NumberLong(5)`. O tradutor emite comparações nativas e supõe que cada campo guarda um só tipo numérico ECSON; um campo que mistura número e `$bigint` ou `$numberDecimal` pode casar entre tipos.
- **S15 (ordem das chaves).** O MongoDB compara documentos pela ordem das chaves, e o modelo pela igualdade de conjuntos de chaves. Por isso um operando de objeto com mais de uma chave falha em vez de dar um resultado diferente do da avaliação em memória.

## Conformidade e testes

Os vetores de `conformance/vectors/mongodb/translate.json` (operação `translateMongo`) rodam com `npm run test:node` e `npm run test:bun`. O teste `test/integration.test.ts` compara a saída com um MongoDB real e com o avaliador em memória; ele é pulado (`MongoDB not available (set UNQUERY_MONGODB_URL)`) a menos que `UNQUERY_MONGODB_URL` esteja definida e o driver `mongodb` possa ser importado.
