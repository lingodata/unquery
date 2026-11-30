# Problemas encontrados na spec

Ambiguidades, contradições e lacunas da spec (`spec/`, versão 0.1.0) encontradas durante a implementação de referência. A spec não foi alterada. Em cada caso, a implementação segue a interpretação mais conservadora, marcada no código com o código da regra e o código `Snn`.

Formato: arquivo, regra, problema, interpretação adotada, proposta.

## S01 Arrays em caminhos

- **Arquivo e regra:** `01-query-model.md`, `PATH_ARRAYS`, `NULL_EQ`, `NULL_EXISTS`.
- **Problema:** a regra diz quando a condição casa ("se casa pelo menos um elemento"), mas não diz: (a) se `eq` com operando array compara também o array inteiro; (b) quantos níveis de array são desembrulhados; (c) se um segmento numérico é índice; (d) como `eq null` e `exists` se comportam quando um elemento não tem o campo ou o array é vazio.
- **Interpretação:** D10 e D11 em `docs/decisions.md`: o array inteiro também é comparado (como no MongoDB); um nível de desembrulho; segmento numérico é nome de campo; elemento sem o campo conta como ausente para `eq null`; caminho que passa por array vazio não tem candidatos, então `exists false` e `eq null` casam.
- **Proposta:** acrescentar à seção 1.2 a definição de candidatos (D10) e a tabela de exemplos.
- **Status:** resolvido pela spec em 2026-11-27 (`01-query-model.md`, seção 1.2: gramática com índice `[n]` e regras `PATH_INDEX`, `PATH_NUMERIC_SEGMENT`, `PATH_ARRAYS` reescrita, `PATH_ARRAY_VALUE`, `PATH_ARRAY_EMPTY`). A spec adotou a interpretação de D10 e D11 e acrescentou o índice, que é novo: `parsePath`, o parser SQL e o modelo (caminho com números, D36) o aceitam; o avaliador seleciona o elemento; o PostgreSQL traduz (`-> n` no JSONB, `"c"[n+1]` em coluna array); MongoDB e Notion falham com `PATH_INDEX`. Ver S27 e S28.

## S02 Várias condições sobre o mesmo array

- **Arquivo e regra:** `01-query-model.md`, `PATH_ARRAYS`.
- **Problema:** em `{ "items.price": { "@gt": 10, "@lt": 20 } }`, não está dito se as duas condições precisam casar o mesmo elemento.
- **Interpretação:** cada condição vale para qualquer elemento, podendo ser elementos diferentes (como o MongoDB sem `$elemMatch`; decisão do coordenador).
- **Proposta:** dizer isso na seção 1.2 e, se desejado, criar um operador de elemento numa versão futura.
- **Status:** resolvido pela spec em 2026-11-27 (`PATH_ARRAY_CONDITIONS`: cada condição vale por si; para exigir o mesmo elemento existe `@elemMatch`, seção 1.5.2, implementado no avaliador, no MongoDB e no PostgreSQL, D37).

## S03 Igualdade de objetos

- **Arquivo e regra:** `01-query-model.md`, `OPS_CORE` (`eq`).
- **Problema:** não diz se a ordem das chaves importa na igualdade de objetos.
- **Interpretação:** não importa (decisão do coordenador).
- **Proposta:** definir a igualdade de valores ECSON por tipo (objetos sem ordem, arrays com ordem).
- **Status:** resolvido pela spec em 2026-11-27 (`EQUALITY_VALUES`: objetos sem ordem de chaves, arrays em ordem). Sem mudança de comportamento.

## S04 Números e tipos numéricos

- **Arquivo e regra:** `01-query-model.md`, `NO_COERCION`.
- **Problema:** não diz se `1` e `1.0` são iguais nem se `$bigint` e número JSON são o mesmo tipo.
- **Interpretação:** `1` e `1.0` são o mesmo número; `$bigint` e número são tipos diferentes e nunca se igualam nem se ordenam entre si (decisão do coordenador). `NaN` é igual a `NaN` e `-0` é igual a `0` (SameValueZero).
- **Proposta:** acrescentar à regra `NO_COERCION` a lista de tipos de comparação.
- **Status:** resolvido pela spec em 2026-11-27 (`EQUALITY_VALUES`: números pelo valor, tipos diferentes nunca iguais). Sem mudança de comportamento.

## S05 Ordem de strings

- **Arquivo e regra:** `01-query-model.md`, `OPS_CORE` (`gt`, `gte`, `lt`, `lte`).
- **Problema:** a ordem de strings não é definida; fontes usam collations diferentes.
- **Interpretação:** ordem de ponto de código Unicode (igual à comparação binária UTF-8 do MongoDB e à collation `"C"` do PostgreSQL).
- **Proposta:** fixar a ordem de ponto de código.
- **Status:** resolvido pela spec em 2026-11-27 (`ORDER_STRINGS`: ordem de ponto de código, `"C"` no PostgreSQL, binária no MongoDB). Sem mudança de comportamento.

## S06 Faixas com operandos não ordenáveis

