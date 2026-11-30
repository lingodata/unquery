import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations } from "./operations.ts";
import { conformanceDir, loadVectorFiles, repoRoot, rulesOf, skipReason } from "./vectors.ts";

const TARGETS = ["core", "mongodb", "postgres", "notion"];

interface Rule {
  code: string;
  requirement: string;
  section: string;
}

function readRules(): Rule[] {
  const dir = join(repoRoot, "spec", "sections");
  const rules: Rule[] = [];
  for (const section of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const text = readFileSync(join(dir, section), "utf8");
    for (const block of text.matchAll(/```yaml rule\r?\n([\s\S]*?)```/g)) {
      const body = block[1] ?? "";
      const code = /^code:\s*(\S+)/m.exec(body)?.[1];
      const requirement = /^requirement:\s*(.+?)\s*$/m.exec(body)?.[1];
      if (code !== undefined && requirement !== undefined) rules.push({ code, requirement, section });
    }
  }
  return rules;
}

interface Exceptions {
  notTestable: Record<string, string>;
  unsupported: Record<string, string>;
}

const exceptions = JSON.parse(readFileSync(join(conformanceDir, "runner", "not-testable.json"), "utf8")) as Exceptions;
const rules = readRules();
const known = new Set(rules.map((r) => r.code));

interface Counts {
  run: number;
  skipped: number;
}
const empty = (): Counts => ({ run: 0, skipped: 0 });

// counts[rule][target]: runnable and skipped cases are counted separately.
const counts = new Map<string, Map<string, Counts>>();
const skipReasons = new Map<string, Set<string>>();
const unknownRules = new Set<string>();
for (const file of loadVectorFiles()) {
  for (const c of file.cases) {
    const reason = skipReason(file, c, operations);
    for (const rule of rulesOf(c)) {
      if (!known.has(rule)) unknownRules.add(rule);
      const perTarget = counts.get(rule) ?? new Map<string, Counts>();
      const cell = perTarget.get(file.target) ?? empty();
      if (reason === undefined) cell.run++;
      else {
        cell.skipped++;
        const reasons = skipReasons.get(rule) ?? new Set<string>();
        reasons.add(reason);
        skipReasons.set(rule, reasons);
      }
      perTarget.set(file.target, cell);
      counts.set(rule, perTarget);
    }
  }
}

const tally = { covered: 0, skipped: 0, missing: 0, "not testable": 0, "optional, unsupported": 0 };
const rows: string[] = [];
for (const rule of rules) {
  const perTarget = counts.get(rule.code);
  const total = empty();
  for (const cell of perTarget?.values() ?? []) {
    total.run += cell.run;
    total.skipped += cell.skipped;
  }
  let status: string;
  let key: keyof typeof tally;
  if (total.run > 0) [status, key] = ["covered", "covered"];
  else if (total.skipped > 0) [status, key] = [`skipped (${[...(skipReasons.get(rule.code) ?? [])].join("; ")})`, "skipped"];
  else if (rule.code in exceptions.notTestable) [status, key] = ["not testable", "not testable"];
  else if (rule.code in exceptions.unsupported) [status, key] = ["optional, unsupported", "optional, unsupported"];
  else [status, key] = ["missing", "missing"];
  tally[key]++;
  const cells = TARGETS.map((t) => {
    const cell = perTarget?.get(t) ?? empty();
    return `${cell.run} (${cell.skipped})`;
  });
  rows.push(`| ${rule.code} | ${rule.requirement} | ${rule.section} | ${status} | ${total.run} | ${total.skipped} | ${cells.join(" | ")} |`);
}

const lines = [
  "# Cobertura da conformidade",
  "",
  "Gerado por `bun run coverage`; não editar à mão. Células por alvo: casos executáveis (casos pulados).",
  "",
  `Regras: ${rules.length}. Cobertas: ${tally.covered}. Só pulados: ${tally.skipped}. Sem vetor: ${tally.missing}. Não testáveis: ${tally["not testable"]}. Opcionais não suportadas: ${tally["optional, unsupported"]}.`,
  "",
  `| Regra | Requisito | Seção | Status | Executáveis | Pulados | ${TARGETS.join(" | ")} |`,
  `| --- | --- | --- | --- | --- | --- | ${TARGETS.map(() => "---").join(" | ")} |`,
  ...rows,
  "",
];

const problems: string[] = [];
for (const rule of unknownRules) problems.push(`vetor referencia regra inexistente: ${rule}`);
for (const kind of ["notTestable", "unsupported"] as const) {
  for (const [rule, why] of Object.entries(exceptions[kind])) {
    if (!known.has(rule)) problems.push(`${kind} referencia regra inexistente: ${rule}`);
    if (why.trim() === "") problems.push(`${kind} sem justificativa: ${rule}`);
  }
}
if (problems.length > 0) lines.push("## Problemas", "", ...problems.map((p) => `- ${p}`), "");

const output = lines.join("\n");
writeFileSync(join(conformanceDir, "COVERAGE.md"), output);
console.log(output);
// A report only: the exit code is always 0.
