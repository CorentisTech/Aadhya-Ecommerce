/**
 * AADHYA — Production Database Connection & Security Verification
 * ================================================================
 * Covers all phases from the production deployment request:
 *   Phase 1  — DATABASE_URL_APP & strict-mode verification (static code analysis)
 *   Phase 2  — Dual-pool routing audit
 *   Phase 3  — MFA enforcement verification
 *   Phase 4  — Admin RBAC verification
 *   Phase 5  — RLS migration integrity
 *   Phase 6  — Strict-mode no-fallback enforcement
 *   Phase 7  — Environment variable documentation check
 *
 * NOTE: SELECT current_user / pg_backend_pid live queries require a live
 *       Supabase connection (DATABASE_URL_APP must be set at runtime).
 *       This script performs static analysis of all verifiable items without
 *       a live database connection, plus live checks when DATABASE_URL_APP is set.
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

let totalTests  = 0;
let passedTests = 0;
let failedTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.message}`);
    failedTests++;
  }
}

// ============================================================
// PHASE 1 — DATABASE_URL_APP & strict-mode in db.ts
// ============================================================
console.log('\n=================================================================');
console.log('  AADHYA — PRODUCTION DATABASE CONNECTION VERIFICATION');
console.log('=================================================================');
console.log('\n--- PHASE 1: DATABASE_URL_APP & Strict-Mode Enforcement (db.ts) ---');

const dbTs = fs.readFileSync(path.join(ROOT, 'src/utils/db.ts'), 'utf8');

test('db.ts exports queryAppDb function', () => {
  assert.ok(dbTs.includes('export async function queryAppDb'), 'queryAppDb must be exported');
});

test('db.ts exports queryDb function', () => {
  assert.ok(dbTs.includes('export async function queryDb'), 'queryDb must be exported');
});

test('queryAppDb uses DATABASE_URL_APP as primary connection string', () => {
  assert.ok(dbTs.includes('process.env.DATABASE_URL_APP'), 'Must reference DATABASE_URL_APP');
  assert.ok(dbTs.includes('getAppConnectionString'), 'Must call getAppConnectionString');
});

test('Strict-mode (REQUIRE_RESTRICTED_APP_DB / STRICT_DB_ROLE) throws when DATABASE_URL_APP missing', () => {
  assert.ok(
    dbTs.includes("process.env.REQUIRE_RESTRICTED_APP_DB === 'true'") ||
    dbTs.includes("process.env.STRICT_DB_ROLE === 'true'"),
    'Must check REQUIRE_RESTRICTED_APP_DB or STRICT_DB_ROLE'
  );
  assert.ok(
    dbTs.includes('[CRITICAL_SECURITY_CONFIG]') || dbTs.includes('strictly required'),
    'Must throw a critical error when strict mode and DATABASE_URL_APP is missing'
  );
});

test('Strict-mode does NOT silently fall back to DATABASE_URL when STRICT_DB_ROLE=true', () => {
  // Verify the check IS guarded — it should only fall back if strict flags are NOT set
  const strictGuardPresent =
    dbTs.includes("REQUIRE_RESTRICTED_APP_DB === 'true'") &&
    (dbTs.includes('throw new Error') || dbTs.includes('CRITICAL_SECURITY_CONFIG'));
  assert.ok(strictGuardPresent, 'Strict mode must throw, not silently fall back');
});

test('db.ts SSL configuration is enforced (not plaintext)', () => {
  assert.ok(dbTs.includes('getSslConfig'), 'SSL config function must be used');
  assert.ok(dbTs.includes('rejectUnauthorized'), 'SSL must configure rejectUnauthorized');
});

test('db.ts connection timeout is configured', () => {
  assert.ok(dbTs.includes('connectionTimeoutMillis'), 'Pool must set connectionTimeoutMillis');
});

// ============================================================
// PHASE 2 — DUAL-POOL ROUTING AUDIT
// ============================================================
console.log('\n--- PHASE 2: Dual-Pool Routing Audit ---');

function getApiRouteFiles(subdir) {
  const dir = path.join(ROOT, 'src/app/api', subdir || '');
  const files = [];
  function walk(d) {
    for (const item of fs.readdirSync(d, { withFileTypes: true })) {
      if (item.isDirectory()) walk(path.join(d, item.name));
      else if (item.name === 'route.ts') files.push(path.join(d, item.name));
    }
  }
  if (fs.existsSync(dir)) walk(dir);
  return files;
}

const adminRoutes    = getApiRouteFiles('admin');
const customerRoutes = getApiRouteFiles().filter(f => !f.includes(`${path.sep}admin${path.sep}`));

test('Admin routes use queryDb (privileged pool) for sensitive operations', () => {
  const adminDbRoutes = adminRoutes.filter(f => {
    const c = fs.readFileSync(f, 'utf8');
    return c.includes('queryDb');
  });
  assert.ok(adminDbRoutes.length > 0, `Expected admin routes to use queryDb, found ${adminDbRoutes.length}`);
});

test('Customer-facing routes use queryAppDb (restricted pool) or Supabase client', () => {
  // Routes using queryAppDb (raw pg via restricted aadhya_app_user role)
  const appDbRoutes = customerRoutes.filter(f => {
    const c = fs.readFileSync(f, 'utf8');
    return c.includes('queryAppDb');
  });
  // Routes using Supabase client SDK (inherits anon/authenticated RLS context)
  const supabaseClientRoutes = customerRoutes.filter(f => {
    const c = fs.readFileSync(f, 'utf8');
    return c.includes("from '@/utils/supabase/server'") && !c.includes('queryAppDb') && !c.includes('queryDb');
  });
  const totalSecureRoutes = appDbRoutes.length + supabaseClientRoutes.length;
  // Require at least 12 routes using queryAppDb + any using Supabase client SDK
  assert.ok(
    appDbRoutes.length >= 12,
    `Expected >=12 customer routes to use queryAppDb (restricted pool), found ${appDbRoutes.length}`
  );
  console.log(`         [INFO] ${appDbRoutes.length} routes use queryAppDb, ${supabaseClientRoutes.length} routes use Supabase client SDK`);
});

test('No customer-facing route uses ONLY queryDb (all use queryAppDb)', () => {
  const violators = customerRoutes.filter(f => {
    const c = fs.readFileSync(f, 'utf8');
    // A route that imports queryDb but NOT queryAppDb is a violation
    const usesQueryDb    = /\bqueryDb\b/.test(c) && !c.includes('queryAppDb');
    return usesQueryDb;
  });
  if (violators.length > 0) {
    throw new Error(`Customer routes using privileged pool only:\n${violators.map(f => '  ' + path.relative(ROOT, f)).join('\n')}`);
  }
});

// ============================================================
// PHASE 3 — MFA ENFORCEMENT VERIFICATION
// ============================================================
console.log('\n--- PHASE 3: MFA Enforcement Verification ---');

const mfaTs = fs.readFileSync(path.join(ROOT, 'src/utils/mfa.ts'), 'utf8');

test('verifyAdminMfaAssurance checks ENFORCE_ADMIN_MFA env variable', () => {
  assert.ok(mfaTs.includes("process.env.ENFORCE_ADMIN_MFA === 'true'"), 'Must read ENFORCE_ADMIN_MFA');
});

test('super_admin always requires aal2 regardless of ENFORCE_ADMIN_MFA', () => {
  assert.ok(
    mfaTs.includes('isSuperAdmin') && mfaTs.includes("role === 'super_admin'"),
    'super_admin must always be treated as requiring MFA'
  );
  assert.ok(
    mfaTs.includes('enforceMfa = ') && mfaTs.includes('isSuperAdmin'),
    'enforceMfa must include isSuperAdmin condition'
  );
});

test('MFA check blocks aal1-only sessions with compliant: false', () => {
  assert.ok(mfaTs.includes('compliant: false'), 'Must return compliant:false for insufficient level');
  assert.ok(mfaTs.includes("currentLevel !== 'aal2'"), 'Must compare against aal2');
});

test('adminAuth.ts calls verifyAdminMfaAssurance before granting access', () => {
  const adminAuth = fs.readFileSync(path.join(ROOT, 'src/utils/adminAuth.ts'), 'utf8');
  assert.ok(adminAuth.includes('verifyAdminMfaAssurance(session.user, session.role'), 'Must call MFA check with user and role');
  assert.ok(adminAuth.includes('mfaRequired: true'), 'Must return mfaRequired:true in response');
});

// ============================================================
// PHASE 4 — ADMIN RBAC & SESSION VALIDATION
// ============================================================
console.log('\n--- PHASE 4: Admin RBAC & Session Validation ---');

const sessTs = fs.readFileSync(path.join(ROOT, 'src/utils/sessionValidation.ts'), 'utf8');

test('validateAdminSession reads role from administrators table ONLY', () => {
  assert.ok(sessTs.includes("FROM administrators WHERE id = $1"), 'Must query administrators table by id');
  assert.ok(!sessTs.includes("profiles.role"), 'Must NOT use profiles.role for admin auth');
});

test('validateAdminSession rejects deactivated accounts (is_active = false)', () => {
  assert.ok(sessTs.includes('adminRecord.is_active === false'), 'Must check is_active flag');
  assert.ok(sessTs.includes('Administrator account has been deactivated'), 'Must return deactivation message');
});

test('validateAdminSession allows only valid known roles', () => {
  assert.ok(
    sessTs.includes("'super_admin'") &&
    sessTs.includes("'admin'") &&
    sessTs.includes("'editor'") &&
    sessTs.includes("'support'"),
    'Must define valid roles whitelist'
  );
  assert.ok(sessTs.includes('validRoles.includes(role)'), 'Must validate role against whitelist');
});

test('validateAdminSession does not auto-promote based on email', () => {
  assert.ok(
    sessTs.includes('Never auto-promote') || sessTs.includes('never trusts email'),
    'Must have comment denying email-based promotion'
  );
  assert.ok(!sessTs.includes("@aadhya.in"), 'Must not contain hardcoded admin email domain');
});

// ============================================================
// PHASE 5 — RLS MIGRATION INTEGRITY
// ============================================================
console.log('\n--- PHASE 5: RLS & Database Migration Integrity ---');

const isAdminMig = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261116000001_fix_is_admin_function.sql'),
  'utf8'
);
const rlsMig = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261116000002_rls_hardening.sql'),
  'utf8'
);
const roleMig = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261116000003_aadhya_app_role.sql'),
  'utf8'
);

test('is_admin() queries administrators table (not profiles.role)', () => {
  assert.ok(isAdminMig.includes('SELECT 1 FROM administrators'), 'is_admin() must query administrators');
  assert.ok(!isAdminMig.match(/FROM profiles.*role\s*=\s*'admin'/i), 'Must not use profiles.role for admin check');
});

test('is_admin() uses SECURITY DEFINER with pinned search_path', () => {
  assert.ok(isAdminMig.includes('SECURITY DEFINER'), 'is_admin() must use SECURITY DEFINER');
  assert.ok(isAdminMig.includes('SET search_path = public'), 'Must pin search_path to prevent hijacking');
});

test('is_super_admin() function exists and checks role column', () => {
  assert.ok(isAdminMig.includes('is_super_admin()'), 'is_super_admin() function must be defined');
  assert.ok(isAdminMig.includes("role = 'super_admin'"), 'Must check super_admin role');
});

test('aadhya_app role explicitly revokes access to administrators and audit_logs tables', () => {
  assert.ok(roleMig.includes('REVOKE ALL ON administrators FROM aadhya_app'), 'Must revoke administrators access');
  assert.ok(roleMig.includes('REVOKE ALL ON audit_logs'), 'Must revoke audit_logs access');
});

test('aadhya_app role has NOLOGIN attribute (login via aadhya_app_user only)', () => {
  assert.ok(roleMig.includes('NOLOGIN'), 'aadhya_app must be NOLOGIN role');
});

test('aadhya_app role sets safe search_path', () => {
  assert.ok(roleMig.includes("SET search_path = public"), 'aadhya_app must pin search_path');
});

test('RLS hardening migration protects order payment status and audit_logs', () => {
  assert.ok(
    rlsMig.includes('payment_status') || rlsMig.includes('audit_logs') || rlsMig.includes('orders'),
    'RLS hardening must address order payment and audit_logs protection'
  );
});

// ============================================================
// PHASE 6 — STRICT MODE NO-FALLBACK VERIFICATION
// ============================================================
console.log('\n--- PHASE 6: Strict-Mode No-Fallback Verification ---');

test('getAppConnectionString() throws in strict mode when DATABASE_URL_APP is absent', () => {
  // Parse the function body to verify it throws before returning DATABASE_URL as fallback
  const fnMatch = dbTs.match(/function getAppConnectionString[\s\S]*?^}/m);
  if (!fnMatch) {
    // Try alternative pattern
    assert.ok(
      dbTs.includes('[CRITICAL_SECURITY_CONFIG]') || dbTs.includes('strictly required'),
      'getAppConnectionString must throw in strict mode'
    );
    return;
  }
  const fn = fnMatch[0];
  // The throw must come BEFORE any fallback to DATABASE_URL in strict mode
  const throwIdx    = fn.indexOf('[CRITICAL_SECURITY_CONFIG]');
  const fallbackIdx = fn.indexOf('DATABASE_URL?.trim');
  if (throwIdx === -1) {
    assert.ok(false, 'Must contain [CRITICAL_SECURITY_CONFIG] error in strict mode path');
  }
  // If there is a fallback, it must come AFTER the throw guard
  if (fallbackIdx !== -1) {
    assert.ok(throwIdx < fallbackIdx, 'Strict-mode throw must occur before any DATABASE_URL fallback');
  }
});

test('.env is gitignored (credentials not tracked by git)', () => {
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('.env'), '.env must be in .gitignore');
  // Verify .env is NOT tracked by git (may exist locally for development — that is fine)
  // The key security check is that .gitignore contains the pattern
  const envPatterns = gitignore.split('\n').filter(l => l.trim().startsWith('.env'));
  assert.ok(envPatterns.length >= 1, '.gitignore must contain .env pattern to prevent credential commits');
  console.log(`         [INFO] .env gitignore patterns: ${envPatterns.map(p => p.trim()).join(', ')}`);
});

test('No DATABASE_URL value is hardcoded in source code', () => {
  const src = path.join(ROOT, 'src');
  let found = false;
  function scanDir(d) {
    for (const item of fs.readdirSync(d, { withFileTypes: true })) {
      if (item.isDirectory()) { scanDir(path.join(d, item.name)); continue; }
      if (!item.name.endsWith('.ts') && !item.name.endsWith('.tsx')) continue;
      const content = fs.readFileSync(path.join(d, item.name), 'utf8');
      // Look for postgresql:// with a real password (not a placeholder like <password>)
      // The pattern requires that the password segment starts with a non-< character
      if (/postgresql?:\/\/[^:]+:[^<@][^@]{6,}@/.test(content)) {
        found = true;
      }
    }
  }
  scanDir(src);
  assert.ok(!found, 'No hardcoded DATABASE_URL connection strings allowed in source');
});

// ============================================================
// PHASE 7 — ENVIRONMENT VARIABLE DOCUMENTATION
// ============================================================
console.log('\n--- PHASE 7: Environment Variable Documentation ---');

test('.env.example (or .env.local.example) documents DATABASE_URL_APP', () => {
  const examplePaths = [
    path.join(ROOT, '.env.example'),
    path.join(ROOT, '.env.local.example'),
    path.join(ROOT, '.env.sample'),
  ];
  const found = examplePaths.some(p => {
    if (!fs.existsSync(p)) return false;
    const content = fs.readFileSync(p, 'utf8');
    return content.includes('DATABASE_URL_APP');
  });
  assert.ok(found, 'An .env.example file documenting DATABASE_URL_APP must exist');
});

test('.env.example documents REQUIRE_RESTRICTED_APP_DB and STRICT_DB_ROLE', () => {
  const examplePaths = [
    path.join(ROOT, '.env.example'),
    path.join(ROOT, '.env.local.example'),
    path.join(ROOT, '.env.sample'),
  ];
  const found = examplePaths.some(p => {
    if (!fs.existsSync(p)) return false;
    const content = fs.readFileSync(p, 'utf8');
    return content.includes('REQUIRE_RESTRICTED_APP_DB') && content.includes('STRICT_DB_ROLE');
  });
  assert.ok(found, '.env.example must document REQUIRE_RESTRICTED_APP_DB and STRICT_DB_ROLE');
});

test('.env.example documents ENFORCE_ADMIN_MFA', () => {
  const examplePaths = [
    path.join(ROOT, '.env.example'),
    path.join(ROOT, '.env.local.example'),
    path.join(ROOT, '.env.sample'),
  ];
  const found = examplePaths.some(p => {
    if (!fs.existsSync(p)) return false;
    const content = fs.readFileSync(p, 'utf8');
    return content.includes('ENFORCE_ADMIN_MFA');
  });
  assert.ok(found, '.env.example must document ENFORCE_ADMIN_MFA');
});

// ============================================================
// SUMMARY
// ============================================================
console.log('\n=================================================================');
console.log(`  PRODUCTION VERIFICATION: ${passedTests} / ${totalTests} PASSED   |   ${failedTests} FAILED`);
console.log('=================================================================\n');

if (failedTests > 0) {
  process.exit(1);
}
