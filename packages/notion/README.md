# @unquery/notion

Tradutor do UnQuery para o Notion: recebe o modelo de filtro do `@unquery/core` e devolve o objeto `filter` da consulta de uma data source do Notion. Analogia: o `@unquery/core` entrega a ata da reunião; este pacote a reescreve no formulário de busca do Notion, que só tem campos prontos (igual a, contém, antes de, está vazio) e aceita no máximo dois andares de "e" e "ou". O que não cabe no formulário é recusado em vez de aproximado. O pacote nunca chama a API do Notion; quem envia a consulta é o seu código.

## Instalação

O pacote ainda não foi publicado. Dentro do monorepo ele é um pacote do workspace:

```json
{ "dependencies": { "@unquery/core": "0.0.0", "@unquery/notion": "0.0.0" } }
```

Requer Node 24 ou superior (também roda em Bun). Nenhuma biblioteca do Notion é dependência deste pacote.

## Uso

A versão da API é `2026-03-11` (exportada como `NOTION_VERSION`) e a consulta é `POST /v1/data_sources/{id}/query`. O tradutor precisa saber o tipo de cada propriedade, e quem sabe isso é a própria data source: o provider lê o mapa em `GET /v1/data_sources/{id}` (campo `properties`, de nome para tipo) e o repassa em `options.properties`.

```ts
import { parseJsonFilter } from "@unquery/core";
import { NOTION_VERSION, toNotionFilter } from "@unquery/notion";

// Mapa nome -> tipo, a partir do retorno de GET /v1/data_sources/{id}.
const source = await fetch(`https://api.notion.com/v1/data_sources/${id}`, { headers }).then((r) => r.json());
const properties = Object.fromEntries(Object.entries(source.properties).map(([name, p]: [string, any]) => [name, p.type]));

const filter = parseJsonFilter({ Name: { "@ne": "Ana" }, Price: { "@gte": 100 } });
const notion = toNotionFilter(filter, { properties });
// {
//   and: [
//     { or: [{ property: "Name", title: { does_not_equal: "Ana" } }, { property: "Name", title: { is_empty: true } }] },
//     { property: "Price", number: { greater_than_or_equal_to: 100 } },
//   ],
// }

