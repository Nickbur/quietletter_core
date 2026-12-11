import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './client.js';

/**
 * Applies all pending Drizzle migrations from ./drizzle/migrations, then exits.
 * Generate migrations first with `npm run db:generate`. The Docker CMD runs this
 * before starting the server, so a fresh `docker compose up` is schema-ready.
 */
async function main(): Promise<void> {
    // eslint-disable-next-line no-console -- a one-shot CLI step, there is no app logger
    console.log('[migrate] applying migrations');
    await migrate(db, { migrationsFolder: './drizzle/migrations' });
    // eslint-disable-next-line no-console -- a one-shot CLI step, there is no app logger
    console.log('[migrate] ok');
    await pool.end();
}

main().catch((err) => {
    // eslint-disable-next-line no-console -- a one-shot CLI step, there is no app logger
    console.error('[migrate] FAIL:', err);
    process.exit(1);
});
