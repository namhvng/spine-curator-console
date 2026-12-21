// Local Postgres for tests: PGlite (in-memory) over the Postgres wire protocol on 127.0.0.1:5433.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port: 5433, host: "127.0.0.1", maxConnections: 30 });
await server.start();
console.log("pglite listening on postgresql://postgres:postgres@127.0.0.1:5433/postgres");
