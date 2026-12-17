import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { createPgPool, withTransaction } from './pool';

export async function runMigrations(
  pool: Pool,
  migrationsDir: string = path.join(__dirname, 'migrations')
): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const entries = await fs.readdir(migrationsDir);
  const sqlFiles = entries.filter((file) => file.endsWith('.sql')).sort();

  const appliedResult = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations'
  );
  const appliedVersions = new Set(appliedResult.rows.map((row) => row.version));

  const newlyApplied: string[] = [];

  for (const file of sqlFiles) {
    if (appliedVersions.has(file)) {
      continue;
    }

    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    await withTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
        [file]
      );
    });
    newlyApplied.push(file);
  }

  return newlyApplied;
}

async function main(): Promise<void> {
  const pool = createPgPool();
  try {
    const applied = await runMigrations(pool);
    if (applied.length === 0) {
      console.log('No pending migrations.');
    } else {
      console.log(`Applied migrations: ${applied.join(', ')}`);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
}
