import { Pool } from 'pg';

let pool: Pool | null = null;
let appPool: Pool | null = null;

function getSslConfig() {
  if (process.env.DB_SSL_CA) {
    return { ca: process.env.DB_SSL_CA, rejectUnauthorized: true };
  }
  if (process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true') {
    return { rejectUnauthorized: true };
  }
  return { rejectUnauthorized: false };
}

/**
 * Normalizes a PostgreSQL connection string by stripping quotes/whitespace and
 * safely percent-encoding passwords that contain unencoded special characters
 * (such as @, #, ?, /) which otherwise cause `new URL()` in pg to throw Invalid URL.
 */
function sanitizeConnectionString(raw: string): string {
  let clean = raw.trim();
  if (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith("'") && clean.endsWith("'"))
  ) {
    clean = clean.slice(1, -1).trim();
  }

  try {
    new URL(clean);
    return clean;
  } catch {
    const match = clean.match(/^(postgres(?:ql)?:\/\/)([^:]+):(.+)@([^@/?#]+(?::\d+)?(?:[/?#].*)?)$/i);
    if (match) {
      const [, scheme, user, rawPass, hostAndRest] = match;
      let decodedPass = rawPass;
      try {
        decodedPass = decodeURIComponent(rawPass);
      } catch {
        // rawPass wasn't percent-encoded; use as-is
      }
      return `${scheme}${user}:${encodeURIComponent(decodedPass)}@${hostAndRest}`;
    }
    return clean;
  }
}

export function getCleanConnectionString(): string {
  const conn = process.env.DATABASE_URL?.trim();
  if (!conn) {
    throw new Error('DATABASE_URL environment variable is missing. Please set DATABASE_URL in your server environment.');
  }
  return sanitizeConnectionString(conn);
}

export function getAppConnectionString(): string {
  const appConn = process.env.DATABASE_URL_APP?.trim();
  if (appConn) {
    return sanitizeConnectionString(appConn);
  }
  if (process.env.REQUIRE_RESTRICTED_APP_DB === 'true' || process.env.STRICT_DB_ROLE === 'true') {
    throw new Error('[CRITICAL_SECURITY_CONFIG] DATABASE_URL_APP is strictly required for application queries in this environment.');
  }
  console.warn('[SECURITY_AUDIT_WARNING] DATABASE_URL_APP is not set. Executing query via primary connection. Configure DATABASE_URL_APP to enforce role isolation.');
  const rootConn = process.env.DATABASE_URL?.trim();
  if (!rootConn) {
    throw new Error('Neither DATABASE_URL_APP nor DATABASE_URL is set in your server environment.');
  }
  return sanitizeConnectionString(rootConn);
}

export function getDbPool(): Pool {
  if (!pool) {
    const connectionString = getCleanConnectionString();
    pool = new Pool({
      connectionString,
      ssl: getSslConfig(),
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
      ssl: getSslConfig(),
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
        ssl: getSslConfig(),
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
        ssl: getSslConfig(),
        connectionTimeoutMillis: 7000,
      });
      appPool = retryPool;
      const res = await retryPool.query(text, params);
      return res.rows as T[];
    }
    throw err;
  }
}

