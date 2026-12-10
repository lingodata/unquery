// Optional run against a real PostgreSQL server: set UNQUERY_POSTGRES_URL (for example
// postgresql://postgres:unquery@localhost:25433/postgres); the `pg` driver is a root development dependency,
// not a dependency of this package. It repeats the differential checks of pglite.test.ts (differential.ts) on
// the server, using temporary tables, so nothing persists. Without a server, one skipped test is reported;
// UNQUERY_POSTGRES_REQUIRED=1 (CI) makes it a failure.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { registerDifferentialTests, type Db } from "./differential.ts";

const SKIP_MESSAGE = "PostgreSQL not available (set UNQUERY_POSTGRES_URL)";
const url = process.env.UNQUERY_POSTGRES_URL;
const required = process.env.UNQUERY_POSTGRES_REQUIRED === "1";

async function loadDriver(): Promise<any | undefined> {
  if (url === undefined || url === "") return undefined;
  const specifier = "pg";
  try {
    const module = await import(specifier);
    return module.default ?? module;
  } catch {
    return undefined;
  }
}

const driver = await loadDriver();
const name = "translated filters agree with the evaluator on a PostgreSQL server";

if (driver !== undefined) {
  // One connection: temporary tables are per session.
  const client = new driver.Client({ connectionString: url });
  await client.connect();
  after(() => client.end());
  const db: Db = {
    query: (sql, params) => client.query(sql, params),
    exec: (sql) => client.query(sql),
  };
  registerDifferentialTests(db, "PostgreSQL server");
} else if (required) {
  test(name, () => assert.fail(`${SKIP_MESSAGE}; UNQUERY_POSTGRES_REQUIRED=1 requires it`));
} else if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
  // Bun's node:test compatibility ignores the `skip` option, so it gets an explicit skipped test.
  test.skip(`${name} (${SKIP_MESSAGE})`, () => {});
} else {
  test(name, { skip: SKIP_MESSAGE }, () => {});
}