- **Arquivo e regra:** `01-query-model.md`, `NO_COERCION`, `NULL_RANGE`.
- **Problema:** não diz o que fazer com `gt true`, `gt null`, `gt [1]` ou `gt { }`.
- **Interpretação:** erro (D12). Só número, string, `bigint`, data e alguns Temporal são ordenáveis.
- **Proposta:** listar os tipos ordenáveis.
- **Status:** resolvido pela spec em 2026-11-27 (`ORDER_TYPES`: lista dos tipos ordenáveis; `null`, booleanos, arrays e objetos falham). O código de erro passou de `NO_COERCION` para `ORDER_TYPES` (categoria `operand`); `$numberDecimal`, `$zoneddatetime` e `$duration` passaram a ser ordenáveis (D38, S29).

## S07 Escape em `like`

- **Arquivo e regra:** `01-query-model.md`, `OPS_CORE` (`like`); `03-sql-syntax.md`.
- **Problema:** não há forma de procurar `%` ou `_` literais.
- **Interpretação:** `%` e `_` são sempre curingas (decisão do coordenador).
- **Proposta:** definir um escape (por exemplo `\`) ou uma cláusula `ESCAPE` na gramática.
- **Status:** resolvido pela spec em 2026-11-27 (`LIKE_ESCAPE`: `\` antes de `%`, `_` ou `\` é literal; outro caso faz o filtro falhar). O construtor valida o padrão (`LIKE_ESCAPE`, categoria `operand`); o avaliador casa por fichas; PostgreSQL usa `ESCAPE E'\\'`; MongoDB escapa o literal na regex; Notion continua sem `like` (o `contains` não tem semântica exata documentada, S16).

## S08 Objetos mistos em valores da query string

- **Arquivo e regra:** `04-query-string.md`, `QS_VALUE_ORDER`; `02-json-syntax.md`, `JSON_OPERATOR_OBJECT`.
- **Problema:** um valor JSON válido que é objeto misto (`{"@gt": 1, "x": 2}`) "parseia com sucesso" como JSON, mas é rejeitado pela sintaxe JSON; não está dito se cai para a cauda SQL ou para texto.
- **Interpretação:** falha; nunca cai para texto literal (decisão do coordenador). O mesmo vale para operador desconhecido e ECSON inválido dentro de JSON válido.
- **Proposta:** dizer que a forma (1) vale assim que o texto é JSON, e erros posteriores falham.
- **Status:** resolvido pela spec em 2026-11-27 (`QS_VALUE_COMMITTED`: valor que parseia como JSON ou cauda SQL nunca cai para a forma seguinte). Sem mudança de comportamento; vetores citam a regra.

## S09 Coleções vazias

- **Arquivo e regra:** `02-json-syntax.md`, `JSON_FILTER`, `JSON_OPERATOR_OBJECT`; `01-query-model.md` (`@all`).
- **Problema:** não define `@and: []`, `@or: []`, `@nor: []`, `{ "f": {} }` nem `@all: []`.
- **Interpretação:** arrays lógicos vazios são erro (como no MongoDB); `{ "f": {} }` é `eq` com objeto vazio (forma "qualquer outro valor"); `@all: []` é erro (o MongoDB não casa nada, a leitura literal casaria todo array). O filtro `{}` casa tudo.
- **Proposta:** definir explicitamente.
- **Status:** resolvido pela spec em 2026-11-27 (`JSON_EMPTY_LISTS`: `@and`, `@or`, `@nor`, `@in`, `@nin` e `@all` com array vazio falham; `{}` casa tudo). Mudanças: o código de erro passou a ser `JSON_EMPTY_LISTS` (antes `JSON_FILTER` e `OPS_SETS`) e `@in: []`/`@nin: []` passaram a falhar na sintaxe JSON (e na query string). No modelo, `in []` e `nin []` continuam válidos (o modelo não é sintaxe JSON).

## S10 Espaço em branco na sintaxe SQL

- **Arquivo e regra:** `03-sql-syntax.md`, `SQL_PARSE`, `SQL_REJECT`.
- **Problema:** "WSP" na RFC 5234 é só espaço e tabulação; quebras de linha num `@q` digitado em várias linhas seriam rejeitadas. A gramática também não diz se palavras-chave precisam de separação (`a=1ORb=2`).
- **Interpretação:** só espaço e tabulação; palavras-chave precisam de fronteira (D17).
- **Proposta:** definir o espaço permitido (talvez incluir CR e LF) e a fronteira das palavras-chave.
- **Status:** resolvido pela spec em 2026-11-27 (seção 3.1: espaço inclui CR e LF; palavras-chave precisam de fronteira). Mudança: CR e LF passaram a ser aceitos entre tokens.

## S11 Comparações com `NULL` na sintaxe SQL

- **Arquivo e regra:** `03-sql-syntax.md`, tabela 3.2.
- **Problema:** `literal` inclui `NULL`, então `f = NULL` e `f > NULL` são gramaticais, mas a tabela só mapeia `IS NULL`.
- **Interpretação:** `= NULL` é `eq null`, `!=`/`<>` `NULL` é `ne null`; faixa com `NULL` é erro (S06).
- **Proposta:** mapear ou proibir na gramática.
- **Status:** resolvido pela spec em 2026-11-27 (tabela 3.2: `= NULL` é `eq null`, `!=`/`<>` `NULL` é `ne null`, faixa com `NULL` é inválida por `ORDER_TYPES`). Só o código de erro da faixa mudou (S06).

## S12 Literal tipado inválido na query string

- **Arquivo e regra:** `04-query-string.md`, `QS_VALUE_ORDER`; `03-sql-syntax.md`, `SQL_TYPED_LITERALS`.
- **Problema:** `?d=>= TIMESTAMP 'ontem'` casa a gramática, mas o valor não é RFC 3339.
- **Interpretação:** falha (não cai para string literal).
- **Proposta:** dizer que validar o literal faz parte do parse.
- **Status:** resolvido pela spec em 2026-11-27 (`SQL_TYPED_LITERALS`: valor inválido faz o filtro falhar; `QS_VALUE_COMMITTED`). Sem mudança de comportamento.

## S13 Sem regra para o tipo `$undefined` e outros tipos ECSON como valor de campo

- **Arquivo e regra:** `01-query-model.md`, `NULL_EQ`, `NULL_EXISTS`.
- **Problema:** um campo com valor `undefined` (ECSON `$undefined`) está presente ou ausente?
- **Interpretação:** presente, com tipo próprio (não é igual a `null`).
- **Proposta:** dizer na seção 1.3.
- **Status:** resolvido pela spec em 2026-11-27 (`NULL_UNDEFINED`: campo `undefined` é ausente). Mudança: o avaliador trata `undefined` como ausente (antes, presente com tipo próprio); o PostgreSQL lê `{"$undefined": true}` guardado no `jsonb` como ausente (`NULLIF`); no MongoDB vale a suposição de que o driver omite `undefined` (D39). Ver S30.

## S14 MongoDB compara tipos numéricos diferentes

- **Arquivo e regra:** `01-query-model.md`, `NO_COERCION`, nota "For providers".
- **Problema:** o MongoDB compara int32, int64, double e Decimal128 como uma só família; um campo que mistura número ECSON e `$bigint` ou `$numberDecimal` casaria entre tipos.
- **Interpretação:** o tradutor emite comparações nativas e documenta a suposição de que cada campo guarda um só tipo numérico ECSON. Um guarda com `$type` não é exato em arrays (o tipo e o valor podem vir de elementos diferentes).
- **Proposta:** a nota "For providers" pode citar essa diferença.
- **Status:** resolvido pela spec em 2026-11-27 (nota "For providers" da seção 1.3 cita a família numérica do MongoDB e manda documentar a suposição ou conferir o tipo). Sem mudança: o tradutor documenta a suposição.

## S15 MongoDB compara documentos pela ordem das chaves

- **Arquivo e regra:** S03 e nota "For providers".
- **Problema:** `{ p: { $eq: { a: 1, b: 2 } } }` não casa `{ b: 2, a: 1 }` no MongoDB.
- **Interpretação:** operando com objeto de mais de uma chave falha no tradutor MongoDB.
- **Proposta:** citar na nota "For providers".
- **Status:** resolvido pela spec em 2026-11-27 (nota "For providers": quem não compara objetos sem ordem de chaves falha com objeto de mais de uma chave). Sem mudança.

## S16 Semântica do Notion não documentada

- **Arquivo e regra:** nota "For providers" da seção 1.3.
- **Problema:** a documentação oficial do Notion não diz: se `equals`, `contains` etc. de texto diferenciam maiúsculas; se `does_not_equal` inclui propriedades vazias; como uma data sem hora se compara com uma propriedade com hora; e (relato de terceiros) uma string vazia faz o Notion ignorar a condição. Sem cabeçalho beta, `status` `equals` também casa nome de grupo.
- **Interpretação:** complementos sempre somam `is_empty` explicitamente (o teste de modelo do tradutor confere o resultado com as duas leituras de `does_not_*` em propriedade vazia, casando ou não); string vazia em texto, `select`, `status` e `multi_select` falha; `like` não é suportado; propriedade `date` é tratada como só de data (operando `$plaindate`); o limite de 100 itens por composto citado no esquema da API (resumo não confirmado) não é verificado pelo tradutor; `equals` de texto é tratado como exato (suposição a confirmar com a API real); o provider deve enviar `Notion-Beta: status-group-filters-2026-10-06` para `status` exato.
- **Proposta:** registrar na nota "For providers" e confirmar com testes na API real.
- **Status:** resolvido pela spec em 2026-11-27 (nota "For providers": somar propriedades vazias aos complementos e falhar no que não se traduz com exatidão). Sem mudança.

## S17 Expressões regulares nas fontes

- **Arquivo e regra:** `01-query-model.md`, `OPS_SETS` (Regex).
- **Problema:** o conjunto Regex exige expressões ECMAScript; MongoDB usa PCRE, PostgreSQL usa POSIX ARE e o Notion não tem regex. Não há equivalência exata.
- **Interpretação:** nenhum tradutor suporta `@regex` (falha com `OPS_UNSUPPORTED_FAIL`); só o avaliador em memória.
- **Proposta:** definir um subconjunto portátil de regex, se desejado.
- **Status:** resolvido pela spec em 2026-11-27 (`REGEX_DIALECT`, seção 1.5.3: o avaliador usa ECMAScript; o tradutor passa o padrão sem tradução, como valor ligado, e o dialeto da fonte vale; falha sem regex ou com flag inexprimível). Mudança: MongoDB (`$regex` com o padrão e as opções `i`, `m`, `s`) e PostgreSQL (`~` ou `~*`, padrão como parâmetro) passaram a suportar o conjunto Regex; Notion continua falhando (`OPS_UNSUPPORTED_FAIL`). Ver S33.

## S18 `@all` e `@size` fora de arrays

- **Arquivo e regra:** `01-query-model.md`, tabela de conjuntos opcionais.
- **Problema:** não diz o que acontece com campo que não é array (o MongoDB trata `$all: [x]` como `eq x` num escalar) nem se `@size` olha arrays aninhados.
- **Interpretação:** só casam quando o valor do campo é array; não olham elementos aninhados.
- **Proposta:** dizer na tabela.
- **Status:** resolvido pela spec em 2026-11-27 (`ARRAY_SET_ARRAYS_ONLY`; tabela 1.5: `@size` não conta aninhados). Sem mudança; vale também para `@elemMatch`.

## S19 Parâmetro `@` desconhecido

- **Arquivo e regra:** `04-query-string.md`, `QS_CONTROL_UNKNOWN`.
- **Problema:** a biblioteca não sabe qual protocolo a usa.
- **Interpretação:** o parser devolve todos os parâmetros `@` com a marca `known`; o modo estrito falha (decisão do coordenador).
- **Proposta:** nenhuma; registro do comportamento.

## S20 Complexidade de expressões regulares

- **Arquivo e regra:** `05-security.md`, `SEC_LIMITS`.
- **Problema:** "complexidade" não é definida.
- **Interpretação:** limite opcional pelo tamanho do `source`.
- **Proposta:** sugerir métricas (tamanho, quantificadores aninhados).
- **Status:** resolvido pela spec em 2026-11-27 (`SEC_LIMITS` dá tamanho do padrão e quantificadores aninhados como exemplos, sem obrigação). Sem mudança: o limite opcional continua pelo tamanho do `source`.

## S21 Substitutos UTF-16 isolados em caminhos e strings

- **Arquivo e regra:** `01-query-model.md`, `PATH_DOT_NOTATION`; `03-sql-syntax.md`, gramática de string e de identificador entre aspas.
- **Problema:** as faixas do ABNF (`%x2F-10FFFF`, `%x23-10FFFF`) incluem literalmente U+D800 a U+DFFF, que não são valores escalares Unicode e não podem ser codificados em UTF-8. A gramática também não diz que um ponto final (`"a."`) abre um segmento vazio, que a regra `segment` não admite.
- **Interpretação:** substitutos UTF-16 isolados são rejeitados (`PATH_DOT_NOTATION`, categoria `syntax`), porque não são valores escalares Unicode. Um ponto final (`"a."`) é um segmento vazio e é rejeitado pela mesma regra.
- **Proposta:** dizer "Unicode scalar values" na gramática (faixas `%x20-D7FF / %xE000-10FFFF`) e acrescentar um exemplo de ponto final.
- **Status:** resolvido pela spec em 2026-11-27 (gramáticas das seções 1.2 e 3.1 com valores escalares Unicode; exemplo `address.` inválido). Sem mudança de comportamento.

## S22 `in` com `null` na lista

- **Arquivo e regra:** `01-query-model.md`, `OPS_CORE` (`in`, `nin`), `NULL_EQ`, `NULL_NE`.
- **Problema:** `in` "casa quando o valor do campo é igual a um dos valores da lista", mas não está dito se `in [null]` segue `NULL_EQ` (casa campo ausente) como `eq null`. D11 só lista `eq null` como exceção.
- **Interpretação:** `in [v1, ..., vn]` é a disjunção de `eq v1`, ..., `eq vn`; com `null` na lista, casa também campo ausente e caminho sem candidatos (igual ao MongoDB `$in: [null]`). `nin` continua sendo o complemento exato de `in`.
- **Proposta:** dizer na tabela da seção 1.4 que `in` equivale a `or` de `eq` sobre a lista.
- **Status:** resolvido pela spec em 2026-11-27 (tabela 1.4: `in [a, b]` equivale a `eq a` ou `eq b`; `nin` é o complemento exato). Sem mudança.

## S23 Geometrias GeoJSON vazias, `bbox` e membros estrangeiros

- **Arquivo e regra:** `01-query-model.md`, `GEO_GEOJSON`.
- **Problema:** a RFC 7946 admite arrays de coordenadas vazios (geometria "nula", seção 3.1), `GeometryCollection` sem geometrias, o membro `bbox` e membros estrangeiros. A spec não diz se operandos assim são aceitos, nem como tradutores tratam membros que a fonte não conhece.
- **Interpretação:** erro `GEO_GEOJSON`: coordenadas e `geometries` precisam ter ao menos um elemento; o objeto de geometria só pode ter `type` e `coordinates` (ou `geometries`); `bbox` e membros estrangeiros são rejeitados. A ordem de giro dos anéis não é verificada (a RFC pede que parsers não rejeitem).
- **Proposta:** definir o subconjunto de GeoJSON aceito como operando.
- **Status:** resolvido pela spec em 2026-11-27 (`GEO_GEOJSON_MEMBERS`: `bbox` e membros estrangeiros são aceitos e ignorados; coordenadas vazias e `GeometryCollection` sem geometrias falham). Mudança: o núcleo deixou de rejeitar `bbox` e membros estrangeiros (mantidos no operando, nunca lidos).

## S24 `NOT` repetido na sintaxe SQL

- **Arquivo e regra:** `03-sql-syntax.md`, gramática 3.1 (`not-expr`), `SQL_REJECT`.
- **Problema:** `not-expr = [ "NOT" ] primary` admite um único `NOT`, e `primary` não é `not-expr`; logo `NOT NOT a = 1` não casa a gramática, embora quem conhece SQL espere que case. A tabela 3.2 só diz que `NOT` vira `not`.
- **Interpretação:** a gramática vale ao pé da letra: `NOT NOT a = 1` é `SQL_REJECT`; `NOT (NOT a = 1)` é aceito.
- **Proposta:** decidir entre `not-expr = "NOT" not-expr / primary` (cadeias de `NOT`, que então contam para o limite de profundidade) e deixar a regra como está, com um exemplo.
- **Status:** resolvido pela spec em 2026-11-27 (`not-expr = "NOT" not-expr / primary`). Mudança: `NOT NOT a = 1` é aceito; cada `NOT` conta para o teto embutido de profundidade (D20).

## S25 Igualdade de decimais (`$numberDecimal`)

- **Arquivo e regra:** `01-query-model.md`, `OPS_CORE` (`eq`, `ne`, `in`, `nin`, faixas), `NO_COERCION`; tipos do ECSON (etiqueta BSON `$numberDecimal`).
- **Problema:** a spec não define a igualdade de valores `$numberDecimal`. O PostgreSQL compara `numeric` por valor (`1.0 = 1.00`), enquanto o avaliador do núcleo trata a etiqueta como valor desconhecido e compara o texto bruto (`"1.0"` difere de `"1.00"`). Faixas (`gt`, `lt`, ...) com operando decimal também não estão definidas: o núcleo não ordena etiquetas desconhecidas.
- **Interpretação:** o tradutor PostgreSQL usa igualdade numérica em colunas mapeadas como `decimal`; o núcleo rejeita faixas com operando decimal (não ordenável, `NO_COERCION`). A diferença com o avaliador (texto bruto) fica registrada como divergência conhecida (D26).
- **Proposta:** definir a comparação de decimais por valor na spec (igualdade e ordem numéricas, `1.0 = 1.00`) e fazer o avaliador do núcleo segui-la.
- **Status:** resolvido pela spec em 2026-11-27 (`EQUALITY_DECIMAL`: igualdade e ordem por valor numérico, só entre decimais). Mudança: o avaliador compara `$numberDecimal` por valor (tipo `decimal`, D38), em igualdade e faixas; operando com texto que não é Decimal128 exato falha com `JSON_OPERANDS_ECSON`; o PostgreSQL traduz faixas em coluna `decimal`; a divergência de D26 acabou.

## S26 Operando de modelo montado à mão fora do modelo do ECSON
- **Arquivo e regra:** `02-json-syntax.md`, `JSON_OPERANDS_ECSON`; ECSON `5.5` (`OUT_OF_MODEL_JSON`, `OUT_OF_MODEL_REPORT`).
- **Problema:** a regra exige que operandos sejam valores ECSON decodificados, o que cobre a sintaxe JSON (entrada de cliente). Para modelo montado em código, a spec não diz o que acontece com um operando que o ECSON ainda aceita escrever, mas só com perda: desde o ECSON `c94d306`, `encode` trata função, instância de classe sem tag e símbolo como `JSON.stringify` (função vira `null`, `{ a: fn }` vira `{}`) em vez de falhar. Serializar o modelo (`toModelJson`) trocaria o operando por outro em silêncio (`eq null` casa ausentes, NULL_EQ).
- **Interpretação:** `toModelJson` com o codec padrão falha com `JSON_OPERANDS_ECSON` (categoria `operand`) em qualquer valor fora do modelo (D34). Com um codec do chamador vale a política dele.
- **Proposta:** a spec do UnQuery declarar que valor de operando fora do modelo do ECSON é erro `JSON_OPERANDS_ECSON` também na serialização do modelo, não só na leitura.
- **Status:** resolvido pela spec em 2026-11-27 (`02-json-syntax.md`, nova regra `JSON_OPERANDS_IN_MODEL`: operando que o ECSON serializaria com perda faz o filtro falhar na avaliação, na tradução e na conversão para outra representação, como a forma JSON do modelo; nunca vira `null` nem é omitido). O código de erro passou de `JSON_OPERANDS_ECSON` para `JSON_OPERANDS_IN_MODEL` (categoria `operand`, D35). Mudanças: `checkCondition`, chamado pelo avaliador e pelos três tradutores, confere o operando no modelo central do ECSON antes das regras do operador (antes, a avaliação comparava uma função por identidade e os tradutores falhavam com `NO_COERCION`); `toModelJson` falha também com codec do chamador, que deixou de seguir a política do `JSON.stringify` (tipos e classes registrados nele contam como parte do modelo). `condition()` continua sem conferir, para não recusar tipos de extensão vindos do codec de um analisador. Vetores: `conformance/vectors/{core,mongodb,postgres,notion}/operands-in-model.json` (62 casos), com as operações novas `evaluateModel`, `toModelJson` e `translate*Model` e as descrições `host` e `toJSON` do formato comum.

## S27 Desembrulho de array depois de um índice

- **Arquivo e regra:** `01-query-model.md`, `PATH_ARRAYS`, `PATH_INDEX`.
- **Problema:** `PATH_ARRAYS` desembrulha quando "um segmento resolve para um array e não tem índice". Em `a[0].b`, se `a[0]` é ele mesmo um array, não está dito se `b` é procurado nos elementos de `a[0]`.
- **Interpretação:** não: o segmento `a[0]` tem índice, então o elemento é usado como está; um array ali não tem o campo `b` (ausente). Um índice seguido de outro índice (`m[1][0]`) seleciona dentro do array. No fim do caminho, `PATH_ARRAY_VALUE` vale normalmente (`a[0]` `eq 1` casa `{ "a": [[1, 2]] }`).
- **Proposta:** dizer em `PATH_ARRAYS` que o desembrulho só acontece no segmento sem índice, nunca depois de um índice.
- **Status:** resolvido pela spec em 2026-11-27 (`9f20f67`, `PATH_ARRAYS`: um segmento com índice usa o elemento como está). Sem mudança de comportamento; vetores citam `PATH_ARRAYS`.

## S28 Tamanho do índice

- **Arquivo e regra:** `01-query-model.md`, gramática `index`.
- **Problema:** a gramática não limita os dígitos de `[n]`.
- **Interpretação:** índice acima de 2^53 - 1 falha com `PATH_DOT_NOTATION` (não seria representado com exatidão).
- **Proposta:** nenhuma; registro.

## S29 Faixas com `Duration`, `ZonedDateTime` e `NaN`

- **Arquivo e regra:** `01-query-model.md`, `ORDER_TYPES`.
- **Problema:** `ORDER_TYPES` lista `$duration` e `$zoneddatetime` como ordenáveis, mas não diz a ordem. `Temporal.Duration.compare` falha sem data de referência quando há anos, meses ou semanas (não têm duração fixa). A regra também lista tipos, não valores: `NaN` (número ou decimal) e data inválida não têm lugar numa ordem.
- **Interpretação:** `ZonedDateTime` se ordena pelo instante (data, hora e deslocamento do texto; fuso e calendário não mudam a ordem; a igualdade continua exigindo o mesmo fuso e calendário). `Duration` se ordena pela duração, com dia de 24 horas (como `Temporal.Duration.compare` sem `relativeTo`); uma duração com anos, meses ou semanas não é ordenável e falha com `ORDER_TYPES` como operando (e não casa como valor). `NaN` e data inválida como operando de faixa falham com `ORDER_TYPES`. Os tradutores não têm coluna nem forma para `ZonedDateTime` e `Duration` e falham com `NO_COERCION`.
- **Proposta:** dizer a ordem de `$duration` (sem unidades de calendário ou com data de referência) e de `$zoneddatetime`, e se `NaN` é operando válido.
- **Status:** resolvido pela spec em 2026-11-27 (`9f20f67`, regra nova `ORDER_TEMPORAL`). Sem mudança de comportamento; vetores citam `ORDER_TEMPORAL` e a falha continua com `ORDER_TYPES`, como a regra pede.

## S30 `undefined` como operando e como elemento

- **Arquivo e regra:** `01-query-model.md`, `NULL_UNDEFINED`, `NULL_EQ`.
- **Problema:** `NULL_UNDEFINED` trata o valor de campo `undefined` como ausente, mas não diz o que fazem `eq` com operando `undefined` nem um elemento `undefined` dentro de um array (o JSON puro o escreve como `null`).
- **Interpretação:** `eq undefined` é "o campo está ausente" (casa quando nenhum candidato está presente, ou quando um array guarda `undefined`), e `ne undefined` é o complemento; `in` com `undefined` na lista segue o mesmo. Um elemento `undefined` num array conta como `null` para `eq null` (mesmo resultado em ECSON e em JSON puro). Os tradutores falham com `NO_COERCION` para operando `undefined` (não têm forma guardada).
- **Proposta:** dizer na seção 1.3 o que vale para o operando e para elementos.
- **Status:** resolvido pela spec em 2026-11-27 (`9f20f67`, regra nova `NULL_UNDEFINED_OPERAND`). Sem mudança de comportamento; vetores citam a regra. Revisto em 2026-11-30 (`NULL_UNDEFINED_IN_OPERAND`, `NULL_UNDEFINED_ELEMENT`): `undefined` dentro de operando faz o filtro falhar, exceto como elemento da lista de `in`/`nin`, e `eq undefined` não casa mais array que guarda `undefined`; ver D42 e S35 a S37.

## S31 `PATH_ARRAY_EMPTY` e complementos

- **Arquivo e regra:** `01-query-model.md`, `PATH_ARRAY_EMPTY`, `NULL_NE`.
- **Problema:** `PATH_ARRAY_EMPTY` diz que, num caminho que passa por array vazio, só `@exists false` e `@eq null` casam e "outras condições não casam"; `NULL_NE` manda `ne` casar onde `eq` não casa.
- **Interpretação:** complementos (`ne`, `nin`, `not`, `nor`) seguem `NULL_NE`: `a.b` `ne 1` casa `{ "a": [] }`. "Outras condições" são as positivas (`eq` não nulo, faixas, `like`, `in` sem `null`, `exists true`, conjuntos).
- **Proposta:** dizer "other conditions, except complements, MUST NOT match".
- **Status:** resolvido pela spec em 2026-11-27 (`9f20f67`, `PATH_ARRAY_EMPTY`: complementos seguem `NULL_NE`). Sem mudança de comportamento.

## S32 Formas do operando de `@elemMatch`

- **Arquivo e regra:** `01-query-model.md`, `ELEM_MATCH`.
- **Problema:** a regra decide a forma pelas chaves (todas com `@`: condições sobre o elemento; senão, filtro). Não diz o que fazer com `@and`, `@or` e `@nor` numa operação só com chaves `@`, com o operando `{}`, nem com um elemento que é ele mesmo array na forma de documento.
- **Interpretação:** só chaves `@` é a forma de valor, um objeto de operadores como os de campo: `@not` vale, e `@and`, `@or`, `@nor` falham com `OPS_UNSUPPORTED_FAIL` (para combinar, usa-se a forma de documento com uma chave de campo). `{}` é a forma de valor sem condições: casa todo array não vazio. Na forma de documento, um elemento que não é objeto (escalar, `null` ou array) não tem campos: todos os caminhos são ausentes e o array não é desembrulhado. Operando que não é objeto falha com `ELEM_MATCH` (categoria `syntax`).
- **Proposta:** dizer na seção 1.5.2.
- **Status:** resolvido pela spec em 2026-11-27 (`9f20f67`, regra nova `ELEM_MATCH_FORMS`). Mudança: `@and`, `@or` e `@nor` na forma de valor (também dentro de `@not`) e operando que não é objeto falham com o código `ELEM_MATCH_FORMS` (categoria `syntax`; antes `OPS_UNSUPPORTED_FAIL` e `ELEM_MATCH`); operando de modelo que não é filtro também (categoria `operand`).

## S33 Flags de regex sem efeito no casamento

- **Arquivo e regra:** `01-query-model.md`, `REGEX_DIALECT`.
- **Problema:** a regra manda falhar quando a fonte "não expressa uma flag". As flags `g`, `y` e `d` do ECMAScript não mudam se uma string casa num teste isolado (o avaliador já as ignora, D14).
- **Interpretação:** os tradutores ignoram `d`, `g` e `y`; MongoDB traduz `i`, `m` e `s` para as opções do `$regex` e falha com `u` e `v`; PostgreSQL traduz `i` para `~*` e falha com `m`, `s`, `u` e `v` (o `~` não tem opções sem mudar o padrão). Falha: `REGEX_DIALECT`, categoria `translation`. Um padrão inválido no dialeto da fonte só falha na fonte, ao executar.
- **Proposta:** dizer quais flags importam.
- **Status:** resolvido pela spec em 2026-11-27 (`9f20f67`, `REGEX_DIALECT`: `d`, `g` e `y` são ignoradas). Sem mudança de comportamento; vetores novos no MongoDB e no PostgreSQL. Revisto em 2026-11-30 (`REGEX_FLAGS`): `y` prende o casamento ao início da string, e MongoDB e PostgreSQL falham com ela (`REGEX_UNSUPPORTED_FAIL`); ver D42.

## S34 `Decimal128` do `@ecson/bson` como operando

- **Arquivo e regra:** `01-query-model.md`, `EQUALITY_DECIMAL`; `02-json-syntax.md`, `JSON_OPERANDS_IN_MODEL`.
- **Problema:** com o codec do `@ecson/bson` no analisador (`ParseOptions.ecson`), `{"$numberDecimal": "1.0"}` vira uma instância de `Decimal128`. O avaliador e os tradutores conferem o operando no modelo central do ECSON (D35), onde essa instância é objeto de classe sem etiqueta, então o filtro falha com `JSON_OPERANDS_IN_MODEL`. Só a etiqueta desconhecida do codec padrão chega ao tipo `decimal` (D38).
- **Interpretação:** fica como está (decisão do coordenador): decimais funcionam com o codec padrão; com o codec do `@ecson/bson`, falham de forma explícita, nunca em silêncio.
- **Proposta:** decidir como implementações sem codec reconhecem tipos de extensão oficiais (por exemplo, o núcleo conhecer `Decimal128` do `@ecson/bson`, ou avaliador e tradutores aceitarem um codec).

## S35 `eq undefined` num caminho que atravessa array

- **Arquivo e regra:** `01-query-model.md`, `NULL_UNDEFINED_OPERAND`, `PATH_ARRAYS`.
- **Problema:** `eq undefined` "MUST match exactly the documents where the field is missing", e `PATH_ARRAYS` diz que a condição casa se casar o valor achado em pelo menos um elemento. Em `{ "items": [{ "price": 1 }, {}] }`, `items.price` com `eq undefined` casa pelo segundo elemento (`PATH_ARRAYS`) ou não casa, porque o campo existe no primeiro?
- **Interpretação:** fica como estava (S30): `eq undefined` casa só quando nenhum candidato está presente (o exemplo dá `false`), enquanto `eq null` dá `true`. Só o avaliador decide; MongoDB e PostgreSQL falham com `NO_COERCION` para operando `undefined`.
- **Proposta:** dizer se `eq undefined` segue `PATH_ARRAYS` (como `eq null`) ou vale para o caminho inteiro.
- **Status:** resolvido pela spec em 2026-11-30 (`37a7626`, `NULL_UNDEFINED_OPERAND`: segue `PATH_ARRAYS`, como `eq null`). Mudança: o avaliador casa quando falta o campo em pelo menos um elemento (ou o caminho passa por array vazio); o PostgreSQL traduz `eq undefined` (antes `NO_COERCION`); o MongoDB traduz caminho de um segmento para `$exists: false` e falha em caminho mais longo (`PROVIDER_EXACT_OR_FAIL`). Ver D45.

## S36 `undefined` dentro de `Set` ou `Map` de operando

- **Arquivo e regra:** `01-query-model.md`, `NULL_UNDEFINED_IN_OPERAND`.
- **Problema:** a regra fala de "array or object operand". Um `$set` ou `$map` com `undefined` dentro não é array nem objeto simples.
- **Interpretação:** só arrays e objetos simples (em qualquer profundidade, um dentro do outro) são conferidos; `new Set([undefined])` continua valendo e é comparado como está.
- **Proposta:** dizer se `$set` e `$map` contam como "array or object operand".
- **Status:** resolvido pela spec em 2026-11-30 (`37a7626`, `NULL_UNDEFINED_IN_OPERAND` vale para `$set` e `$map`). Mudança: `undefined` dentro de `Set` ou como chave ou valor de `Map` de operando faz o filtro falhar. Ver D45.

## S37 Membro `undefined` dentro de valor comparado

- **Arquivo e regra:** `01-query-model.md`, `NULL_UNDEFINED`, `NULL_UNDEFINED_ELEMENT`, `EQUALITY_VALUES`.
- **Problema:** `NULL_UNDEFINED` fala de "a field whose value is `undefined`"; não diz se um membro `undefined` dentro de um objeto do documento conta como ausente quando o objeto inteiro é comparado com `eq`. `{ "a": { "b": 1, "c": undefined } }` com `a` `eq { "b": 1 }`: o JSON puro escreveria `{ "b": 1 }` e casaria.
- **Interpretação:** conta como ausente (mesmo resultado em ECSON e em JSON puro, como diz o Rationale): a igualdade de objetos ignora membros `undefined`, no avaliador e no PostgreSQL. Elemento `undefined` é `null` (`NULL_UNDEFINED_ELEMENT`) também dentro de arrays aninhados.
- **Proposta:** estender `NULL_UNDEFINED` a membros de valores comparados, ou dizer o contrário.
- **Status:** resolvido pela spec em 2026-11-30 (`37a7626`, `EQUALITY_VALUES`: membro `undefined` conta como ausente). Já implementado (D42); sem mudança.

## S38 O que é "empty coordinates" em `GEO_GEOJSON_EMPTY`

- **Arquivo e regra:** `01-query-model.md`, `GEO_GEOJSON_EMPTY`.
- **Problema:** `{ "type": "Polygon", "coordinates": [[]] }` tem um anel vazio, mas `coordinates` não é vazio.
- **Interpretação:** `GEO_GEOJSON_EMPTY` vale quando `coordinates` é `[]` ou quando a `GeometryCollection` não tem geometrias (ou tem uma geometria vazia); `[[]]` é GeoJSON inválido (o anel precisa de 4 posições) e falha com `GEO_GEOJSON`.
- **Proposta:** dizer se partes vazias (anel, linha) também contam como geometria vazia.
- **Status:** resolvido pela spec em 2026-11-30 (`37a7626`, `GEO_GEOJSON_EMPTY`: só `coordinates` vazio; linha com menos de 2 posições e anel com menos de 4 são `GEO_GEOJSON`). Já implementado (D43); sem mudança.
