/**
 * /api/admin/db-diagnostic — Secure Database Connection Identity Verification
 * =============================================================================
 * PURPOSE
 * -------
 * Verifies that the deployed application's queryAppDb() pool connects as
 * `aadhya_app_user` (member of the least-privilege `aadhya_app` role) and
 * NOT as the superuser `postgres`.
 *
 * SECURITY CONTROLS
 * -----------------
 * 1. Requires `super_admin` Supabase session (requireSuperAdmin).
 * 2. Requires ENABLE_DB_DIAGNOSTIC=true environment variable to be explicitly
 *    set in Vercel. Without it the endpoint returns 404. This prevents accidental
 *    exposure after the diagnostic is complete.
 * 3. Never reveals connection strings, passwords, or server addresses.
 * 4. Logs every access as a security audit event.
 * 5. Only GET is allowed. All other methods return 405.
 *
 * REMOVAL INSTRUCTIONS
 * --------------------
 * After verification is complete:
 *   1. Remove ENABLE_DB_DIAGNOSTIC from Vercel environment variables.
 *   2. This file can remain in the codebase — without the env flag it returns 404.
 *   OR delete this file and commit the deletion.
 */

import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/utils/adminAuth';
import { queryAppDb, queryDb } from '@/utils/db';
import { logSecurityEvent } from '@/utils/auditLogger';

