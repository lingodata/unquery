// Optional run against a real PostgreSQL server: set UNQUERY_POSTGRES_URL (for example
// postgres://user:pass@localhost:5432/db) and install the `pg` driver (not a dependency of this
// package). It repeats the differential checks of pglite.test.ts (differential.ts) on the server,
// using temporary tables, so nothing persists. Without both, one skipped test is reported.
import { after, test } from "node:test";
import { registerDifferentialTests, type Db } from "./differential.ts";

const SKIP_MESSAGE = "PostgreSQL not available (set UNQUERY_POSTGRES_URL)";
const url = process.env.UNQUERY_POSTGRES_URL;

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
} else if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
  // Bun's node:test compatibility ignores the `skip` option, so it gets an explicit skipped test.
  test.skip(`${name} (${SKIP_MESSAGE})`, () => {});
} else {
  test(name, { skip: SKIP_MESSAGE }, () => {});
}
