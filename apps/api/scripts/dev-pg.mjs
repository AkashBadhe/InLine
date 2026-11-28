// Starts a local embedded PostgreSQL (real binaries, no Docker) on port 54329.
// Data lives in <repo>/.pgdata. Stop with Ctrl+C (or taskkill /T /F /PID <pid>).
//   TEST_DATABASE_URL=postgresql://inline:inline@localhost:54329/inline_test
//   DATABASE_URL=postgresql://inline:inline@localhost:54329/inline   (DATABASE_SSL=false)
import EmbeddedPostgres from 'embedded-postgres';
import pgClient from 'pg';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dataDir = join(root, '.pgdata');
const port = Number(process.env.DEV_PG_PORT || 54329);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'inline',
  password: 'inline',
  port,
  persistent: true,
  onLog: () => {},
  onError: (e) => console.error(String(e)),
});

const fresh = !existsSync(join(dataDir, 'PG_VERSION'));
if (fresh) await pg.initialise();
await pg.start();
// create the dev and test databases when missing (also repairs a half-initialised data dir)
const admin = new pgClient.Client({ connectionString: `postgresql://inline:inline@localhost:${port}/postgres` });
await admin.connect();
for (const name of ['inline', 'inline_test']) {
  const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!found.rowCount) await admin.query(`CREATE DATABASE "${name}"`);
}
await admin.end();

console.log(`Embedded PostgreSQL is running on port ${port}`);
console.log(`TEST_DATABASE_URL=postgresql://inline:inline@localhost:${port}/inline_test`);
console.log(`DATABASE_URL=postgresql://inline:inline@localhost:${port}/inline  (DATABASE_SSL=false)`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