// Only allow GET
export async function GET(request: Request) {
  // ── Guard 1: Env-flag gate ─────────────────────────────────────────────────
  // The endpoint is completely invisible unless ENABLE_DB_DIAGNOSTIC=true
  if (process.env.ENABLE_DB_DIAGNOSTIC !== 'true') {
    return NextResponse.json({ error: 'Not Found' }, { status: 404 });
  }

  // ── Guard 2: Super-admin authentication + MFA ─────────────────────────────
  const auth = await requireSuperAdmin(request);
  if (!auth.authorized) return auth.response;

  // ── Audit log: record who triggered this diagnostic ───────────────────────
  await logSecurityEvent({
    actorId: auth.user?.id,
    actorName: auth.user?.email,
    action: 'DB_DIAGNOSTIC_ACCESSED',
    entity: 'db-diagnostic',
    details: {
      triggeredBy: auth.user?.email,
      role: auth.role,
      timestamp: new Date().toISOString(),
    },
  }).catch(() => {});

  const result: Record<string, any> = {
    success: false,
    testedAt: new Date().toISOString(),
    appPool: null,   // queryAppDb() — should be aadhya_app_user
    adminPool: null, // queryDb()    — should be postgres (privileged pool)
    roleAttributes: null,
    verdict: null,
    errors: [],
  };

  // ── Test 1: queryAppDb() — the restricted application pool ────────────────
  try {
    const rows = await queryAppDb<{
      current_user: string;
      session_user: string;
      pg_backend_pid: number;
    }>(`SELECT current_user, session_user, pg_backend_pid()`);

    if (rows && rows.length > 0) {
      const r = rows[0];
      result.appPool = {
        current_user:   r.current_user,
        session_user:   r.session_user,
        pg_backend_pid: r.pg_backend_pid,
        // Redact: no connection string, no host, no port
      };
    }
  } catch (err: any) {
    result.errors.push({
      pool: 'appPool (queryAppDb)',
      error: err?.message || 'Unknown error',
    });
  }

  // ── Test 2: queryDb() — the privileged admin pool ─────────────────────────
  try {
    const rows = await queryDb<{
      current_user: string;
      session_user: string;
      pg_backend_pid: number;
    }>(`SELECT current_user, session_user, pg_backend_pid()`);

    if (rows && rows.length > 0) {
      const r = rows[0];
      result.adminPool = {
        current_user:   r.current_user,
        session_user:   r.session_user,
        pg_backend_pid: r.pg_backend_pid,
      };
    }
  } catch (err: any) {
    result.errors.push({
      pool: 'adminPool (queryDb)',
      error: err?.message || 'Unknown error',
    });
  }

  // ── Test 3: pg_roles — verify aadhya_app_user is NOT superuser / BYPASSRLS ─
  // We query as the app-pool user. If the query succeeds, the role exists.
  // We use queryDb() (privileged pool) because pg_roles requires superuser to
  // see all roles. The app user may only see its own row.
  try {
    const appUserName = result.appPool?.current_user;
    if (appUserName) {
      const rows = await queryDb<{
        rolname: string;
        rolsuper: boolean;
        rolinherit: boolean;
        rolcreaterole: boolean;
        rolcreatedb: boolean;
        rolcanlogin: boolean;
        rolbypassrls: boolean;
        memberof: string[];
      }>(
        `SELECT
           r.rolname,
           r.rolsuper,
           r.rolinherit,
           r.rolcreaterole,
           r.rolcreatedb,
           r.rolcanlogin,
           r.rolbypassrls,
           ARRAY(
             SELECT pg_get_userbyid(m.roleid)
             FROM pg_auth_members m
             WHERE m.member = r.oid
           ) AS memberof
         FROM pg_roles r
         WHERE r.rolname = $1`,
        [appUserName]
      );

      if (rows && rows.length > 0) {
        const role = rows[0];
        result.roleAttributes = {
          rolname:       role.rolname,
          rolsuper:      role.rolsuper,
          rolbypassrls:  role.rolbypassrls,
          rolcreaterole: role.rolcreaterole,
          rolcreatedb:   role.rolcreatedb,
          rolcanlogin:   role.rolcanlogin,
          memberof:      role.memberof,
        };
      }
    }
  } catch (err: any) {
    result.errors.push({
      pool: 'pg_roles check (queryDb)',
      error: err?.message || 'Unknown error',
    });
  }

  // ── Verdict ────────────────────────────────────────────────────────────────
  const appUser    = result.appPool?.current_user;
  const adminUser  = result.adminPool?.current_user;
  const roleAttrs  = result.roleAttributes;

  const isAppUserRestricted =
    appUser !== 'postgres' &&
    appUser !== null &&
    roleAttrs?.rolsuper    === false &&
    roleAttrs?.rolbypassrls === false &&
    roleAttrs?.rolcreaterole === false &&
    roleAttrs?.rolcreatedb  === false;

  const isMemberOfAadhyaApp =
    Array.isArray(roleAttrs?.memberof) &&
    roleAttrs.memberof.includes('aadhya_app');

  const poolsAreSeparate =
    appUser !== null &&
    adminUser !== null &&
    appUser !== adminUser;

  if (isAppUserRestricted && isMemberOfAadhyaApp) {
    result.success = true;
    result.verdict = {
      status: 'PASS',
      summary: `queryAppDb() connects as '${appUser}' — a least-privilege member of aadhya_app. SUPERUSER=false, BYPASSRLS=false.`,
      poolIsolation: poolsAreSeparate
        ? `CONFIRMED — app pool ('${appUser}') and admin pool ('${adminUser}') use different database roles.`
        : `WARNING — both pools appear to use the same database user ('${appUser}' / '${adminUser}'). Check DATABASE_URL_APP configuration.`,
    };
  } else if (appUser === 'postgres') {
    result.success = false;
    result.verdict = {
      status: 'FAIL',
      summary: `queryAppDb() connected as 'postgres' (superuser). DATABASE_URL_APP is either missing, misconfigured, or resolves to the postgres superuser connection. Check Vercel environment variables.`,
      action: 'Set DATABASE_URL_APP to postgresql://aadhya_app_user:<password>@<host>:<port>/<db>?sslmode=require and redeploy.',
      poolIsolation: 'NOT ISOLATED',
    };
  } else if (!appUser) {
    result.success = false;
    result.verdict = {
      status: 'ERROR',
      summary: 'queryAppDb() did not return a current_user. The connection may have failed. See errors field.',
      poolIsolation: 'UNKNOWN',
    };
  } else if (!isMemberOfAadhyaApp) {
    result.success = false;
    result.verdict = {
      status: 'PARTIAL',
      summary: `queryAppDb() connects as '${appUser}' (not postgres), but the role is not a member of aadhya_app. Grant aadhya_app to ${appUser} in the database.`,
      action: `Run: GRANT aadhya_app TO ${appUser};`,
      poolIsolation: poolsAreSeparate ? 'ISOLATED (different users)' : 'NOT ISOLATED',
    };
  } else {
    result.success = false;
    result.verdict = {
      status: 'FAIL',
      summary: `queryAppDb() connects as '${appUser}' but has elevated privileges. rolsuper=${roleAttrs?.rolsuper}, rolbypassrls=${roleAttrs?.rolbypassrls}.`,
      poolIsolation: poolsAreSeparate ? 'ISOLATED' : 'NOT ISOLATED',
    };
  }

  return NextResponse.json(result, {
    status: result.success ? 200 : 500,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex',
    },
  });
}

// Block all other HTTP methods
export async function POST() {
  return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
export async function PUT() {
  return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
export async function DELETE() {
  return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
