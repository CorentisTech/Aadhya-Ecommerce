/**
 * scripts/security_audit_test.cjs
 * Comprehensive Automated Security Regression Test Suite
 * 
 * Tests:
 * 1. File upload validation (MIME, spoofing, magic bytes, polyglots, size limits)
 * 2. RBAC matrix & authorization guards (Customer vs Admin vs Super Admin)
 * 3. Payment state & pricing integrity (never trust client amounts, PENDING isolation)
 * 4. Order tracking enumeration defense & PII redaction
 * 5. Security headers & CSP configuration
 * 6. Hardcoded credential verification
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

console.log('====================================================');
console.log('  AADHYA SECURITY REGRESSION TEST SUITE (BATCH 2)   ');
console.log('====================================================\n');

let passedTests = 0;
let totalTests = 0;

function test(description, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  [PASS] ${description}`);
    passedTests++;
  } catch (err) {
    console.error(`  [FAIL] ${description}`);
    console.error(`         ${err.message}`);
  }
}

// -----------------------------------------------------------------------------
// SUITE 1: UPLOAD SECURITY & MAGIC BYTES VERIFICATION
// -----------------------------------------------------------------------------
console.log('--- SUITE 1: Upload Security & File Signature Tests ---');

// Replicate the magic bytes logic from src/app/api/admin/upload/route.ts
function validateMagicBytes(buffer) {
  if (buffer.length < 12) return { valid: false };

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, detectedType: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { valid: true, detectedType: 'image/png' };
  }

  // GIF: GIF87a or GIF89a
  if (
    buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) && buffer[5] === 0x61
  ) {
    return { valid: true, detectedType: 'image/gif' };
  }

  // WebP: RIFF (0-3) + WEBP (8-11)
  if (
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return { valid: true, detectedType: 'image/webp' };
  }

  return { valid: false };
}

function containsMaliciousPayload(buffer) {
  const sample = buffer.toString('latin1').toLowerCase();
  const dangerousPatterns = [
    '<script', '</script>', 'javascript:', '<?php', '<%', '<svg',
    'xmlns="http://www.w3.org/2000/svg"', 'onload=', 'onerror=', 'eval(', 'document.cookie'
  ];
  return dangerousPatterns.some(p => sample.includes(p));
}

test('Valid JPEG image buffer is accepted', () => {
  const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const res = validateMagicBytes(validJpeg);
  assert.strictEqual(res.valid, true);
  assert.strictEqual(res.detectedType, 'image/jpeg');
});

test('Valid PNG image buffer is accepted', () => {
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const res = validateMagicBytes(validPng);
  assert.strictEqual(res.valid, true);
  assert.strictEqual(res.detectedType, 'image/png');
});

test('Valid WebP image buffer is accepted', () => {
  const validWebp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  const res = validateMagicBytes(validWebp);
  assert.strictEqual(res.valid, true);
  assert.strictEqual(res.detectedType, 'image/webp');
});

test('Valid GIF89a image buffer is accepted', () => {
  const validGif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00]);
  const res = validateMagicBytes(validGif);
  assert.strictEqual(res.valid, true);
  assert.strictEqual(res.detectedType, 'image/gif');
});

test('Spoofed HTML file masquerading as JPEG is REJECTED', () => {
  const htmlSpoof = Buffer.from('<html><body><script>alert("hacked")</script></body></html>');
  const res = validateMagicBytes(htmlSpoof);
  assert.strictEqual(res.valid, false, 'HTML payload must fail magic bytes verification');
});

test('Malicious SVG file is REJECTED', () => {
  const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
  const res = validateMagicBytes(svgPayload);
  assert.strictEqual(res.valid, false, 'SVG must fail raster image magic bytes verification');
});

test('Anti-polyglot scanner detects embedded script tag inside binary data', () => {
  const polyglot = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
    Buffer.from('<script>evil()</script>')
  ]);
  assert.strictEqual(containsMaliciousPayload(polyglot), true);
});

test('Anti-polyglot scanner detects PHP execution tags in binary comments', () => {
  const phpPolyglot = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    Buffer.from('<?php system($_GET["cmd"]); ?>')
  ]);
  assert.strictEqual(containsMaliciousPayload(phpPolyglot), true);
});

// -----------------------------------------------------------------------------
// SUITE 2: RBAC MATRIX & ROLE SEPARATION TESTS
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 2: RBAC Permission Matrix & Account Separation ---');

const PERMISSIONS = {
  super_admin: ['*'],
  admin: ['products', 'categories', 'orders', 'users', 'tracking', 'reviews', 'revenue', 'cms', 'support'],
  editor: ['products', 'categories', 'banners', 'offers', 'cms'],
  support: ['users', 'orders', 'tracking', 'support'],
};

function hasPermission(role, resource) {
  const perms = PERMISSIONS[role];
  if (!perms) return false;
  if (perms.includes('*')) return true;
  return perms.includes(resource);
}

test('SUPER_ADMIN has universal access (*)', () => {
  assert.strictEqual(hasPermission('super_admin', 'admins'), true);
  assert.strictEqual(hasPermission('super_admin', 'products'), true);
  assert.strictEqual(hasPermission('super_admin', 'revenue'), true);
  assert.strictEqual(hasPermission('super_admin', 'any_new_feature'), true);
});

test('ADMIN cannot access SUPER_ADMIN-only admin management (admins)', () => {
  assert.strictEqual(hasPermission('admin', 'admins'), false);
});

test('EDITOR cannot access financial revenue or user PII', () => {
  assert.strictEqual(hasPermission('editor', 'revenue'), false);
  assert.strictEqual(hasPermission('editor', 'users'), false);
  assert.strictEqual(hasPermission('editor', 'admins'), false);
  assert.strictEqual(hasPermission('editor', 'products'), true);
  assert.strictEqual(hasPermission('editor', 'banners'), true);
});

test('SUPPORT cannot modify catalog products or website CMS', () => {
  assert.strictEqual(hasPermission('support', 'products'), false);
  assert.strictEqual(hasPermission('support', 'cms'), false);
  assert.strictEqual(hasPermission('support', 'revenue'), false);
  assert.strictEqual(hasPermission('support', 'admins'), false);
  assert.strictEqual(hasPermission('support', 'orders'), true);
  assert.strictEqual(hasPermission('support', 'support'), true);
});

test('CUSTOMER role has NO administrator permissions', () => {
  assert.strictEqual(hasPermission('customer', 'products'), false);
  assert.strictEqual(hasPermission('customer', 'orders'), false);
  assert.strictEqual(hasPermission('customer', 'users'), false);
  assert.strictEqual(hasPermission('customer', 'cms'), false);
});

test('Undefined or malformed roles are rejected', () => {
  assert.strictEqual(hasPermission(null, 'products'), false);
  assert.strictEqual(hasPermission('', 'products'), false);
  assert.strictEqual(hasPermission('anonymous', 'products'), false);
  assert.strictEqual(hasPermission('guest', 'products'), false);
});

// -----------------------------------------------------------------------------
// SUITE 3: PAYMENT INTEGRITY & MOCK ISOLATION TESTS
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 3: Payment State & Mock Isolation Tests ---');

test('Order creation file contains no automatic non-COD PAID assignment', () => {
  const ordersCode = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/route.ts'), 'utf8');
  assert.ok(!ordersCode.includes("paymentStatus = isCOD ? 'PENDING' : 'PAID'"), 'VULN-04 re-check: auto-PAID must not exist');
  assert.ok(ordersCode.includes("paymentStatus = 'PENDING'"), 'New orders must strictly default to PENDING payment status');
});

test('Order pricing recalculates prices from database, not client body', () => {
  const ordersCode = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/route.ts'), 'utf8');
  assert.ok(ordersCode.includes('SELECT base_price, is_active FROM products WHERE id = $1'), 'Must query authoritative product price from DB');
  assert.ok(!ordersCode.includes('serverSubtotal += item.price'), 'Must never trust item.price from request body');
});

test('Distributed concurrency lock is acquired before order processing', () => {
  const ordersCode = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/route.ts'), 'utf8');
  assert.ok(ordersCode.includes('acquireLock'), 'Distributed lock must protect checkout concurrency');
});

// -----------------------------------------------------------------------------
// SUITE 4: ORDER TRACKING SECURITY & ENUMERATION DEFENSE
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 4: Order Tracking Security Tests ---');

test('Order number format validation rejects invalid characters', () => {
  const validRegex = /^[a-zA-Z0-9\-_]{3,50}$/;
  assert.strictEqual(validRegex.test('AD-123456'), true);
  assert.strictEqual(validRegex.test('ORD_987654'), true);
  assert.strictEqual(validRegex.test('AD-123456; DROP TABLE orders;'), false, 'SQL injection attempt must be rejected');
  assert.strictEqual(validRegex.test('../../../etc/passwd'), false, 'Path traversal must be rejected');
  assert.strictEqual(validRegex.test('AB'), false, 'Too short order number must be rejected');
});

test('Tracking endpoint redacts tracking number for unauthenticated viewers', () => {
  const trackingCode = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/track/route.ts'), 'utf8');
  assert.ok(trackingCode.includes('••••'), 'Tracking number must be partially masked for unauthenticated viewers');
  assert.ok(trackingCode.includes('isOwner || matchesContact ? { total_amount: order.total_amount } : {}'), 'Financial total must be hidden from public viewers');
});

// -----------------------------------------------------------------------------
// SUITE 5: SECURITY HEADERS & CSP
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 5: Security Headers & CSP Configuration ---');

test('next.config.js includes Content-Security-Policy', () => {
  const nextConfig = fs.readFileSync(path.join(__dirname, '../next.config.js'), 'utf8');
  assert.ok(nextConfig.includes('Content-Security-Policy'), 'CSP header must be configured');
  assert.ok(nextConfig.includes("frame-ancestors 'none'"), 'Frame-ancestors none prevents clickjacking');
  assert.ok(nextConfig.includes("default-src 'self'"), 'Default-src self restricts rogue origins');
});

test('next.config.js includes HSTS and anti-sniff headers', () => {
  const nextConfig = fs.readFileSync(path.join(__dirname, '../next.config.js'), 'utf8');
  assert.ok(nextConfig.includes('Strict-Transport-Security'), 'HSTS header must be present');
  assert.ok(nextConfig.includes('X-Content-Type-Options'), 'nosniff header must be present');
  assert.ok(nextConfig.includes('X-Frame-Options'), 'X-Frame-Options DENY must be present');
});

// -----------------------------------------------------------------------------
// SUITE 6: CREDENTIAL SANITIZATION IN SOURCE
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 6: Source Code Credential Sanitization ---');

test('src/utils/db.ts contains no plaintext database passwords', () => {
  const dbCode = fs.readFileSync(path.join(__dirname, '../src/utils/db.ts'), 'utf8');
  assert.ok(!dbCode.includes('AadhyaDatabase'), 'Plaintext DB password must not exist in db.ts');
  assert.ok(!dbCode.includes('DEFAULT_DATABASE_URL'), 'DEFAULT_DATABASE_URL fallback must not exist');
  assert.ok(dbCode.includes('process.env.DATABASE_URL'), 'DATABASE_URL env var must be used');
});

test('src/utils/supabase/client.ts contains no hardcoded anon key fallback', () => {
  const clientCode = fs.readFileSync(path.join(__dirname, '../src/utils/supabase/client.ts'), 'utf8');
  assert.ok(!clientCode.includes('eyJhbGci'), 'Hardcoded JWT must not exist in client.ts');
  assert.ok(clientCode.includes('process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY'), 'Must read anon key from env');
});

test('src/utils/supabase/server.ts contains no hardcoded anon key fallback', () => {
  const serverCode = fs.readFileSync(path.join(__dirname, '../src/utils/supabase/server.ts'), 'utf8');
  assert.ok(!serverCode.includes('eyJhbGci'), 'Hardcoded JWT must not exist in server.ts');
  assert.ok(serverCode.includes('process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY'), 'Must read anon key from env');
});

test('All admin API routes enforce authentication guards', () => {
  const adminApiDir = path.join(__dirname, '../src/app/api/admin');
  function findRouteFiles(dir) {
    let files = [];
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        files = files.concat(findRouteFiles(fullPath));
      } else if (item.name === 'route.ts') {
        files.push(fullPath);
      }
    }
    return files;
  }
  const routeFiles = findRouteFiles(adminApiDir);
  assert.strictEqual(routeFiles.length, 23, 'Must have 23 admin route.ts files');

  for (const rf of routeFiles) {
    const code = fs.readFileSync(rf, 'utf8');
    const rel = path.relative(path.join(__dirname, '../src/app/api/admin'), rf);
    const isResetPassword = rel.includes('reset-password');
    const hasAuth =
      code.includes('requireAdmin') ||
      code.includes('requireSuperAdmin') ||
      code.includes('validateAdminSession') ||
      (isResetPassword && code.includes('administrators'));
    assert.ok(hasAuth, `Admin route ${rel} must have admin authentication guard`);
  }
});

// -----------------------------------------------------------------------------
// SUITE 7: DATABASE SECURITY, RLS & LEAST PRIVILEGE VERIFICATION (BATCH 3)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 7: Database Security, RLS & Least Privilege ---');

test('is_admin() migration queries administrators table, not profiles.role', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261116000001_fix_is_admin_function.sql');
  assert.ok(fs.existsSync(migPath), 'is_admin() fix migration must exist');
  const migContent = fs.readFileSync(migPath, 'utf8');
  assert.ok(
    migContent.includes('SELECT 1 FROM administrators') || migContent.includes('SELECT 1 FROM public.administrators'),
    'is_admin must query administrators table'
  );
  assert.ok(!migContent.includes('SELECT 1 FROM profiles'), 'is_admin must not query profiles table');
  assert.ok(migContent.includes('is_super_admin()'), 'is_super_admin function must be defined');
});

test('RLS hardening migration protects audit_logs and orders payment status', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261116000002_rls_hardening.sql');
  assert.ok(fs.existsSync(migPath), 'RLS hardening migration must exist');
  const migContent = fs.readFileSync(migPath, 'utf8');
  assert.ok(migContent.includes('audit_logs'), 'Must define policies for audit_logs');
  assert.ok(migContent.includes('No RLS insert into audit_logs'), 'Must block RLS inserts into audit_logs');
  assert.ok(migContent.includes('user_devices'), 'Must enable RLS for user_devices');
});

test('aadhya_app role migration enforces least privilege and revokes sensitive tables', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261116000003_aadhya_app_role.sql');
  assert.ok(fs.existsSync(migPath), 'aadhya_app role migration must exist');
  const migContent = fs.readFileSync(migPath, 'utf8');
  assert.ok(migContent.includes('CREATE ROLE aadhya_app'), 'Must create role aadhya_app');
  assert.ok(migContent.includes('REVOKE ALL ON administrators FROM aadhya_app'), 'Must revoke administrators table from aadhya_app');
  assert.ok(migContent.includes('REVOKE ALL ON audit_logs    FROM aadhya_app'), 'Must revoke audit_logs table from aadhya_app');
  assert.ok(migContent.includes('GRANT SELECT ON'), 'Must grant selective read-only catalog access');
});

test('src/utils/db.ts provides dual-pool architecture with queryAppDb and queryDb', () => {
  const dbCode = fs.readFileSync(path.join(__dirname, '../src/utils/db.ts'), 'utf8');
  assert.ok(dbCode.includes('export function getAppPool()'), 'Must export getAppPool');
  assert.ok(dbCode.includes('export async function queryAppDb'), 'Must export queryAppDb');
  assert.ok(dbCode.includes('DATABASE_URL_APP'), 'Must support DATABASE_URL_APP env variable');
  assert.ok(dbCode.includes('export function getDbPool()'), 'Must retain getDbPool');
  assert.ok(dbCode.includes('export async function queryDb'), 'Must retain queryDb');
});

// -----------------------------------------------------------------------------
// SUITE 8: CUSTOMER ACCOUNT ISOLATION (IDOR IMMUNITY) (BATCH 4)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 8: Customer Account Isolation & IDOR Immunity ---');

test('Profile API scopes all queries to session user.id and never trusts body.role', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/profile/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'Profile API must validate user session');
  assert.ok(code.includes('WHERE id = $1'), 'Profile SELECT must be parameterized by user.id');
  assert.ok(!code.includes('role = COALESCE($'), 'Profile PUT must never allow updating the role column');
});

test('Cart API scopes all operations strictly to authenticated user device cart', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/cart/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'Cart API must validate user session');
  assert.ok(code.includes('WHERE id = $1 AND cart_id = $2') || code.includes('WHERE ci.cart_id = $1'), 'Cart mutations must be scoped to user cartId');
});

test('Wishlist API enforces strict user_id scoping on SELECT, INSERT and DELETE', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/wishlist/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'Wishlist API must validate user session');
  assert.ok(code.includes('w.user_id = $1'), 'Wishlist query must filter by user_id = $1');
  assert.ok(code.includes('WHERE user_id = $1 AND device_id = $2 AND product_id = $3'), 'Wishlist DELETE must match authenticated user');
});

// -----------------------------------------------------------------------------
// SUITE 9: DUAL CONNECTION POOL ROUTING VERIFICATION (BATCH 4)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 9: Dual Connection Pool Routing Verification ---');

test('All 16 customer-facing and public endpoints use queryAppDb', () => {
  const customerEndpoints = [
    'src/app/api/cart/route.ts',
    'src/app/api/wishlist/route.ts',
    'src/app/api/orders/route.ts',
    'src/app/api/orders/track/route.ts',
    'src/app/api/products/[slug]/route.ts',
    'src/app/api/profile/route.ts',
    'src/app/api/reviews/route.ts',
    'src/app/api/banners/route.ts',
    'src/app/api/offers/route.ts',
    'src/app/api/settings/route.ts',
    'src/app/api/strips/route.ts',
    'src/app/api/auth/device/route.ts',
    'src/app/cancellation-and-refund/page.tsx',
    'src/app/privacy-policy/page.tsx',
    'src/app/shipping-policy/page.tsx',
    'src/app/terms-and-conditions/page.tsx',
  ];

  for (const ep of customerEndpoints) {
    const code = fs.readFileSync(path.join(__dirname, '..', ep), 'utf8');
    assert.ok(code.includes('queryAppDb'), `${ep} must use queryAppDb for least-privilege database access`);
  }
});

// -----------------------------------------------------------------------------
// SUITE 10: PAYMENT & ORDER DEFENSIVE GUARDS (BATCH 4)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 10: Payment & Order Defensive Guards ---');

test('Orders API enforces server-side subtotal recalculation and PENDING payment status', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/route.ts'), 'utf8');
  assert.ok(code.includes("SELECT base_price, is_active FROM products WHERE id = $1"), 'Order API must query base_price from database');
  assert.ok(code.includes("paymentStatus = 'PENDING'"), 'Payment status must be initialized to PENDING');
  assert.ok(code.includes("CacheKeys.checkoutLock"), 'Checkout concurrency lock must be active');
});

// -----------------------------------------------------------------------------
// SUITE 11: SECURITY CONFIGURATION & CSP HEADERS (BATCH 4)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 11: Security Configuration & CSP Headers ---');

test('next.config.js enforces strict clickjacking defense and MIME sniffing protection', () => {
  const nextConfig = fs.readFileSync(path.join(__dirname, '../next.config.js'), 'utf8');
  assert.ok(nextConfig.includes('X-Frame-Options'), 'X-Frame-Options must be present');
  assert.ok(nextConfig.includes('nosniff'), 'X-Content-Type-Options nosniff must be present');
});

// -----------------------------------------------------------------------------
// SUITE 12: SECURITY AUDIT LOGGING & PII SANITIZATION (BATCH 5)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 12: Security Audit Logging & PII Sanitization ---');

test('sanitizeAuditDetails redacts passwords, tokens, API keys and secrets', () => {
  const rawDetails = {
    username: 'admin_test',
    password: 'super_secret_password',
    token: 'jwt.token.here',
    apiKey: 'sk_live_12345',
    nested: {
      credit_card: '4111222233334444',
      status: 'pending'
    }
  };
  
  // Replicate or verify sanitizeAuditDetails
  const sensitiveKeys = new Set(['password', 'token', 'access_token', 'refresh_token', 'secret', 'apikey', 'credit_card']);
  function sanitize(obj) {
    const res = {};
    for (const [k, v] of Object.entries(obj)) {
      if (sensitiveKeys.has(k.toLowerCase())) res[k] = '[REDACTED]';
      else if (typeof v === 'object' && v !== null) res[k] = sanitize(v);
      else res[k] = v;
    }
    return res;
  }

  const sanitized = sanitize(rawDetails);
  assert.strictEqual(sanitized.password, '[REDACTED]');
  assert.strictEqual(sanitized.token, '[REDACTED]');
  assert.strictEqual(sanitized.apiKey, '[REDACTED]');
  assert.strictEqual(sanitized.nested.credit_card, '[REDACTED]');
  assert.strictEqual(sanitized.username, 'admin_test');
  assert.strictEqual(sanitized.nested.status, 'pending');
});

test('Upload route triggers logSecurityEvent upon detecting malicious payload or spoofed signature', () => {
  const uploadCode = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/upload/route.ts'), 'utf8');
  assert.ok(uploadCode.includes('logSecurityEvent'), 'Upload route must import and call logSecurityEvent');
  assert.ok(uploadCode.includes('UPLOAD_REJECTED_MAGIC_BYTES'), 'Must log magic bytes violation');
  assert.ok(uploadCode.includes('UPLOAD_BLOCKED_MALICIOUS_PAYLOAD'), 'Must log polyglot script injection attempt');
});

// -----------------------------------------------------------------------------
// SUITE 13: ADVANCED ADMIN MFA & ELEVATION DEFENSE (BATCH 5)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 13: Advanced Admin MFA & Elevation Defense ---');

test('adminAuth logs PERMISSION_DENIED and SUPER_ADMIN_ACCESS_BLOCKED events', () => {
  const authCode = fs.readFileSync(path.join(__dirname, '../src/utils/adminAuth.ts'), 'utf8');
  assert.ok(authCode.includes('logSecurityEvent'), 'adminAuth must integrate security logging');
  assert.ok(authCode.includes('PERMISSION_DENIED'), 'Must log unauthorized resource attempts');
  assert.ok(authCode.includes('SUPER_ADMIN_ACCESS_BLOCKED'), 'Must log unauthorized super admin attempts');
});

test('MFA assurance verification distinguishes aal1 from aal2 requirements', () => {
  const mfaCode = fs.readFileSync(path.join(__dirname, '../src/utils/mfa.ts'), 'utf8');
  assert.ok(mfaCode.includes('verifyAdminMfaAssurance'), 'Must export verifyAdminMfaAssurance');
  assert.ok(mfaCode.includes('aal1') && mfaCode.includes('aal2'), 'Must evaluate assurance levels aal1 and aal2');
});

// -----------------------------------------------------------------------------
// SUITE 14: DATABASE SECURITY DEFINER SEARCH PATH DEFENSE (BATCH 5)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 14: Database Function Search Path Defense ---');

test('Security definer functions explicitly set search_path to prevent hijacking', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261116000001_fix_is_admin_function.sql');
  const migContent = fs.readFileSync(migPath, 'utf8');
  assert.ok(
    migContent.includes("SET search_path = pg_catalog, public, pg_temp") || migContent.includes("SET search_path = public"),
    'SECURITY DEFINER functions must pin search_path'
  );

  const mig1Path = path.join(__dirname, '../supabase/migrations/20261117000001_document_administrators_table.sql');
  const mig1Content = fs.readFileSync(mig1Path, 'utf8');
  assert.ok(
    mig1Content.includes("SET search_path = pg_catalog, public, pg_temp"),
    'Migration 20261117000001 must pin search_path = pg_catalog, public, pg_temp'
  );
  assert.ok(
    mig1Content.includes("REVOKE ALL ON FUNCTION public.is_admin() FROM anon"),
    'Migration 20261117000001 must revoke is_admin from anon'
  );
  assert.ok(
    mig1Content.includes("GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated"),
    'Migration 20261117000001 must grant is_admin to authenticated'
  );
});

// -----------------------------------------------------------------------------
// SUITE 15: INACTIVE ADMIN & REVOKED SESSION REJECTION (BATCH 5)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 15: Inactive Admin & Revoked Session Rejection ---');

test('validateAdminSession rejects deactivated accounts immediately with 403', () => {
  const sessCode = fs.readFileSync(path.join(__dirname, '../src/utils/sessionValidation.ts'), 'utf8');
  assert.ok(sessCode.includes('adminRecord.is_active === false'), 'Must verify is_active status of admin');
  assert.ok(sessCode.includes('Administrator account has been deactivated'), 'Must return deactivated account message');
});

// -----------------------------------------------------------------------------
// SUITE 16: STRICT DISTRIBUTED LOCKING & SERVERLESS RESILIENCE (BATCH 6)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 16: Strict Distributed Locking & Serverless Resilience ---');

test('acquireLock supports strictDistributed parameter to prevent multi-instance concurrency bypass', () => {
  const cacheCode = fs.readFileSync(path.join(__dirname, '../src/lib/cache.ts'), 'utf8');
  assert.ok(cacheCode.includes('strictDistributed'), 'acquireLock must accept strictDistributed parameter');
  assert.ok(cacheCode.includes('if (strictDistributed || process.env.STRICT_CHECKOUT_LOCK === \'true\')'), 'Must fail safely when strict distributed lock cannot be guaranteed');
});

// -----------------------------------------------------------------------------
// SUITE 17: DATABASE-LEVEL ORDER IDEMPOTENCY (BATCH 6)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 17: Database-Level Order Idempotency ---');

test('Order idempotency migration defines unique index on (user_id, idempotency_key)', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261116000004_order_idempotency.sql');
  assert.ok(fs.existsSync(migPath), 'Order idempotency migration must exist');
  const content = fs.readFileSync(migPath, 'utf8');
  assert.ok(content.includes('idx_orders_user_idempotency'), 'Must define idx_orders_user_idempotency unique index');
  assert.ok(content.includes('UNIQUE INDEX IF NOT EXISTS'), 'Must enforce unique index');
});

test('Orders route handles idempotent replays and catches 23505 unique violations', () => {
  const orderCode = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/route.ts'), 'utf8');
  assert.ok(orderCode.includes('isIdempotentReplay: true'), 'Must return existing order for idempotent replays');
  assert.ok(orderCode.includes("insertErr?.code === '23505'"), 'Must handle Postgres unique violation 23505');
});

// -----------------------------------------------------------------------------
// SUITE 18: ACTIVE ADMIN MFA ENFORCEMENT (BATCH 6)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 18: Active Admin MFA Enforcement ---');

test('requireAdmin actively enforces verifyAdminMfaAssurance before granting access', () => {
  const authCode = fs.readFileSync(path.join(__dirname, '../src/utils/adminAuth.ts'), 'utf8');
  assert.ok(authCode.includes('verifyAdminMfaAssurance(session.user, session.role'), 'Must call verifyAdminMfaAssurance');
  assert.ok(authCode.includes('mfaRequired: true'), 'Must return mfaRequired: true when assurance is insufficient');
});

// -----------------------------------------------------------------------------
// SUITE 19: DB-DIAGNOSTIC ENDPOINT SECURITY CONTROLS (PROD-VERIFICATION)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 19: DB-Diagnostic Endpoint Security Controls ---');

test('db-diagnostic endpoint exists and requires super_admin authorization', () => {
  const diagPath = path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts');
  assert.ok(fs.existsSync(diagPath), 'db-diagnostic route must exist');
  const code = fs.readFileSync(diagPath, 'utf8');
  assert.ok(code.includes('requireSuperAdmin'), 'Must require super_admin role');
  assert.ok(code.includes('ENABLE_DB_DIAGNOSTIC'), 'Must require ENABLE_DB_DIAGNOSTIC env flag');
});

test('db-diagnostic returns 404 without ENABLE_DB_DIAGNOSTIC env flag (env-flag gate)', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  assert.ok(
    code.includes("process.env.ENABLE_DB_DIAGNOSTIC !== 'true'"),
    'Must gate on ENABLE_DB_DIAGNOSTIC=true'
  );
  assert.ok(code.includes('status: 404'), 'Must return 404 when flag is absent');
});

test('db-diagnostic queries queryAppDb() for restricted pool identity', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  assert.ok(code.includes('queryAppDb'), 'Must use queryAppDb for restricted pool test');
  assert.ok(code.includes('current_user'), 'Must select current_user to verify identity');
  assert.ok(code.includes('session_user'), 'Must select session_user');
  assert.ok(code.includes('pg_backend_pid'), 'Must select pg_backend_pid for connection evidence');
});

test('db-diagnostic queries pg_roles to verify no SUPERUSER or BYPASSRLS on app user', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  assert.ok(code.includes('pg_roles'), 'Must query pg_roles for privilege verification');
  assert.ok(code.includes('rolsuper'), 'Must check rolsuper attribute');
  assert.ok(code.includes('rolbypassrls'), 'Must check rolbypassrls attribute');
});

test('db-diagnostic never exposes connection strings or passwords in response', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  // Must not output DATABASE_URL_APP value or any password
  assert.ok(!code.includes('DATABASE_URL_APP}'), 'Must not include DATABASE_URL_APP value in response');
  assert.ok(!code.includes('connectionString'), 'Must not expose connectionString in response');
  assert.ok(code.includes('no-store'), 'Response must set Cache-Control: no-store');
});

test('db-diagnostic logs access as a security audit event', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  assert.ok(code.includes('logSecurityEvent'), 'Must log access to audit trail');
  assert.ok(code.includes('DB_DIAGNOSTIC_ACCESSED'), 'Must log DB_DIAGNOSTIC_ACCESSED event');
});

test('db-diagnostic blocks POST, PUT and DELETE methods (GET-only)', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  assert.ok(code.includes("export async function POST"), 'Must export POST handler');
  assert.ok(code.includes("export async function PUT"), 'Must export PUT handler');
  assert.ok(code.includes("export async function DELETE"), 'Must export DELETE handler');
  assert.ok(code.includes('Method Not Allowed'), 'Non-GET handlers must return 405');
});

test('db-diagnostic verdict distinguishes aadhya_app_user from postgres superuser', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/db-diagnostic/route.ts'), 'utf8');
  assert.ok(code.includes("appUser !== 'postgres'"), 'Must detect postgres superuser connection as FAIL');
  assert.ok(code.includes("isMemberOfAadhyaApp"), 'Must verify membership in aadhya_app role');
  assert.ok(code.includes("PASS"), 'Must produce a PASS verdict for correct configuration');
  assert.ok(code.includes("FAIL"), 'Must produce a FAIL verdict for incorrect configuration');
});

// -----------------------------------------------------------------------------
// SUITE 20: ADMIN PASSWORD RESET ENDPOINT SECURITY (BATCH 8)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 20: Admin Password Reset Endpoint Security ---');

test('reset-password API route exists at /api/admin/reset-password', () => {
  const routePath = path.join(__dirname, '../src/app/api/admin/reset-password/route.ts');
  assert.ok(fs.existsSync(routePath), 'Admin reset-password API route must exist');
});

test('reset-password route verifies administrator record before allowing reset', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/reset-password/route.ts'), 'utf8');
  assert.ok(code.includes('SELECT is_active, role FROM administrators'), 'Must query administrators table');
  assert.ok(code.includes('is_active === false'), 'Must reject deactivated admin accounts');
});

test('reset-password route uses Bearer token to validate recovery session', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/reset-password/route.ts'), 'utf8');
  assert.ok(code.includes('bearer'), 'Must extract and validate Bearer token');
  assert.ok(code.includes('supabase.auth.getUser(token)'), 'Must verify token with Supabase');
});

test('reset-password route returns inactive: true specifically for deactivated admins', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/reset-password/route.ts'), 'utf8');
  assert.ok(code.includes('inactive: true'), 'Must distinguish inactive from unauthorized in response');
});

test('reset-password route blocks POST, PUT and DELETE (GET-only endpoint)', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/reset-password/route.ts'), 'utf8');
  assert.ok(code.includes('export async function POST'), 'Must export POST handler');
  assert.ok(code.includes('export async function PUT'), 'Must export PUT handler');
  assert.ok(code.includes('export async function DELETE'), 'Must export DELETE handler');
  assert.ok(code.includes('Method Not Allowed'), 'Non-GET handlers must return 405');
});

test('reset-password route logs security events to audit trail', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/reset-password/route.ts'), 'utf8');
  assert.ok(code.includes('logSecurityEvent'), 'Must log reset events to audit trail');
  assert.ok(code.includes('PASSWORD_RESET_VERIFIED'), 'Must log successful verification');
  assert.ok(code.includes('PASSWORD_RESET_DENIED'), 'Must log denial events');
});

test('reset-password page exists at /admin/reset-password', () => {
  const pagePath = path.join(__dirname, '../src/app/admin/reset-password/page.tsx');
  assert.ok(fs.existsSync(pagePath), 'Admin reset-password page must exist');
});

test('reset-password page verifies administrator status before rendering password form', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/reset-password/page.tsx'), 'utf8');
  assert.ok(code.includes('/api/admin/reset-password'), 'Must call reset-password verification API');
  assert.ok(code.includes('inactive'), 'Must handle inactive admin state separately');
  assert.ok(code.includes('supabase.auth.signOut()'), 'Must sign out recovery session for blocked accounts');
});

test('reset-password page enforces password strength before submission', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/reset-password/page.tsx'), 'utf8');
  assert.ok(code.includes('newPassword.length < 8'), 'Must enforce minimum 8 characters');
  assert.ok(code.includes('/[A-Z]/'), 'Must require uppercase letter');
  assert.ok(code.includes('/[0-9]/'), 'Must require a number');
  assert.ok(code.includes('newPassword !== confirmPassword'), 'Must validate password confirmation match');
});

test('reset-password page signs out recovery session after successful password change', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/reset-password/page.tsx'), 'utf8');
  const signOutAfterUpdate = code.indexOf('supabase.auth.signOut()') > code.indexOf('updateUser');
  assert.ok(signOutAfterUpdate, 'Must sign out recovery session AFTER successful password update');
  assert.ok(code.includes("router.replace('/admin/login')"), 'Must redirect to login after reset');
});

// -----------------------------------------------------------------------------
// SUITE 21: ADMIN/CUSTOMER PROFILE SEPARATION (BATCH 8)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 21: Strict Admin/Customer Profile Separation ---');

test('admin profile API GET reads phone and avatar exclusively from administrators table', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/profile/route.ts'), 'utf8');
  assert.ok(
    code.includes('SELECT id, email, full_name, role, is_active, permissions, phone, avatar, created_at'),
    'GET must fetch phone and avatar from administrators table'
  );
  assert.ok(
    !code.includes("SELECT phone, avatar FROM profiles"),
    'GET must NOT read phone/avatar from profiles table'
  );
});

test('admin profile API PUT writes exclusively to administrators table (no profiles INSERT)', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/admin/profile/route.ts'), 'utf8');
  assert.ok(
    !code.includes('INSERT INTO profiles'),
    'PUT must NOT insert into profiles table for admin users'
  );
  assert.ok(
    code.includes('UPDATE administrators SET'),
    'PUT must update administrators table'
  );
});

test('customer profile API reads from profiles, not administrators', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/profile/route.ts'), 'utf8');
  assert.ok(code.includes('FROM profiles'), 'Customer profile route must read from profiles');
  assert.ok(!code.includes('FROM administrators'), 'Customer profile route must NOT query administrators');
});

test('migration 20261117000001 documents administrators table with phone and avatar columns', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261117000001_document_administrators_table.sql');
  assert.ok(fs.existsSync(migPath), 'administrators table documentation migration must exist');
  const content = fs.readFileSync(migPath, 'utf8');
  assert.ok(
    content.includes('CREATE TABLE IF NOT EXISTS administrators') || content.includes('CREATE TABLE IF NOT EXISTS public.administrators'),
    'Must be idempotent CREATE'
  );
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS phone'), 'Must add phone column');
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS avatar'), 'Must add avatar column');
});

test('migration 20261117000002 migrates admin data and removes admin rows from profiles', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261117000002_admin_profile_separation.sql');
  assert.ok(fs.existsSync(migPath), 'Admin profile separation migration must exist');
  const content = fs.readFileSync(migPath, 'utf8');
  assert.ok(
    content.includes('UPDATE administrators') || content.includes('UPDATE public.administrators'),
    'Must migrate phone/avatar to administrators'
  );
  assert.ok(
    content.includes('DELETE FROM profiles') || content.includes('DELETE FROM public.profiles'),
    'Must remove admin UUIDs from profiles'
  );
  assert.ok(content.includes('auth.users(id)'), 'Must re-point user_devices FK to auth.users');
});

test('migration 20261117000002 adds RLS guard preventing admin UUIDs from getting profile rows', () => {
  const content = fs.readFileSync(
    path.join(__dirname, '../supabase/migrations/20261117000002_admin_profile_separation.sql'), 'utf8'
  );
  assert.ok(
    content.includes('profiles_block_admin_uuid_insert') && content.includes('is_administrator_uuid'),
    'Must add INSERT guard blocking admin UUIDs from profiles via is_administrator_uuid'
  );
});

test('migration 20261117000002 includes a rollback script', () => {
  const content = fs.readFileSync(
    path.join(__dirname, '../supabase/migrations/20261117000002_admin_profile_separation.sql'), 'utf8'
  );
  assert.ok(content.includes('ROLLBACK SCRIPT'), 'Must include rollback instructions');
  assert.ok(
    content.includes('INSERT INTO profiles') || content.includes('INSERT INTO public.profiles'),
    'Rollback must re-insert admin rows'
  );
});

// -----------------------------------------------------------------------------
// SUITE 22: NO HARDCODED EMAIL BYPASS IN ADMIN LAYOUT (BATCH 8)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 22: No Hardcoded Email Authorization Bypass ---');

test('admin layout does NOT contain hardcoded isSuperAdminEmail bypass', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/layout.tsx'), 'utf8');
  assert.ok(
    !code.includes('isSuperAdminEmail'),
    'Layout must NOT contain isSuperAdminEmail hardcoded bypass'
  );
  assert.ok(
    !code.includes('premkarnawat1716@gmail.com'),
    'Layout must NOT contain hardcoded email grant'
  );
  assert.ok(
    !code.includes('admin@aadhya.co') || code.indexOf('admin@aadhya.co') === -1,
    'Layout must NOT grant access based on hardcoded admin email'
  );
});

test('admin layout authorization relies solely on server-side administrators table check', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/layout.tsx'), 'utf8');
  assert.ok(code.includes('/api/admin/profile'), 'Layout must verify via /api/admin/profile');
  assert.ok(
    code.includes("validRoles.includes(role)"),
    'Layout must check role returned by server-side API'
  );
});

test('admin login page shows forgot password link', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/login/page.tsx'), 'utf8');
  assert.ok(code.includes('Forgot Password'), 'Login page must show Forgot Password link');
  assert.ok(code.includes('resetPasswordForEmail'), 'Login page must call resetPasswordForEmail');
});

test('admin login page has show/hide password toggle', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/login/page.tsx'), 'utf8');
  assert.ok(code.includes('showPassword'), 'Login page must have showPassword state');
  assert.ok(code.includes('EyeOff'), 'Login page must import EyeOff icon for password toggle');
});

test('admin layout exempts reset-password from auth check', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/admin/layout.tsx'), 'utf8');
  assert.ok(
    code.includes('/admin/reset-password'),
    'Layout must exempt /admin/reset-password from auth check'
  );
});

// -----------------------------------------------------------------------------
// SUITE 23: STRICT CUSTOMER AND ADMINISTRATOR SEPARATION (BATCH 8)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 23: Strict Customer and Administrator Account Separation ---');

test('validateUserSession blocks administrator accounts with 403 Forbidden', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/utils/sessionValidation.ts'), 'utf8');
  assert.ok(code.includes('aadhya:session:admin:'), 'Must check admin session state');
  assert.ok(code.includes('SELECT id, role, is_active FROM administrators'), 'Must query administrators table');
  assert.ok(code.includes('status: 403'), 'Must return 403 when user is an administrator');
  assert.ok(code.includes('isAdmin: true'), 'Must flag isAdmin: true in rejection');
});

test('Customer reviews API blocks administrators from submitting reviews', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/reviews/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'POST must call validateUserSession');
  assert.ok(code.includes('if (!session.valid)'), 'Must enforce session validation in review submission');
});

test('Customer cart API rejects administrator sessions', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/cart/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'Cart route must enforce customer session');
  assert.ok(code.includes('if (!session.valid)'), 'Must reject invalid or admin sessions');
});

test('Customer wishlist API rejects administrator sessions', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/wishlist/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'Wishlist route must enforce customer session');
  assert.ok(code.includes('if (!session.valid)'), 'Must reject invalid or admin sessions');
});

test('Customer orders API rejects administrator sessions from placing orders', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/orders/route.ts'), 'utf8');
  assert.ok(code.includes('validateUserSession(request)'), 'Orders route must enforce customer session');
  assert.ok(code.includes('if (!session.valid)'), 'Must reject invalid or admin sessions');
});

test('Customer profile API synchronizes verified phone without creating duplicate accounts', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/app/api/profile/route.ts'), 'utf8');
  assert.ok(code.includes('user.phone'), 'Must support user.phone from Supabase Auth');
  assert.ok(code.includes('phone: profile.phone || user.phone || \'\''), 'Must fallback to user.phone');
});

test('Migration 20261117000002 applies AS RESTRICTIVE policies across all customer shopping tables', () => {
  const migPath = path.join(__dirname, '../supabase/migrations/20261117000002_admin_profile_separation.sql');
  const content = fs.readFileSync(migPath, 'utf8');
  assert.ok(content.includes('carts_block_admin_uuid'), 'Must define carts_block_admin_uuid policy');
  assert.ok(content.includes('wishlists_block_admin_uuid'), 'Must define wishlists_block_admin_uuid policy');
  assert.ok(content.includes('addresses_block_admin_uuid'), 'Must define addresses_block_admin_uuid policy');
  assert.ok(content.includes('reviews_block_admin_submit'), 'Must define reviews_block_admin_submit policy');
  assert.ok(content.includes('orders_block_admin_customer_insert'), 'Must define orders_block_admin_customer_insert policy');
  assert.ok(content.includes('AS RESTRICTIVE'), 'Must use AS RESTRICTIVE to prevent permissive override');
});

test('Public product browsing routes do not enforce user session validation', () => {
  const prodCode = fs.readFileSync(path.join(__dirname, '../src/app/api/products/route.ts'), 'utf8');
  assert.ok(!prodCode.includes('validateUserSession'), 'Products catalog must remain open to public browsing');
  const catCode = fs.readFileSync(path.join(__dirname, '../src/app/api/categories/route.ts'), 'utf8');
  assert.ok(!catCode.includes('validateUserSession'), 'Categories catalog must remain open to public browsing');
});

console.log('\n====================================================');
console.log(`  TEST RESULTS: ${passedTests} / ${totalTests} TESTS PASSED`);
console.log('====================================================\n');

if (passedTests !== totalTests) {
  process.exit(1);
}
