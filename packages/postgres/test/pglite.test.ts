// Real-execution tests on PGlite (PostgreSQL compiled to WebAssembly, dev dependency, D02). The
// checks live in differential.ts and are shared with the optional real-server run.
import { after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { registerDifferentialTests } from "./differential.ts";

const db = await PGlite.create();
after(() => db.close());

registerDifferentialTests(db, "PGlite");
