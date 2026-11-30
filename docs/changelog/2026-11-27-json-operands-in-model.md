# Sessão de 2026-11-27: regra `JSON_OPERANDS_IN_MODEL`

Branch `json-operands-in-model` (a partir de `main` `39d829c`). Sem push e sem alteração da pasta `spec/`.

## Objetivo

Cumprir a regra nova da spec (`02-json-syntax.md`, commit `39d829c`): operando que o ECSON serializaria com perda (fora do modelo, como uma função) faz o filtro falhar na avaliação, na tradução e na conversão para outra representação (como a forma JSON do modelo), e nunca vira `null` nem é omitido. Resolve S26.

## O que foi feito

1. `packages/core/src/operand.ts`: `assertInModel(valor, caminho?)` confere o operando com o codec central estrito (relatório `onOutOfModel` do ECSON que interrompe na primeira entrada) e falha com `UnQueryError("JSON_OPERANDS_IN_MODEL", "operand")`, com o caminho do campo e a posição dentro do operando na mensagem. `encodeOperand(valor, codec)` com codec do chamador codifica uma vez e percorre o valor junto com a árvore: tipos e classes registrados no codec contam como modelo; o resto segue o modelo central.
2. `packages/core/src/model.ts`: `checkCondition` (chamado pelo avaliador e pelos três tradutores) passa a conferir o operando no modelo, depois do caminho e do operador e antes das regras do operador. `condition()` continua sem conferir (D35).
3. `packages/core/src/model-json.ts`: `toModelJson` falha com `JSON_OPERANDS_IN_MODEL` e o caminho do campo, também com codec do chamador (que antes seguia a política do `JSON.stringify`, D34).
4. Testes unitários: núcleo (`operand`, `model-json`, `evaluate`, `json`) e tradutores (MongoDB, PostgreSQL com caminho de documento e coluna tipada, Notion).
5. Conformidade: operações `evaluateModel`, `toModelJson`, `translateMongoModel`, `translatePostgresModel` e `translateNotionModel` (modelo com operandos em descrição de valor); descrições `host` (13 nomes da seção 4.1 do formato comum) e `toJSON` no executor; 62 vetores em `conformance/vectors/{core,mongodb,postgres,notion}/operands-in-model.json`; `conformance/README.md` e `COVERAGE.md` atualizados.
6. Documentação: D35 em `docs/decisions.md` (D34 aponta para ela), S26 marcado como resolvido em `docs/spec-issues.md`, `packages/core/README.md`.

## Decisões

- Código de erro: `JSON_OPERANDS_IN_MODEL` (o `code` do `UnQueryError` é sempre o código da regra, D09), categoria `operand`. Valor que o ECSON não serializa de jeito nenhum (circular, símbolo bem conhecido, mais de 1000 níveis) continua com `JSON_OPERANDS_ECSON`, porque não é serialização com perda.
- A conferência fica em `checkCondition` e em `toModelJson`, não em `condition()`: o construtor não conhece o codec de um analisador, que pode entregar tipos de extensão que são objetos de classe. A regra pede falha ao avaliar, traduzir ou converter.
- Avaliador e tradutores não recebem codec: usam o modelo central. Um valor de extensão que é objeto de classe falha neles com `JSON_OPERANDS_IN_MODEL`; antes já não funcionava (identidade no avaliador, `NO_COERCION` nos tradutores).
- Codec do chamador em `toModelJson`: nó escrito com etiqueta que não é central conta como modelo; etiqueta central não basta (objeto cujo `toJSON` devolve `Date`).

## Resultados

- `bun run typecheck`: sem erros.
- `bun run test:node`: 1427 testes, 1424 passam, 0 falham, 3 pulados (integrações opcionais com MongoDB e PostgreSQL reais). Antes: 1351.
- `bun run test:bun`: 23 de 23 arquivos; 1424 passam, 0 falham, 3 pulados.
- `bun run conformance`: 956 testes, 956 passam (antes 892).
- `bun run coverage`: 42 regras; 33 cobertas, 0 só pulados, 0 sem vetor, 5 não testáveis, 4 opcionais não suportadas. `JSON_OPERANDS_IN_MODEL`: 62 casos (core 37, mongodb 8, postgres 9, notion 8).
- `bun run test:temporal`: 334 de 334.
- Teste de mutação manual: desligar a conferência em `checkCondition` faz 46 vetores falharem.

## Aprendizados

- O formato comum de vetores já tinha a linguagem para valores fora do modelo (`host`, seção 4.1); faltava só uma forma de entrada que não passasse pela sintaxe JSON. Operações sobre o modelo resolvem isso sem mudar o formato.
- Percorrer valor e árvore lado a lado evita codificar cada subárvore de novo para perguntar se o codec do chamador a reconhece (a primeira versão levava 6,6 s num operando de 3000 níveis; a final, 4 ms).

## Lacunas e pendências

- O caso do codec do chamador não é expressável por vetor (o formato não descreve codecs nem tipos de aplicação); fica nos testes unitários.
- O que o `serialize` de um tipo do chamador faz com o conteúdo do valor é responsabilidade desse tipo.
- Integração no `main` (rebase e remoção do worktree) fica com quem coordena.
