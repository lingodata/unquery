# @unquery/postgres

Tradutor do UnQuery para PostgreSQL: recebe o modelo de filtro do `@unquery/core` e devolve um fragmento SQL parametrizado `{ text, params }` para usar depois de `WHERE`. Analogia: o `@unquery/core` entrega a ata da reunião; este pacote a reescreve como uma pergunta ao banco com lacunas numeradas (`$1`, `$2`, ...) e uma lista separada com o que preenche cada lacuna. Nenhum dado do cliente entra no texto da pergunta, e o pacote nunca abre conexão com o banco; quem executa é o driver.

## Instalação

O pacote ainda não foi publicado. Dentro do monorepo ele é um pacote do workspace:

```json
{ "dependencies": { "@unquery/core": "0.0.0", "@unquery/postgres": "0.0.0" } }
```

Requer Node 24 ou superior (também roda em Bun). Nenhum driver é dependência deste pacote: use `pg`, `postgres.js`, PGlite ou o que preferir, desde que aceite `$n`.

## Uso

```ts
import { parseJsonFilter } from "@unquery/core";
import { toPostgresWhere } from "@unquery/postgres";
import { Client } from "pg";

const filter = parseJsonFilter({ status: "paid", total: { "@gte": 100 } });
const { text, params } = toPostgresWhere(filter, {
  documentColumn: null,
  fields: {
    status: { column: "status", type: "string" },
    total: { column: "total", type: "number" },
  },
});
// text:   (COALESCE("status" COLLATE "C" = $1::text, false) AND COALESCE(("total" <> 'NaN'::numeric AND "total" >= $2::numeric), false))
// params: ["paid", 100]

const client = new Client();
await client.connect();
const { rows } = await client.query(`SELECT * FROM orders WHERE ${text}`, params);
```

O `text` é só a expressão booleana, sem a palavra `WHERE`, para você combiná-la com outras condições. Para juntar com parâmetros seus, use `firstParam` (veja abaixo).

## Convenção de armazenamento

- **Documento**: por padrão, o documento inteiro é a árvore ECSON guardada numa coluna `jsonb` (padrão `"doc"`). Um caminho como `address.city` vira uma navegação nessa árvore, com as regras de arrays do UnQuery (cada nível pode ser um objeto ou um array de objetos).
- **Valores tipados** (data, `bigint`, decimal, Temporal) não têm forma única dentro do `jsonb`; um operando assim num caminho JSONB falha com `NO_COERCION`. Para consultá-los, mapeie o campo para uma coluna tipada do PostgreSQL (opção `fields`).
- **Valores JSON simples** (string, número, booleano, `null`, arrays e objetos) funcionam direto no `jsonb`. O operando é enviado como a árvore ECSON em texto JSON (`$n::jsonb`), então `1.0` e `1` são iguais e a ordem das chaves de um objeto não importa (D12).
- **`-0`, `NaN`, `Infinity` e `-Infinity`** ficam na árvore ECSON como `{"$number": "-0"}` e afins. O tradutor os reconhece e compara como o avaliador, no topo, aninhados e por elemento em arrays: `eq 0` casa `0` e `-0`; `gt 5` casa `Infinity`; `lt 5` casa `-Infinity`; `NaN` só é igual a `NaN` e nunca entra numa faixa. Esses números também valem como operando. Um operando composto com zero dentro (por exemplo `[1, 0]`) é comparado posição por posição até o zero, para aceitar as duas formas guardadas.
- Um `NULL` do SQL na coluna de documento é um documento sem nenhum campo: tudo que olha para dentro dele dá "ausente".

## Opções

`toPostgresWhere(filter, options?)`, com `options: PostgresOptions`:

- `documentColumn?: string | null`: coluna `jsonb` que guarda o documento. Padrão `"doc"`. Com `null`, o documento é desligado e todo campo precisa estar no mapa `fields`; campo sem mapa falha com `SEC_QUOTE_FIELDS`.
- `tableAlias?: string`: qualifica as colunas como `"alias"."coluna"`. Use quando a consulta dá apelido à tabela.
- `firstParam?: number`: número do primeiro placeholder (inteiro positivo, padrão `1`). Com `firstParam: 3`, o fragmento usa `$3`, `$4`, ..., e você pode ter seus próprios `$1` e `$2` na consulta. Valor inválido lança `TypeError`.
- `fields?: Record<string, FieldMapping>`: mapa de campos para colunas. A chave é o caminho em notação de ponto (lida com `parsePath`, então `"a.b"` ou `"\"a.b\""` funcionam como no filtro). O prefixo mapeado mais longo vence.

