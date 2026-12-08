// Runs every test file in its own `bun test` process.
// Bun 1.2.19 drops results of earlier files when several node:test files share one run
// (a failing test in the first file is not reported), so each file gets a process (D29).
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

// Same set as the "**" globs of test:node: *.test.ts files at any depth.
function findTests(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...findTests(dir, rel));
    else if (entry.name.endsWith(".test.ts")) out.push(rel);
  }
  return out;
}

const root = join(import.meta.dirname, "..");
const dirs = ["conformance/runner", "scripts", ...readdirSync(join(root, "packages")).map((p) => `packages/${p}/test`)];
let failed = 0;
let total = 0;
for (const dir of dirs) {
  let files: string[];
  try {
    files = findTests(join(root, dir));
  } catch {
    continue;
  }
  for (const file of files.sort()) {
    total++;
    const result = spawnSync(process.execPath, ["test", "--conditions=@unquery/source", `./${dir}/${file}`], { cwd: root, stdio: "inherit" });
    if (result.status !== 0) {
      failed++;
      console.error(`FAILED: ${dir}/${file}`);
    }
  }
}
console.log(`bun: ${total - failed}/${total} test files passed`);
process.exit(failed === 0 ? 0 : 1);
