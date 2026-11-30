# UnQuery: Universal Query String Filter

Especificação e implementação de referência do **UnQuery**, parte da família **LingoData** de especificações abertas para interoperabilidade de dados.

O UnQuery é uma linguagem de filtros que pode ser escrita de três formas (JSON, uma sintaxe SQL pequena e uma query string de URL) e que, depois de lida, vira sempre o mesmo modelo de filtro. Esse modelo pode ser avaliado em memória contra documentos ou traduzido para a consulta de uma fonte de dados (MongoDB, PostgreSQL, Notion). Analogia: as três sintaxes são três línguas faladas numa reunião, o modelo é a ata única, e cada tradutor reescreve a ata na língua de uma fonte de dados.

## Estrutura do repositório

- `spec/`: a especificação (Markdown com regras em YAML, um arquivo por seção), licença Apache 2.0 (`spec/LICENSE`). É a fonte da verdade. Índice em [`spec/README.md`](spec/README.md).
- `packages/`: a implementação de referência em TypeScript (`@unquery/*`), licença Apache 2.0.
- `conformance/`: vetores de conformidade em JSON, independentes de linguagem, cada um ligado a um código de regra da spec. Ver [`conformance/README.md`](conformance/README.md) e [`conformance/COVERAGE.md`](conformance/COVERAGE.md).
- `docs/`: decisões (`docs/decisions.md`), problemas encontrados na spec (`docs/spec-issues.md`), design e plano da implementação (`docs/superpowers/`) e o resumo da sessão (`docs/changelog/`).


## Pacotes

Os pacotes estão publicados no npm (versão 0.1.0, ESM, Node >= 24): `npm install @unquery/core` (ou `bun add @unquery/core`), mais o tradutor desejado.

- `@unquery/core` ([README](packages/core/README.md)): o modelo de filtro, os analisadores das três sintaxes (`parseJsonFilter`, `parseSqlFilter`, `parseQueryString`), o avaliador em memória (`evaluate`), os limites de segurança, os erros (`UnQueryError`) e a declaração de conformidade.
- `@unquery/mongodb` ([README](packages/mongodb/README.md)): traduz o modelo para um filtro do MongoDB em Extended JSON v2 canônico (`toMongoFilter`).
- `@unquery/postgres` ([README](packages/postgres/README.md)): traduz o modelo para um fragmento `WHERE` parametrizado, `{ text, params }` (`toPostgresWhere`), com colunas mapeadas e caminhos em JSONB. Os testes executam o SQL de verdade em um PostgreSQL 18 compilado para WebAssembly (PGlite).
- `@unquery/notion` ([README](packages/notion/README.md)): traduz o modelo para o objeto `filter` da consulta de uma data source do Notion (`toNotionFilter`).

## Conformidade declarada

Conjuntos de operadores da spec (seção 6, `06-conformance.md`):