`FieldMapping` é `{ column: string; type: ColumnType; array?: boolean }`. `ColumnType` é um de:

- `string`, `number`, `bigint`, `decimal`, `boolean`
- `date` (o `Date` do JavaScript), `instant`, `plaindate`, `plaindatetime`, `plaintime` (Temporal)
- `json`: coluna `jsonb` com um subdocumento; o resto do caminho depois do campo mapeado é navegado como caminho JSONB.

`array: true` marca uma coluna de array do PostgreSQL (`text[]`, `double precision[]`, ...) e não vale para `json`.

Identificadores (colunas, apelido, coluna de documento) são sempre citados com `"` e qualquer `"` interno é dobrado. Identificador vazio, com NUL ou com substituto UTF-16 isolado falha com `SEC_QUOTE_FIELDS`. Chaves de caminho JSONB nunca aparecem no texto SQL: vão como parâmetros.

## Contrato da saída

`{ text: string; params: unknown[] }`:

- `text` usa placeholders `$n` e nenhum valor do filtro (nem operando, nem padrão do `like`, nem chave de caminho JSONB).
- `params` traz valores em formas JSON nativas: strings, números e booleanos; operandos de `jsonb` como texto JSON; tipos com cast como texto canônico (data em ISO 8601, `bigint` em decimal).
- Todo parâmetro registrado aparece no texto, então o PostgreSQL nunca vê parâmetro sem uso.

## Lógica de dois valores

Toda expressão gerada é `TRUE` ou `FALSE`, nunca `NULL`. Colunas usam `COALESCE(..., false)` ou `IS NULL`; caminhos JSONB usam `EXISTS`. Por isso `NOT (x)` (para `ne`, `nin`, `not`, `nor`) é sempre o complemento exato, sem as armadilhas do `NULL` do SQL (onde `NOT NULL` continua `NULL` e a linha some dos dois lados). Constantes saem como `TRUE` e `FALSE` (por exemplo, `exists true` numa coluna escalar, tipo de operando que não combina com a coluna, `in []`).

## Colação

Comparações de string em colunas e em strings do `jsonb` usam `COLLATE "C"` (S05): ordem por pontos de código Unicode (em UTF-8, a ordem dos bytes), igual à do avaliador do núcleo, qualquer que seja a colação padrão do banco. `like` casa só `%` e `_` (sem caractere de escape: `ESCAPE ''`) e diferencia maiúsculas.

## Casts

Cada operando é enviado com um cast explícito pelo tipo da coluna:

- `string`: `::text`
- `number`, `bigint`, `decimal`: `::numeric`
- `boolean`: `::boolean`
- `date`, `instant`: `::timestamptz`
- `plaindate`: `::date`
- `plaindatetime`: `::timestamp`
- `plaintime`: `::time`

Operando de tipo diferente do da coluna (inclusive array, objeto e etiqueta ECSON que não é a esperada) vira `FALSE`, sem conversão (`NO_COERCION`, seção 1.3 da spec). Falham com `NO_COERCION`: string com U+0000 ou substituto isolado, `Date` inválida ou fora dos anos 0000 a 9999, Temporal com fração menor que microssegundo, `$numberDecimal` malformado.

Em colunas `number`, os operandos `NaN`, `Infinity` e `-Infinity` vão como texto com `::numeric`. Faixas (`gt`, `gte`, `lt`, `lte`) em coluna `number`, e por elemento em `number[]`, excluem um `NaN` guardado com `x <> 'NaN'::numeric`: o PostgreSQL ordena `NaN` acima de todo número, e o avaliador nunca o põe numa faixa (D12).

## Operadores suportados

