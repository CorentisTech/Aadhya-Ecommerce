import { Pool } from 'pg';

let pool: Pool | null = null;

export function getCleanConnectionString(): string {
  const conn = process.env.DATABASE_URL?.trim();
  if (!conn) {
    throw new Error('DATABASE_URL environment variable is missing. Please set DATABASE_URL in your server environment.');
  }
  return conn;
}

export function getDbPool(): Pool {
  if (!pool) {
    const connectionString = getCleanConnectionString();
    pool = new Pool({
      connectionString,
      ssl: {
        rejectUnauthorized: false,
      },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 7000,
    });

    pool.on('error', (err) => {
      console.warn('Unexpected pg client error on idle client:', err?.message || 'Database connection error');
    });
  }
  return pool;
}

export async function queryDb<T = any>(text: string, params?: any[]): Promise<T[]> {
  try {
    const p = getDbPool();
    const res = await p.query(text, params);
    return res.rows as T[];
  } catch (err: any) {
    // If the pool encountered a connection drop or timeout, recreate with current DATABASE_URL and retry once
    if (err?.code === 'ENOTFOUND' || err?.message?.includes('ENOTFOUND') || err?.message?.includes('connection')) {
      console.warn('Database query connection dropped, retrying connection once...');
      if (pool) {
        try { await pool.end(); } catch {}
        pool = null;
      }
      const connectionString = getCleanConnectionString();
      const retryPool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        connectionTimeoutMillis: 7000,
      });
      pool = retryPool;
      const res = await retryPool.query(text, params);
      return res.rows as T[];
    }
    throw err;
  }
}