await fetch(`https://api.notion.com/v1/data_sources/${id}/query`, {
  method: "POST",
  headers: { ...headers, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
  body: JSON.stringify(notion === undefined ? {} : { filter: notion }),
});
```

Quando o filtro casa com todas as páginas, o resultado é `undefined` e a consulta deve ir sem a chave `filter`.

## Tipos de propriedade suportados

`title`, `rich_text`, `number`, `checkbox`, `select`, `multi_select`, `status`, `date`, `url`, `email`, `phone_number`, `created_time` e `last_edited_time`. Qualquer outro tipo (`relation`, `formula`, `people`, `files` etc.) falha com `OPS_UNSUPPORTED_FAIL` quando o filtro o usa; propriedades de tipos não suportados no mapa não atrapalham filtros que não as citam. Propriedade fora do mapa também falha com `OPS_UNSUPPORTED_FAIL`, mesmo numa condição que viraria constante.

## Convenção de documento

O UnQuery fala de documentos; o Notion tem páginas. O tradutor assume esta correspondência (D27):

- `title`, `rich_text`, `url`, `email`, `phone_number`, `select`, `status`, `number` e `date` vazios são `null`.
- `multi_select` é um array com os nomes das opções (`[]` quando vazio, nunca `null`). Por isso `eq null` nele nunca casa e `ne null` casa com tudo.
- `checkbox` é booleano e nunca está vazio.
- `created_time` e `last_edited_time` são `Date` e nunca estão vazios.
- Toda propriedade do mapa está presente: `exists true` casa com tudo e `exists false` com nada.

## Operadores por tipo de propriedade

Operandos: texto é string; `number` é número; `checkbox` é booleano; elemento de `multi_select` é string; `date` aceita só `{"$plaindate": "YYYY-MM-DD"}`; `created_time` e `last_edited_time` aceitam só `{"$date": "..."}`.

| Tipos | `eq` valor | `eq null` | `gt` `gte` `lt` `lte` | `in` | `all` |
| --- | --- | --- | --- | --- | --- |
| `title`, `rich_text`, `url`, `email`, `phone_number`, `select`, `status` | `equals` | `is_empty` | falha (`OPS_UNSUPPORTED_FAIL`) com string; constante com outro tipo | `or` de `equals` | constante (nunca casa) |
| `number` | `equals` | `is_empty` | `greater_than`, `greater_than_or_equal_to`, `less_than`, `less_than_or_equal_to` | `or` de `equals` | constante (nunca casa) |
| `checkbox` | `equals` | nunca casa | nunca casa | `or` de `equals` | constante (nunca casa) |
| `multi_select` | `contains` | nunca casa | falha com string; constante com outro tipo | `or` de `contains` | `and` de `contains` |
| `date` | `equals` | `is_empty` | `after`, `on_or_after`, `before`, `on_or_before` | `or` de `equals` | constante (nunca casa) |
| `created_time`, `last_edited_time` | `equals` | nunca casa | `after`, `on_or_after`, `before`, `on_or_before` | `or` de `equals` | constante (nunca casa) |

Nos demais operadores:

- `exists` é constante (veja a convenção acima).
- `ne` e `nin` são o complemento exato de `eq` e `in`.
- `and`, `or`, `not` e `nor` são traduzidos para `and` e `or` do Notion; `not` e `nor` são empurrados até as folhas por De Morgan (o Notion não tem negação de grupo).
- `like` falha com `OPS_UNSUPPORTED_FAIL` (categoria `unsupported`): a semântica de maiúsculas e minúsculas de `contains` e `starts_with` do Notion não é documentada (S16).
- `regex`, os operadores geoespaciais, `size` e `elemMatch` também falham com `OPS_UNSUPPORTED_FAIL` (o Notion não tem regex, `REGEX_UNSUPPORTED_FAIL`, e não conta nem seleciona opções). Índice em caminho falha com `PATH_INDEX`.
- Caminho com mais de um segmento falha com `PATH_DOT_NOTATION`; nome de propriedade com ponto vai entre aspas (`"Total.value"`), como em qualquer caminho do UnQuery.

## Complementos com `is_empty`

Como o Notion não é explícito sobre `does_not_equal` e `does_not_contain` em propriedades vazias (S16), o tradutor nunca nega uma condição já traduzida: ele escreve o complemento exato pela convenção de documento, somando `is_empty` quando a propriedade pode estar vazia.

- Texto, `select`, `status` e `number`: `ne v` vira `or(does_not_equal v, is_empty)`.
- `multi_select`: `ne v` vira `or(does_not_contain v, is_empty)`.
- `date`: o Notion não tem `does_not_equal` em datas; `ne v` vira `or(before v, after v, is_empty)`.
- `created_time` e `last_edited_time`: `or(before v, after v)`, sem `is_empty`.
- `checkbox`: `equals` do valor oposto.
- Faixas: `not gt 10` num `number` vira `or(less_than_or_equal_to 10, is_empty)`; em timestamps, só a faixa oposta.
- `eq null` negado vira `is_not_empty` (e `ne null` casa com tudo em `checkbox` e `multi_select`).

O resultado vale com as duas leituras possíveis de `does_not_*` em propriedade vazia (casando ou não), e o teste de modelo do pacote confere isso.

## Constantes e o resultado `undefined`

Algumas condições não dependem da página: `exists true`, `exists false`, `in []`, operando de tipo diferente do da propriedade (`NO_COERCION`: número em `title`, string em `date`), `eq null` em `checkbox`, `all` fora de `multi_select`. O tradutor as trata como `TRUE` ou `FALSE`, simplifica `and` e `or` com elas e então:

- Resultado `TRUE`: `toNotionFilter` devolve `undefined` (casa com tudo; envie a consulta sem `filter`).
- Resultado `FALSE`: o Notion não tem constante, então vai uma contradição na primeira propriedade do filtro: `is_empty` e `is_not_empty` juntos (em `checkbox`, `equals true` e `equals false`; em timestamps, `before` e `after` de `1970-01-01T00:00:00.000Z`). Sem nenhuma condição no filtro, vale a primeira propriedade suportada do mapa.

Nos vetores de conformidade, `undefined` é escrito como `expect: null`.

## Limite de dois níveis

O Notion aceita `and` e `or` aninhados em até dois níveis (composto no topo, compostos dentro, filtros de propriedade dentro). Depois de empurrar negações, simplificar constantes e achatar `and` dentro de `and` e `or` dentro de `or`, uma árvore mais funda falha com `SEC_LIMITS_FAIL` (categoria `translation`): um limite da fonte nunca é truncado. Atenção: complementos somam níveis. `ne` vira um `or`, então um `ne` dentro de `and` dentro de `or` já passa do limite.

## Cuidados da semântica do Notion (S16)

A documentação do Notion não confirma alguns comportamentos. O tradutor adota a leitura mais conservadora e falha quando não há como ser exato:

- **Maiúsculas e minúsculas.** Se `equals` e `contains` de texto diferenciam maiúsculas não está documentado. O tradutor trata `equals` como exato (o avaliador do UnQuery diferencia, S05) e por isso `like` não é suportado. Confirme com a API real antes de depender disso.
- **`does_not_*` em propriedade vazia.** Não se sabe se `does_not_equal` e `does_not_contain` incluem páginas vazias. Por isso todo complemento soma `is_empty` explicitamente (seção acima).
- **`date` só de data.** Uma propriedade `date` é tratada como só de data: o operando é `$plaindate`, enviado como `YYYY-MM-DD`. A comparação de uma data sem hora com uma propriedade que tem hora não é especificada pelo Notion. Operando `$date` numa propriedade `date` falha com `NO_COERCION` (ambíguo, nunca aproximado), e o inverso também (`$plaindate` em `created_time`).
- **String vazia.** O Notion ignora uma condição com string vazia e devolveria todas as linhas. Por isso `""` em texto, `select`, `status` e `multi_select` falha com `NO_COERCION`; para "vazio", use `null`.
- **`status` exato.** Sem o cabeçalho beta, `equals` em `status` também casa o nome de um grupo de status. Para correspondência exata, envie `Notion-Beta: status-group-filters-2026-10-06` na consulta. O pacote não envia cabeçalhos; é responsabilidade do provider.
- **Limite de itens por composto.** O esquema da API cita um limite de 100 itens por `and`/`or` (resumo não confirmado). O tradutor não o verifica.
- **Valores sem forma no Notion.** `NaN`, `Infinity`, array, objeto, `Set`, bytes e `Date` inválida falham com `NO_COERCION`. `-0` vai como `0`.

## Exportações

- `toNotionFilter(filter, options): NotionFilter | undefined`: traduz o filtro; falha com `UnQueryError`.
- `NOTION_VERSION`: `"2026-03-11"`.
- `supportedOperators`: o núcleo (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`) mais `all`; `like`, `regex`, `size` e os geoespaciais ficam de fora.
- `conformance`: declaração `{ spec: "unquery", version: "0.1.0", translator: "notion", level: null, sets: [], missing: ["like", "size", "elemMatch"], operators }` (D23): sem `like` o tradutor não cumpre o nível Core (`OPS_CORE`), e o conjunto Array fica incompleto sem `size` e `elemMatch`; `missing` lista o que falta.
- Tipos `NotionFilter`, `NotionOptions` (`{ properties: Readonly<Record<string, NotionPropertyType>> }`) e `NotionPropertyType`.

## Testes

- `test/translate.test.ts`: formas exatas por caso e um teste de modelo que compara o resultado com o avaliador do núcleo (o oráculo, D13) sob as duas leituras de `does_not_*` em propriedade vazia.
- Vetores de conformidade em `conformance/vectors/notion/translate.json` (operação `translateNotion`, formato em `conformance/README.md`).