`supportedOperators`: o núcleo (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`, `like`) mais `all`, `size`, `elemMatch` e `regex`; e os nós lógicos `and`, `or`, `nor`, `not`. Os operadores geoespaciais falham com `OPS_UNSUPPORTED_FAIL`. Decimais (`$numberDecimal` em coluna `decimal`) se comparam por valor em igualdade e faixas (`EQUALITY_DECIMAL`).

Arrays: em colunas `array: true`, `eq`, faixas, `like` e `regex` casam por elemento (`unnest`), e `eq` com operando array também compara o array inteiro; em caminhos JSONB valem os candidatos e a comparação por elemento do UnQuery (D10, D11).

Índice (`PATH_INDEX`, D36): `items[0].price` navega no `jsonb` com `-> $n::int` só quando o valor é array, e um array depois do índice não é desembrulhado; numa coluna array, `tags[0]` é `("tags")[$n::int]` (posição `n + 1`; além do fim, ausente, e `exists` confere `cardinality`).

`elemMatch` (D37): `EXISTS (SELECT 1 FROM jsonb_array_elements(...) AS m1(v) WHERE ...)` com o filtro interno traduzido sobre o elemento; em coluna array, `unnest`.

`like` (`LIKE_ESCAPE`): o padrão vai como parâmetro com `ESCAPE E'\\'`; `\%`, `\_` e `\\` são literais, como no modelo.

`regex` (`REGEX_DIALECT`, D39): `~` (ou `~*` com a flag `i`) com o padrão como parâmetro, sem tradução: vale o dialeto POSIX do PostgreSQL. As flags `d` e `g` são ignoradas (`REGEX_FLAGS`); `y` (prende o casamento ao início da string), `m`, `s`, `u` e `v` falham com `REGEX_UNSUPPORTED_FAIL`. Em coluna que não é `string`, `FALSE`.

`eq undefined` (`NULL_UNDEFINED_OPERAND`): em `jsonb`, casa quando não há valor no caminho ou quando falta o campo em pelo menos um elemento (como `eq null`, sem os valores `null`); em coluna é `FALSE` (coluna sempre existe); em índice de coluna array, é a posição além do fim.

`undefined` (`NULL_UNDEFINED`, `NULL_UNDEFINED_ELEMENT`): um membro guardado como `{"$undefined": true}` (forma ECSON) é lido como ausente, inclusive na igualdade de objetos; um elemento de array guardado assim é lido como `null` (por índice, em `@elemMatch`, em `@all` e na igualdade de arrays). Por isso, operandos com objeto, ou com `null` dentro de array, são comparados membro a membro em vez de com um único `=` do `jsonb`.

## Exportações

- `toPostgresWhere(filter, options?): PostgresQuery`: traduz o filtro; falha com `UnQueryError` (`OPS_UNSUPPORTED_FAIL`, `NO_COERCION`, `SEC_QUOTE_FIELDS`).
- `supportedOperators`: o conjunto acima.
- `quoteIdentifier(name): string`: o citador de identificadores usado internamente, exportado para quem monta SQL à mão.
- `conformance`: declaração `{ spec: "unquery", version: "0.1.0", translator: "postgres", level: "Core", sets: ["Array", "Regex"], operators }` (D23): cumpre o nível Core e os conjuntos Array e Regex.
- Tipos `ColumnType`, `FieldMapping`, `PostgresOptions` e `PostgresQuery`.

## Limites conhecidos (D26)

- **S25 (decimais).** A spec não define a igualdade de `$numberDecimal`. O tradutor usa o `numeric` do PostgreSQL (`1.0 = 1.00`), enquanto o avaliador do núcleo compara o texto bruto; os dois podem discordar numa coluna `decimal`.
- **`NULL` do SQL na coluna de documento ou de `json`** equivale a campo ausente.
- Colunas `decimal` ordenadas por `gt` e semelhantes são rejeitadas (S25); em `in` com muitos valores sobre caminho JSONB, a subconsulta de candidatos se repete por valor (correto, mas verboso).

## Como os testes verificam a execução real

- `test/translate.test.ts`: formas exatas de `text` e `params` por caso.
- `test/pglite.test.ts`: executa o SQL num PostgreSQL de verdade, o PGlite (PostgreSQL em WebAssembly, dependência de desenvolvimento, D02), e compara cada linha com o avaliador do núcleo (o oráculo, D13): os vetores `core/evaluate` (um documento por caso), um produto cartesiano de filtros por documentos (milhares de comparações) e colunas mapeadas de todos os tipos, com `NULL`s e arrays. Além de concordar com o avaliador, o resultado precisa ser sempre booleano, nunca `NULL`.
- `test/integration.test.ts` (opcional): repete as mesmas verificações num servidor PostgreSQL real. Roda só com `UNQUERY_POSTGRES_URL` definida e o driver `pg` instalado; do contrário aparece como um teste pulado ("PostgreSQL not available (set UNQUERY_POSTGRES_URL)"). Usa tabelas temporárias.
- Vetores de conformidade em `conformance/vectors/postgres/translate.json` (operação `translatePostgres`, formato em `conformance/README.md`).
