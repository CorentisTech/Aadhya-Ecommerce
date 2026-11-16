import { Pool } from 'pg';

let pool: Pool | null = null;
let appPool: Pool | null = null;

export function getCleanConnectionString(): string {
  const conn = process.env.DATABASE_URL?.trim();
  if (!conn) {
    throw new Error('DATABASE_URL environment variable is missing. Please set DATABASE_URL in your server environment.');
  }
  return conn;
}

export function getAppConnectionString(): string {
  const conn = process.env.DATABASE_URL_APP?.trim() || process.env.DATABASE_URL?.trim();
  if (!conn) {
    throw new Error('Neither DATABASE_URL_APP nor DATABASE_URL is set in your server environment.');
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

export function getAppPool(): Pool {
  if (!appPool) {
    const connectionString = getAppConnectionString();
    appPool = new Pool({
      connectionString,
      ssl: {
        rejectUnauthorized: false,
      },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 7000,
    });

    appPool.on('error', (err) => {
      console.warn('Unexpected pg client error on idle app client:', err?.message || 'App database connection error');
    });
  }
  return appPool;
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

/**
 * Executes a query using the restricted aadhya_app database role connection pool.
 * Falls back transparently to DATABASE_URL if DATABASE_URL_APP is not configured.
 */
export async function queryAppDb<T = any>(text: string, params?: any[]): Promise<T[]> {
  try {
    const p = getAppPool();
    const res = await p.query(text, params);
    return res.rows as T[];
  } catch (err: any) {
    if (err?.code === 'ENOTFOUND' || err?.message?.includes('ENOTFOUND') || err?.message?.includes('connection')) {
      console.warn('App database query connection dropped, retrying connection once...');
      if (appPool) {
        try { await appPool.end(); } catch {}
        appPool = null;
      }
      const connectionString = getAppConnectionString();
      const retryPool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        connectionTimeoutMillis: 7000,
      });
      appPool = retryPool;
      const res = await retryPool.query(text, params);
      return res.rows as T[];
    }
    throw err;
  }
}

