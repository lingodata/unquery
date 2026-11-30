# UnQuery: implementação de referência (design)

Design escrito em 2026-11-12 pelo coordenador (agente da sessão de revisão das specs LingoData), a partir das decisões do autor, Gustavo Gondim. Destinado ao agente que vai planejar e construir os pacotes deste repositório.

## 1. Intenção e porquê

UnQuery é uma linguagem de filtros universal: um **modelo abstrato de filtro** (condições e combinações lógicas sobre campos de um documento) com duas sintaxes, JSON (inspirada no MongoDB, com operadores `@`) e um SQL restrito com gramática ABNF fechada, além do mapeamento para query string. Providers traduzem o modelo para cada fonte de dados, e o texto do usuário nunca é repassado à fonte. É a linguagem de busca da CRUD API e útil sozinha. A spec foi revisada e está em `spec/` (versão `0.1.0`, status draft). Agora precisa de uma implementação de referência em TypeScript e de tradutores para as três fontes do primeiro lançamento da família: MongoDB, PostgreSQL e Notion.

## 2. Objetivos, não objetivos e anti-objetivos

### Objetivos

1. Pacote `@unquery/core`:
   - modelo abstrato de filtro e validação (spec seção 1), com caminhos de campo em notação de ponto e segmentos entre aspas, semântica de `null` e ausência em lógica de dois valores, sem conversão de tipo;
   - parser da sintaxe JSON (seção 2), com operandos lidos como ECSON;
   - parser da sintaxe SQL (seção 3), a partir da gramática ABNF, com os literais tipados (`TIMESTAMP`, `DATE`), sempre convertido para o modelo;
   - mapeamento de query string (seção 4): chaves `@` como parâmetros de controle, `@q`, combinação por AND, decodificação WHATWG, lista de chaves ignoradas;
   - segurança (seção 5): limites opcionais com falha (nunca truncar), rejeição de campos que o cliente não pode ler (gancho para o chamador);
   - operador não suportado falha (`OPS_UNSUPPORTED_FAIL`); conjuntos opcionais (Array, Regex, Geospatial) completos ou ausentes;
   - um **avaliador em memória** do modelo (aplica um filtro a objetos JavaScript), que serve de oráculo para os vetores e para testar os tradutores.
2. Pacotes tradutores, um por fonte, a partir do modelo (não do texto):
   - `@unquery/mongodb`: documento de filtro do MongoDB;
   - `@unquery/postgres`: cláusula `WHERE` com **parâmetros ligados** e identificadores citados (colunas e caminhos JSONB), nunca valores concatenados;
   - `@unquery/notion`: objeto `filter` da API do Notion (data sources, versão atual da API; confira na documentação oficial).
   Cada tradutor segue a tabela de tradução de `null`/ausência da spec (seção 1.3) e falha com erro claro para o que a fonte não consegue expressar, em vez de aproximar.
3. Vetores de conformidade e relatório de cobertura (restrições comuns). Para os tradutores, vetores próprios (filtro, saída esperada da fonte).

### Não objetivos

- Executar consultas: os tradutores produzem a consulta; conexão e execução ficam com os providers da CRUD.
- Ordenação, projeção, paginação (são da CRUD API, não da UnQuery).
- Publicação no npm.

### Anti-objetivos

- Não repassar texto do usuário à fonte de dados, nem montar SQL concatenando valores.
- Não reproduzir o código antigo (`unquery-js`), que segue o rascunho sem versão (operadores `$`, `@q` com precedência sobre as outras chaves, `$expr`/`$mod`/`$type`).

## 3. Decisões já tomadas (pelo autor, nas revisões)

- Operadores com `@`; `$` fica para os tipos ECSON. Núcleo: `@eq`, `@ne`, `@gt`, `@gte`, `@lt`, `@lte`, `@in`, `@nin`, `@exists`, `@like`, `@and`, `@or`, `@not`, `@nor`; conjuntos opcionais Array (`@all`, `@size`), Regex (`@regex`) e Geospatial (`@geoWithin`, `@geoIntersects`, `@near`, GeoJSON, metros, sem ordenação).
- Valores na query string: tentativa de parse (JSON, depois cauda SQL, depois texto); aspas recomendadas para textos que parecem número, booleano ou `null`.
- `@eq null` casa nulo ou ausente; `@exists false` só ausente; `@ne`/`@nin` são o complemento exato; faixas não casam nulo nem ausente.
- `@q` combina por AND com as outras chaves; chaves repetidas também por AND.
- Nomes de pacote: `@unquery/*` (decisão do autor em 2026-11-12); tradutores no próprio repositório da UnQuery.

## 4. Dependência do ECSON

