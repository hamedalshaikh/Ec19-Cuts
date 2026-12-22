import { neon, type NeonQueryFunction } from '@neondatabase/serverless';

export interface Env {
  DATABASE_URL?: string;
}

export type SqlClient = NeonQueryFunction<false, false>;

let schemaInitialized: Promise<void> | null = null;

/**
 * Returns a Neon SQL client if DATABASE_URL is configured, otherwise null.
 * Never exposes DATABASE_URL to the client.
 */
export function getSql(env: Env): SqlClient | null {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    return null;
  }
  return neon(url);
}

/**
 * Zero-setup schema initialization executed once per Worker cold start.
 * Resets the cached promise on failure so subsequent requests can retry.
 */
export async function ensureSchema(sql: SqlClient): Promise<void> {
  if (!schemaInitialized) {
    schemaInitialized = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS links (
          id SERIAL PRIMARY KEY,
          slug TEXT UNIQUE NOT NULL,
          original_url TEXT NOT NULL,
          delete_token TEXT NOT NULL,
          owner_id TEXT,
          clicks INTEGER DEFAULT 0,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `;
    })().catch((err) => {
      schemaInitialized = null;
      throw err;
    });
  }
  await schemaInitialized;
}