- `@unquery/core`: **Core + Array + Regex**. O conjunto geoespacial não é suportado: os operadores geoespaciais são reconhecidos e validados pelo analisador, mas o avaliador falha ao usá-los.
- `@unquery/mongodb`: **Core + Array + Regex**. Núcleo (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`, `like`) mais `all`, `size`, `elemMatch` e `regex`. Sem geoespacial. Índice em caminho (`items[0]`) falha (`PATH_INDEX`), e algumas formas de `@elemMatch` também (D37).
- `@unquery/postgres`: **Core + Array + Regex**. Núcleo mais `all`, `size`, `elemMatch` e `regex`, e os nós lógicos `and`, `or`, `nor`, `not`. Sem geoespacial.
- `@regex` nos tradutores segue o dialeto da fonte (`REGEX_DIALECT`, `REGEX_PROVIDER_PASSTHROUGH`): o padrão vai sem tradução, como valor ligado, para o PCRE2 do MongoDB ou para as expressões POSIX do PostgreSQL; padrões simples casam igual em strings sem quebra de linha, outros podem casar diferente do avaliador (ECMAScript). As flags `d` e `g` são ignoradas; `y` prende o casamento ao início da string (`REGEX_FLAGS`), e flags sem forma na fonte, `y` inclusive, falham (`REGEX_UNSUPPORTED_FAIL`).
- `undefined` dentro de array, objeto, `$set` ou `$map` de um operando faz o filtro falhar (`NULL_UNDEFINED_IN_OPERAND`), exceto como elemento da lista de `in`/`nin`; elemento `undefined` de array do documento conta como `null` (`NULL_UNDEFINED_ELEMENT`).
- `@unquery/notion`: **não cumpre o nível Core** (falta `like`) e o conjunto Array fica incompleto (faltam `size` e `elemMatch`); a declaração traz `level: null` e `missing: ["like", "size", "elemMatch"]`. Núcleo menos `like`, mais `all`. Sem `size`, `regex` nem geoespacial. O tradutor exige o mapa de tipos das propriedades.

Cada tradutor exporta essa declaração em `conformance` (`level`, `sets` e, quando não cumpre o nível, `missing`; D23).

Operador não suportado por um tradutor falha com `OPS_UNSUPPORTED_FAIL`; nada é aproximado em silêncio. O relatório por regra e por pacote está em [`conformance/COVERAGE.md`](conformance/COVERAGE.md).

## Uso rápido

Instalação das dependências e, dentro do monorepo, importação pelo nome do pacote:

```ts
import { parseQueryString, parseJsonFilter, evaluate } from "@unquery/core";

// Query string -> modelo -> avaliação em memória
const { filter, controls } = parseQueryString("status=paid&total=>=100&@sort=-total", { controls: ["@sort"] });
evaluate(filter, { status: "paid", total: 150 }); // true

// JSON -> modelo
const f = parseJsonFilter({ status: "paid", total: { "@gte": 100 } });
```

Tradutores:

```ts
import { toMongoFilter } from "@unquery/mongodb";
import { toPostgresWhere } from "@unquery/postgres";
import { toNotionFilter } from "@unquery/notion";

toMongoFilter(f);
// { $and: [ { status: { $eq: "paid" } }, { total: { $gte: { $numberInt: "100" } } } ] }  (EJSON v2 canônico)

const { text, params } = toPostgresWhere(f, {
  documentColumn: null,
  fields: { status: { column: "status", type: "string" }, total: { column: "total", type: "number" } },
});
// text: (COALESCE("status" COLLATE "C" = $1::text, false) AND COALESCE(("total" <> 'NaN'::numeric AND "total" >= $2::numeric), false))
// params: ["paid", 100]  (os valores nunca são concatenados ao SQL)

toNotionFilter(f, { properties: { status: "select", total: "number" } });
// { and: [ { property: "status", select: { equals: "paid" } }, { property: "total", number: { greater_than_or_equal_to: 100 } } ] }
// (ou undefined quando o filtro casa com tudo)
```

Cada README de pacote tem os exemplos completos, as opções e a lista de erros.

## Comandos

Na raiz do repositório (Node 24 ou superior; Bun 1.2.19 para `test:bun`):

- `bun install`: instala as dependências do workspace.
- `bun run verify`: build, typecheck, testes e conformidade.
- `bun run link-local`: desenvolvimento entre repositórios (veja abaixo).
- `bun run test:node`: todos os testes com `node --test` (pacotes e executor de vetores).
- `bun run test:bun`: os mesmos testes no Bun, um arquivo por processo (ver abaixo).
- `bun run test:temporal`: testes do núcleo em Node com `--harmony-temporal`, para exercitar os ramos com `Temporal` nativo.
- `bun run typecheck`: verificação de tipos de todo o projeto.
- `bun run build`: compila cada pacote para `dist/` (`tsc -b`).
- `bun run conformance`: roda só os vetores de conformidade.
- `bun run coverage`: lê as regras de `spec/sections/*.md`, conta vetores por regra e por pacote e regrava `conformance/COVERAGE.md`. Nenhuma regra pode aparecer como `missing`; as exceções ficam justificadas em `conformance/runner/not-testable.json`.

Os testes de integração com servidores reais de MongoDB (`UNQUERY_MONGODB_URL`) e PostgreSQL (`UNQUERY_POSTGRES_URL`) são pulados quando a variável não está definida; o tradutor do Notion não tem teste contra a API real. Detalhes no README de cada pacote.

## Como o `@ecson/core` é consumido

Os operandos do UnQuery são valores ECSON (números, `$bigint`, `$date`, `$instant`, tipos Temporal e assim por diante), lidos e escritos pelo `@ecson/core` (D21). Ele é uma dependência do npm (`^0.1.0`), declarada em `packages/core/package.json` e em `devDependencies` do `package.json` da raiz.

Até os pacotes estarem no npm, e para testar mudanças entre repositórios, o `bun install` não resolve os pacotes dos outros repositórios LingoData. Use `bun run link-local` (`scripts/link-local.sh`): ele instala as dependências do registro, liga por links simbólicos os pacotes dos outros repositórios a partir de cópias vizinhas e os compila. O UnQuery precisa do ECSON, por padrão em `../ecson`; o caminho pode ser trocado com a variável `ECSON_DIR` (`ESTYPE_DIR` e `UNQUERY_DIR` valem para os demais repositórios). O `package.json` e o `bun.lock` não mudam, e um `bun install` posterior desfaz os links.

Para desenvolver no repositório, os pacotes têm a condição personalizada `@unquery/source`, que aponta para `src/` e só funciona dentro deste monorepo (o `src/` não vai para o pacote npm).

## Versões e publicação

`bun scripts/release.ts set-version <versão>` muda a versão de todos os pacotes. A publicação é feita pelo workflow do GitHub Actions `.github/workflows/release.yml` (veja `docs/changelog/`).

## Bun 1.2.19

A versão do Bun desta máquina é 1.2.19. Nela, o `node:test` descarta resultados quando vários arquivos de teste rodam numa só execução (uma falha no primeiro arquivo não é reportada). Por isso `bun run test:bun` executa `scripts/test-bun.ts`, que roda `bun test` uma vez por arquivo e falha se qualquer um falhar (D29). Se um Bun mais novo corrigir o problema, o script pode voltar a ser uma única chamada.

## Decisões e problemas da spec

- `docs/decisions.md`: decisões da implementação (`D01` a `D33`), citadas no código e nos testes.
- `docs/spec-issues.md`: lacunas e ambiguidades da spec (`S01` a `S33`), cada uma com a interpretação adotada e, quando a spec já decidiu, o status "resolvido pela spec". A spec em si não foi alterada.
- `docs/changelog/2026-11-13-implementacao-de-referencia.md`: resumo da sessão de implementação, com aprendizados, lacunas e próximos passos.

## Licenças

Apache 2.0. Copyright 2026 Gustavo Gondim. Veja [LICENSE](LICENSE).