Operandos são lidos como ECSON (`JSON_OPERANDS_ECSON`). O `@ecson/core` está sendo construído em paralelo, por outro agente, em `~/repos/lingodata/ecson`. Comece pelo que não depende dele (modelo, gramática SQL, query string, avaliador com valores JSON) e integre o `@ecson/core` quando o coordenador avisar que a API está estável. Até a publicação no npm, consuma-o localmente (por exemplo, `bun link` ou dependência `file:` para `~/repos/lingodata/ecson/packages/core`) e documente como. Se precisar de algo do ECSON que a spec do ECSON não define, registre em `docs/spec-issues.md`.

## 5. O que fica com o construtor

- Forma da API, estrutura do modelo em TypeScript, biblioteca ou parser próprio para o ABNF.
- Formato exato dos vetores de conformidade, compatível com o do ECSON (os dois construtores devem convergir; o coordenador ajuda).
- Testes de integração dos tradutores contra MongoDB e PostgreSQL reais (por exemplo, com contêineres): opcionais, pulados com mensagem quando o serviço não estiver disponível. **Nunca** chame a API real do Notion (não há credenciais para isso); teste o tradutor do Notion só pela forma do objeto gerado.

## Restrições comuns (ECSON e UnQuery)

- **A spec é a fonte da verdade.** A pasta `spec/` deste repositório (Markdown + YAML, regras em blocos ` ```yaml rule ` com `code`, `requirement`, `text`) define o comportamento. Não altere a spec: se encontrar ambiguidade, contradição ou lacuna, registre em `docs/spec-issues.md` (arquivo, código da regra, problema, proposta) e siga com a interpretação mais conservadora, marcada no código com o código da regra.
- **Código antigo só como inspiração.** O repositório anterior (`~/repos/scaleblocks/<repo>/packages/`) foi feito antes da revisão da spec e diverge dela; o autor o considera confuso e incompleto. Pode ler para ideias; não copie estrutura nem nomes por inércia.
- **TypeScript independente de runtime:** só APIs padrão (sem `node:*` no código de biblioteca), funcionando em Node 24, Bun (1.3.3 ou mais recente) e Deno; Bun como ferramenta de desenvolvimento. Testes rodando pelo menos em Node e Bun. Sem dependências desnecessárias; cada dependência justificada em `docs/decisions.md`.
- **Pacotes:** monorepo com workspaces em `packages/`, licença MIT por pacote (a spec continua Apache 2.0). Nada é publicado no npm agora: os escopos `@ecson` e `@unquery` ainda precisam ser criados pelo autor no npm. Versões `0.0.0` até a primeira publicação.
- **Conformidade como peça central.** Pasta `conformance/` na raiz com **vetores em JSON**, independentes de linguagem, um ou mais por regra testável: cada caso tem um nome, o código da regra (`rule`), a entrada e a saída esperada ou o erro esperado. Um executor TypeScript roda os vetores contra a implementação; um relatório de cobertura lista as regras da spec (lidas de `spec/sections/*.md`) sem vetor. Regras `MAY` podem ficar sem vetor se a implementação não as suportar, mas isso aparece no relatório. Testes unitários complementam, sem substituir os vetores.
- **Declaração de conformidade:** a implementação declara, no README e num export, o nível de conformidade que atinge, como a spec exige.
- **Fluxo:** superpowers (`writing-plans` e depois `subagent-driven-development`, `test-driven-development`, `using-git-worktrees`). Worktrees em caminho absoluto `~/repos/lingodata/.worktrees/`. Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. **Não faça push**, não crie nada no GitHub nem no npm; o coordenador integra e publica.
- **Trabalho com o coordenador:** siga do plano direto para a execução. Só pare para perguntar quando a resposta mudar o que será construído e não estiver neste documento. Ao terminar, deixe tudo num branch não integrado e entregue um resumo: o que funciona, comandos, nível de conformidade atingido, relatório de cobertura dos vetores, `docs/spec-issues.md` e pendências.

## Referências

- Spec: `spec/sections/` (00 a 07). Registros da revisão: `~/repos/scaleblocks/archive/_research/2026-11-04-ressurreicao-crud-spec/08-revisao-unquery.md` e `19-itens-menores.md` (geoespacial).
- MongoDB query operators: https://www.mongodb.com/docs/manual/reference/operator/query/ ; PostgreSQL (operadores, JSONB): https://www.postgresql.org/docs/current/functions-json.html ; Notion filter: https://developers.notion.com/reference/filter-data-source-entries ; RFC 5234 (ABNF); RFC 3986; WHATWG URL (application/x-www-form-urlencoded); RFC 7946 (GeoJSON).

## 6. Respostas da checagem do construtor (chamadas do coordenador)

A checagem do construtor (superpowers) levantou as perguntas abaixo; o coordenador respondeu a partir dos princípios da família. O construtor pode questionar.

1. **Tipos e localização dos campos nos tradutores.** O tradutor não infere nada: recebe do chamador (o provider da CRUD) um **mapa de campos** opcional. Isso não fere o princípio "a spec não depende do schema da fonte": a UnQuery continua sem schema; só o provider, que conhece a fonte, injeta o mapa.
   - Postgres: padrão schemaless, com o documento numa coluna JSONB (nome configurável); o mapa pode dizer que um campo é coluna própria (e de que tipo, inclusive array). `@exists` segue a tabela da seção 1.3 conforme o campo seja coluna ou caminho JSONB.
   - Notion: o mapa de tipos de propriedade é **obrigatório** (o provider o lê do data source). Tipos cobertos: `title`, `rich_text`, `number`, `checkbox`, `select`, `multi_select`, `status`, `date`, `url`, `email`, `phone_number`, `created_time`, `last_edited_time`. Outros tipos e caminhos aninhados falham com erro claro.
   - MongoDB: não precisa do mapa.
2. **Conformidade por pacote.** `@unquery/core` (parsers e avaliador) declara Core e os conjuntos que implementar por completo (Array e Regex são esperados, porque o avaliador roda em JavaScript; Geospatial fica a critério do construtor). Cada tradutor declara a **lista de operadores que suporta** e falha com "operador não suportado" para o resto (`OPS_UNSUPPORTED_FAIL`). **Nunca aproximar**: se a fonte não tem um equivalente exato (ex.: `@like` no Notion, cujos `contains`/`starts_with` não diferenciam maiúsculas; regex ECMAScript em POSIX ou PCRE), falha e registra em `docs/spec-issues.md`. `@not` e `@nor` são traduzidos por De Morgan só quando o resultado preserva a lógica de dois valores da spec (no Postgres, use construções que não deixem `NULL` virar "desconhecido", como `IS DISTINCT FROM` ou `COALESCE`); casos não cobertos pela tabela da seção 1.3 viram vetores explícitos.
3. **Saída com operandos tipados.**
   - MongoDB: o tradutor emite o filtro em **MongoDB Extended JSON v2 canônico** (JSON puro); o provider desserializa com o `EJSON` do driver. Isso mantém os vetores em JSON e o pacote sem dependência do driver.
   - Postgres: `{ text, params }`, com casts explícitos no texto (ex.: `$1::timestamptz` para `$date`, `::date` para `$plaindate`, `::numeric` para `$bigint` e `$numberDecimal`); nos vetores, os `params` aparecem em ECSON.
   - Notion: valores na forma que a API espera (datas em ISO 8601).
   Tipos ECSON a mapear: os do núcleo usados como operandos (date, bigint, number, os Temporal de data e hora, regexp para o conjunto Regex) e `$oid`/`$numberDecimal` do conjunto BSON no tradutor MongoDB; o resto falha.
4. **Query string.** O parser devolve o filtro **e**, separados, todos os parâmetros `@` encontrados (nome e valor cru). Recebe do chamador a lista de controles conhecidos (ex.: `@sort`, `@limit` da CRUD) e a lista de chaves ignoradas (ex.: `utm_source`). O que fazer com `@` desconhecido fica com o chamador, como a spec manda (`QS_CONTROL_UNKNOWN`); um modo estrito opcional falha.
5. **Pontos em que a spec é silenciosa.** O avaliador-oráculo segue a interpretação mais conservadora e cada caso vai para `docs/spec-issues.md`:
   - várias condições sobre o mesmo caminho de array valem cada uma para qualquer elemento, podendo ser elementos diferentes (é o que "arrays casam com qualquer elemento" diz por condição, como no MongoDB sem `$elemMatch`);
   - igualdade de objetos comuns não depende da ordem das chaves;
   - `1` e `1.0` são o mesmo número JSON; `$bigint` e número JSON são tipos diferentes e não se igualam (`NO_COERCION`).
6. **Caminhos que o MongoDB não expressa** (segmento com ponto literal, como `"Total.value"` num nível só, e segmentos numéricos ambíguos com índice de array): o tradutor falha com erro claro.
7. **Contrato do Postgres:** `{ text, params }`, com índice inicial dos placeholders configurável, alias de tabela opcional e nome da coluna JSONB configurável.

Imprecisões apontadas, também para `docs/spec-issues.md`: escape de `%` e `_` no `@like` (a spec não define; até ela definir, `%` e `_` são sempre curingas) e objetos mistos `@`/não-`@` na query string (posição conservadora: falha, nunca cai para texto literal).
