# Cobertura da conformidade

Gerado por `bun run coverage`; não editar à mão. Células por alvo: casos executáveis (casos pulados).

Regras: 83. Cobertas: 74. Só pulados: 0. Sem vetor: 0. Não testáveis: 5. Opcionais não suportadas: 4.

| Regra | Requisito | Seção | Status | Executáveis | Pulados | core | mongodb | postgres | notion |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| MODEL_TRANSLATE | MUST | 01-query-model.md | not testable | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_DOT_NOTATION | MUST | 01-query-model.md | covered | 45 | 0 | 32 (0) | 3 (0) | 0 (0) | 10 (0) |
| PATH_RESERVED_START | MUST NOT | 01-query-model.md | covered | 6 | 0 | 6 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_INDEX | MUST | 01-query-model.md | covered | 104 | 0 | 70 (0) | 6 (0) | 24 (0) | 4 (0) |
| PATH_NUMERIC_SEGMENT | MUST | 01-query-model.md | covered | 17 | 0 | 14 (0) | 2 (0) | 1 (0) | 0 (0) |
| PATH_ARRAYS | MUST | 01-query-model.md | covered | 29 | 0 | 18 (0) | 4 (0) | 7 (0) | 0 (0) |
| PATH_ARRAY_NESTED | MUST | 01-query-model.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_INDEX_AS_IS | MUST | 01-query-model.md | covered | 2 | 0 | 2 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_ARRAY_VALUE | MUST | 01-query-model.md | covered | 10 | 0 | 10 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_ARRAY_COMPLEMENTS | MUST | 01-query-model.md | covered | 8 | 0 | 8 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_ARRAY_EMPTY | MUST | 01-query-model.md | covered | 11 | 0 | 11 (0) | 0 (0) | 0 (0) | 0 (0) |
| PATH_ARRAY_CONDITIONS | MUST | 01-query-model.md | covered | 8 | 0 | 5 (0) | 2 (0) | 1 (0) | 0 (0) |
| NULL_EQ | MUST | 01-query-model.md | covered | 40 | 0 | 13 (0) | 4 (0) | 6 (0) | 17 (0) |
| NULL_EXISTS | MUST | 01-query-model.md | covered | 27 | 0 | 9 (0) | 2 (0) | 4 (0) | 12 (0) |
| NULL_UNDEFINED | MUST | 01-query-model.md | covered | 17 | 0 | 15 (0) | 0 (0) | 2 (0) | 0 (0) |
| NULL_UNDEFINED_OPERAND | MUST | 01-query-model.md | covered | 29 | 0 | 20 (0) | 5 (0) | 4 (0) | 0 (0) |
| NULL_UNDEFINED_IN_OPERAND | MUST | 01-query-model.md | covered | 16 | 0 | 15 (0) | 1 (0) | 0 (0) | 0 (0) |
| NULL_UNDEFINED_ELEMENT | MUST | 01-query-model.md | covered | 10 | 0 | 10 (0) | 0 (0) | 0 (0) | 0 (0) |
| NULL_NE | MUST | 01-query-model.md | covered | 48 | 0 | 17 (0) | 5 (0) | 7 (0) | 19 (0) |
| NULL_RANGE | MUST | 01-query-model.md | covered | 34 | 0 | 8 (0) | 3 (0) | 10 (0) | 13 (0) |
| NO_COERCION | MUST | 01-query-model.md | covered | 117 | 0 | 22 (0) | 31 (0) | 18 (0) | 46 (0) |
| PROVIDER_EXACT_OR_FAIL | MUST | 01-query-model.md | covered | 6 | 0 | 0 (0) | 4 (0) | 0 (0) | 2 (0) |
| EQUALITY_VALUES | MUST | 01-query-model.md | covered | 25 | 0 | 22 (0) | 2 (0) | 1 (0) | 0 (0) |
| EQUALITY_NUMBERS | MUST | 01-query-model.md | covered | 6 | 0 | 6 (0) | 0 (0) | 0 (0) | 0 (0) |
| EQUALITY_ZONED | MUST | 01-query-model.md | covered | 4 | 0 | 4 (0) | 0 (0) | 0 (0) | 0 (0) |
| EQUALITY_DECIMAL | MUST | 01-query-model.md | covered | 40 | 0 | 26 (0) | 5 (0) | 7 (0) | 2 (0) |
| ORDER_TYPES | MUST | 01-query-model.md | covered | 44 | 0 | 35 (0) | 2 (0) | 4 (0) | 3 (0) |
| ORDER_TEMPORAL | MUST | 01-query-model.md | covered | 11 | 0 | 11 (0) | 0 (0) | 0 (0) | 0 (0) |
| ORDER_UNORDERABLE | MUST | 01-query-model.md | covered | 6 | 0 | 6 (0) | 0 (0) | 0 (0) | 0 (0) |
| TYPE_UNSUPPORTED_FAIL | MUST | 01-query-model.md | covered | 7 | 0 | 0 (0) | 4 (0) | 2 (0) | 1 (0) |
| ORDER_STRINGS | MUST | 01-query-model.md | covered | 14 | 0 | 10 (0) | 2 (0) | 2 (0) | 0 (0) |
| OPS_CORE | MUST | 01-query-model.md | covered | 155 | 0 | 43 (0) | 35 (0) | 34 (0) | 43 (0) |
| LIKE_ESCAPE | MUST | 01-query-model.md | covered | 43 | 0 | 31 (0) | 5 (0) | 7 (0) | 0 (0) |
| OPS_SETS | MAY | 01-query-model.md | covered | 44 | 0 | 21 (0) | 3 (0) | 5 (0) | 15 (0) |
| OPS_UNSUPPORTED_FAIL | MUST | 01-query-model.md | covered | 31 | 0 | 8 (0) | 3 (0) | 3 (0) | 17 (0) |
| GEO_GEOJSON | MUST | 01-query-model.md | covered | 7 | 0 | 7 (0) | 0 (0) | 0 (0) | 0 (0) |
| GEO_GEOJSON_MEMBERS | MUST | 01-query-model.md | covered | 6 | 0 | 6 (0) | 0 (0) | 0 (0) | 0 (0) |
| GEO_GEOJSON_EMPTY | MUST | 01-query-model.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| GEO_FIELD | MUST | 01-query-model.md | optional, unsupported | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| GEO_OPERATORS | MUST | 01-query-model.md | optional, unsupported | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| GEO_NEAR_NO_SORT | MUST NOT | 01-query-model.md | optional, unsupported | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| GEO_DISTANCE | MUST | 01-query-model.md | optional, unsupported | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| ARRAY_SET_ARRAYS_ONLY | MUST | 01-query-model.md | covered | 14 | 0 | 14 (0) | 0 (0) | 0 (0) | 0 (0) |
| ELEM_MATCH | MUST | 01-query-model.md | covered | 87 | 0 | 52 (0) | 17 (0) | 15 (0) | 3 (0) |
| ELEM_MATCH_FORMS | MUST | 01-query-model.md | covered | 5 | 0 | 3 (0) | 0 (0) | 2 (0) | 0 (0) |
| ELEM_MATCH_EMPTY | MUST | 01-query-model.md | covered | 6 | 0 | 5 (0) | 1 (0) | 0 (0) | 0 (0) |
| ELEM_MATCH_NON_OBJECT | MUST | 01-query-model.md | covered | 4 | 0 | 4 (0) | 0 (0) | 0 (0) | 0 (0) |
| ELEM_MATCH_OPERAND | MUST | 01-query-model.md | covered | 5 | 0 | 5 (0) | 0 (0) | 0 (0) | 0 (0) |
| REGEX_DIALECT | MUST | 01-query-model.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| REGEX_PROVIDER_PASSTHROUGH | MUST | 01-query-model.md | covered | 14 | 0 | 0 (0) | 7 (0) | 7 (0) | 0 (0) |
| REGEX_UNSUPPORTED_FAIL | MUST | 01-query-model.md | covered | 13 | 0 | 0 (0) | 5 (0) | 6 (0) | 2 (0) |
| REGEX_FLAGS | MUST | 01-query-model.md | covered | 12 | 0 | 6 (0) | 3 (0) | 3 (0) | 0 (0) |
| JSON_FILTER | MUST | 02-json-syntax.md | covered | 21 | 0 | 21 (0) | 0 (0) | 0 (0) | 0 (0) |
| JSON_EMPTY_LISTS | MUST | 02-json-syntax.md | covered | 13 | 0 | 13 (0) | 0 (0) | 0 (0) | 0 (0) |
| JSON_EMPTY_FILTER | MUST | 02-json-syntax.md | covered | 4 | 0 | 4 (0) | 0 (0) | 0 (0) | 0 (0) |
| JSON_OPERATOR_OBJECT | MUST | 02-json-syntax.md | covered | 14 | 0 | 14 (0) | 0 (0) | 0 (0) | 0 (0) |
| JSON_IMPLICIT_EQ | MUST | 02-json-syntax.md | covered | 7 | 0 | 7 (0) | 0 (0) | 0 (0) | 0 (0) |
| JSON_OPERANDS_ECSON | MUST | 02-json-syntax.md | covered | 14 | 0 | 13 (0) | 1 (0) | 0 (0) | 0 (0) |
| JSON_OPERANDS_IN_MODEL | MUST | 02-json-syntax.md | covered | 61 | 0 | 36 (0) | 8 (0) | 9 (0) | 8 (0) |
| SQL_PARSE | MUST | 03-sql-syntax.md | covered | 48 | 0 | 48 (0) | 0 (0) | 0 (0) | 0 (0) |
| SQL_NO_PASSTHROUGH | MUST NOT | 03-sql-syntax.md | not testable | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| SQL_REJECT | MUST | 03-sql-syntax.md | covered | 48 | 0 | 48 (0) | 0 (0) | 0 (0) | 0 (0) |
| SQL_KEYWORD_BOUNDARY | MUST NOT | 03-sql-syntax.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| SQL_QUOTED_NAMES | MUST | 03-sql-syntax.md | covered | 11 | 0 | 11 (0) | 0 (0) | 0 (0) | 0 (0) |
| SQL_TYPED_LITERALS | MUST | 03-sql-syntax.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| SQL_TYPED_LITERAL_INVALID | MUST | 03-sql-syntax.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_DECODE | MUST | 04-query-string.md | covered | 5 | 0 | 5 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_CONTROL_PREFIX | MUST | 04-query-string.md | covered | 2 | 0 | 2 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_CONTROL_UNKNOWN | MUST | 04-query-string.md | covered | 3 | 0 | 3 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_KEY_PATH | MUST | 04-query-string.md | covered | 6 | 0 | 6 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_IGNORE_LIST | MAY | 04-query-string.md | covered | 3 | 0 | 3 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_VALUE_ORDER | MUST | 04-query-string.md | covered | 24 | 0 | 24 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_VALUE_COMMITTED | MUST | 04-query-string.md | covered | 14 | 0 | 14 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_COMBINE_AND | MUST | 04-query-string.md | covered | 4 | 0 | 4 (0) | 0 (0) | 0 (0) | 0 (0) |
| QS_Q_FILTER | MUST | 04-query-string.md | covered | 6 | 0 | 6 (0) | 0 (0) | 0 (0) | 0 (0) |
| SEC_BOUND_PARAMETERS | MUST | 05-security.md | covered | 10 | 0 | 0 (0) | 0 (0) | 10 (0) | 0 (0) |
| SEC_QUOTE_FIELDS | MUST | 05-security.md | covered | 15 | 0 | 0 (0) | 0 (0) | 15 (0) | 0 (0) |
| SEC_LIMITS | MAY | 05-security.md | covered | 8 | 0 | 8 (0) | 0 (0) | 0 (0) | 0 (0) |
| SEC_LIMITS_FAIL | MUST | 05-security.md | covered | 30 | 0 | 20 (0) | 0 (0) | 0 (0) | 10 (0) |
| SEC_HIDDEN_FIELDS | SHOULD | 05-security.md | covered | 9 | 0 | 9 (0) | 0 (0) | 0 (0) | 0 (0) |
| CONFORMANCE_DECLARE | MUST | 06-conformance.md | not testable | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| MEDIA_TYPES | SHOULD | 06-conformance.md | not testable | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
| SPEC_SEMVER | MUST | 06-conformance.md | not testable | 0 | 0 | 0 (0) | 0 (0) | 0 (0) | 0 (0) |
