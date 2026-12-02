import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// UnQuery error categories (D09).
const CATEGORIES = ["syntax", "operand", "unsupported", "limit", "access", "translation"];

export interface Case {
  name: string;
  rule: string | string[];
  op: string;
  input: unknown;
  expect?: unknown;
  error?: { rule: string; category?: string };
  options?: unknown;
  requires?: string[];
  note?: string;
}

export interface VectorFile {
  format: 1;
  spec: string;
  specVersion: string;
  title: string;
  typeSets?: string[];
  cases: Case[];
}

export interface LoadedVectorFile extends VectorFile {
  /** Path relative to the conformance directory, with forward slashes. */
  file: string;
  /** Directory under conformance/vectors/ (only `core` for now, D48); coverage column. */
  target: string;
}

// Resolved from this module, so the runner works regardless of the current directory.
export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const conformanceDir = join(repoRoot, "conformance");
export const vectorsDir = join(conformanceDir, "vectors");

/** Capabilities of the host (common format, section 5). */
export const capabilities: Record<string, boolean> = {
  "temporal-native": (globalThis as { Temporal?: unknown }).Temporal !== undefined,
  float16array: typeof (globalThis as { Float16Array?: unknown }).Float16Array === "function",
  buffer: typeof (globalThis as { Buffer?: unknown }).Buffer === "function",
};

/** Extension type sets this implementation supports (`typeSets`): the runner builds a codec with them (D47). */
export const supportedTypeSets: readonly string[] = ["bson", "references", "error"];

export function rulesOf(testCase: Case): string[] {
  return Array.isArray(testCase.rule) ? testCase.rule : [testCase.rule];
}

function listJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJson(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out.sort();
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Validates a parsed vector file against the common format (sections 1 and 2). */
export function validate(file: string, value: VectorFile): void {
  const fail = (message: string): never => {
    throw new Error(`${file}: ${message}`);
  };
  if (value.format !== 1) fail("format must be 1");
  if (typeof value.spec !== "string" || typeof value.specVersion !== "string" || typeof value.title !== "string") fail("missing spec, specVersion or title");
  if (value.typeSets !== undefined && !isStringArray(value.typeSets)) fail("typeSets must be an array of strings");
  if (!Array.isArray(value.cases)) fail("missing cases");
  const names = new Set<string>();
  for (const c of value.cases) {
    if (typeof c.name !== "string") fail("case without name");
    if (names.has(c.name)) fail(`duplicate case name "${c.name}"`);
    names.add(c.name);
    const where = `case "${c.name}"`;
    if (typeof c.rule !== "string" && !(isStringArray(c.rule) && c.rule.length > 0)) fail(`${where} needs a rule (string or non-empty array of strings)`);
    if (typeof c.op !== "string") fail(`${where} needs op`);
    if (!("input" in c)) fail(`${where} needs input`);
    if (("expect" in c) === (c.error !== undefined)) fail(`${where} needs exactly one of expect and error`);
    if (c.error !== undefined) {
      const { rule, category } = c.error;
      if (typeof rule !== "string" || (category !== undefined && !CATEGORIES.includes(category))) {
        fail(`${where} has an invalid error (rule string, optional category one of ${CATEGORIES.join("|")})`);
      }
    }
    if (c.requires !== undefined && !isStringArray(c.requires)) fail(`${where} has invalid requires (array of strings expected)`);
    if (c.options !== undefined && (typeof c.options !== "object" || c.options === null || Array.isArray(c.options))) fail(`${where} has invalid options (object expected)`);
  }
}

/** Loads every vector file under conformance/vectors/. */
export function loadVectorFiles(): LoadedVectorFile[] {
  return listJson(vectorsDir).map((path) => {
    const file = relative(conformanceDir, path).split("\\").join("/");
    const value = JSON.parse(readFileSync(path, "utf8")) as VectorFile;
    validate(file, value);
    if (value.spec !== "unquery") throw new Error(`${file}: spec must be "unquery"`);
    return { ...value, file, target: relative(vectorsDir, path).split(/[\\/]/)[0] as string };
  });
}

/** Why a case cannot run (type set, operation or capability missing); undefined when runnable. */
export function skipReason(file: VectorFile, testCase: Case, registered: Record<string, unknown>): string | undefined {
  const sets = (file.typeSets ?? []).filter((s) => !supportedTypeSets.includes(s));
  if (sets.length > 0) return `needs type set ${sets.join(", ")}`;
  if (!(testCase.op in registered)) return `operation ${testCase.op} not registered`;
  const missing = (testCase.requires ?? []).filter((capability) => !capabilities[capability]);
  return missing.length > 0 ? `requires ${missing.join(", ")}` : undefined;
}
