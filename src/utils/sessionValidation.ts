import { createClient } from '@/utils/supabase/server';
import { queryDb } from '@/utils/db';
import { getCache, setCache, CACHE_TTL } from '@/lib/cache';

export async function validateUserSession(request: Request) {
  const supabase = await createClient();
  let user: any = null;

  // 1. Check Bearer token from Authorization header if present
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.substring(7).trim();
    if (token) {
      try {
        const { data, error } = await supabase.auth.getUser(token);
        if (data?.user && !error) user = data.user;
      } catch {}
    }
  }

  // 2. Fall back to cookie session
  if (!user) {
    const { data: { user: cookieUser }, error: authError } = await supabase.auth.getUser();
    if (!authError && cookieUser) user = cookieUser;
  }

  if (!user) {
    return { valid: false, error: 'Unauthorized', status: 401 } as const;
  }

  // STRICT ACCOUNT SEPARATION:
  // Administrators must NEVER hold customer shopping accounts, create carts, or place orders.
  const adminCacheKey = `aadhya:session:admin:${user.id}`;
  try {
    let isStaff = false;
    const cachedAdmin = await getCache<any>(adminCacheKey);
    if (cachedAdmin) {
      if (cachedAdmin.is_admin === true || cachedAdmin.role) {
        isStaff = true;
      }
    } else {
      const rows = await queryDb(
        'SELECT id, role, is_active FROM administrators WHERE id = $1',
        [user.id]
      );
      if (rows && rows.length > 0) {
        isStaff = true;
        await setCache(adminCacheKey, { is_admin: true, role: rows[0].role, is_active: rows[0].is_active }, 300);
      } else {
        // Cache non-admin status for 5 minutes to avoid redundant DB roundtrips on customer requests
        await setCache(adminCacheKey, { is_admin: false, not_admin: true }, 300);
      }
    }

    if (isStaff) {
      return {
        valid: false,
        error: 'Administrator accounts are strictly prohibited from holding customer accounts, shopping carts, or placing orders.',
        status: 403,
        isAdmin: true
      } as const;
    }
  } catch (err) {
    console.warn('[SECURITY] Admin check warning in customer session validation:', err);
  }

  // Get device id from header OR cookie
  let deviceId = request.headers.get('x-device-id');
  
  if (!deviceId) {
    // Try to read from cookie
    const cookieHeader = request.headers.get('cookie') || '';
    const match = cookieHeader.match(/aadhya_device_id=([^;]+)/);
    if (match) deviceId = match[1];
  }

  if (!deviceId) {
    // No device id available - allow request but skip device check
    // This handles initial page loads before device registration
    return { valid: true, user, deviceId: null } as const;
  }

  // 1-ACTIVE-DEVICE CHECK (Redis accelerated with Supabase DB fallback)
  const sessionCacheKey = `aadhya:session:device:${user.id}:${deviceId}`;
  try {
    // 1. Check Redis cache first
    const cachedState = await getCache<{ isActive: boolean }>(sessionCacheKey);
    if (cachedState !== null) {
      if (!cachedState.isActive) {
        return { valid: false, error: 'Session Revoked. Your account was signed in on another device.', status: 403, revoked: true } as const;
      }
      return { valid: true, user, deviceId } as const;
    }

    // 2. Cache miss / evicted -> Authoritative query from DB
    const rows = await queryDb(
      'SELECT is_active FROM user_devices WHERE user_id = $1 AND device_id = $2',
      [user.id, deviceId]
    );

    const isActive = rows && rows.length > 0 ? rows[0].is_active !== false : true;

    // Cache state in Redis with 10-day TTL (accelerator only)
    await setCache(sessionCacheKey, { isActive }, CACHE_TTL.SESSION_DEVICE);

    if (rows && rows.length > 0 && rows[0].is_active === false) {
      return { valid: false, error: 'Session Revoked. Your account was signed in on another device.', status: 403, revoked: true } as const;
    }
  } catch (err) {
    console.error('Device validation error:', err);
    // Fail-safe: Don't block requests if Redis or device table query encounters a transient error
  }

  return { valid: true, user, deviceId } as const;
}

// Admin-specific validation: checks user is authenticated against dedicated administrators table
// SECURITY: Role authority comes from administrators table ONLY. No email-based auto-promotion.
export async function validateAdminSession(request?: Request) {
  const supabase = await createClient();
  let user: any = null;
  let verifiedToken: string | null = null;

  // 1. Try Bearer token from request Authorization header if present
  if (request) {
    const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token) {
        try {
          const { data, error } = await supabase.auth.getUser(token);
          if (data?.user && !error) {
            user = data.user;
            verifiedToken = token;
          }
        } catch {}
      }
    }
  }

  // 2. Fall back to cookie session
  if (!user) {
    const { data: { user: cookieUser }, error: authError } = await supabase.auth.getUser();
    if (!authError && cookieUser) user = cookieUser;
  }

  if (!user) {
    return { valid: false, error: 'Unauthorized', status: 401 } as const;
  }

  // Extract authoritative MFA Assurance Level (aal1 / aal2) from verified JWT or session
  let aal: string | undefined;
  if (verifiedToken) {
    try {
      const parts = verifiedToken.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (payload?.aal === 'aal1' || payload?.aal === 'aal2') {
          aal = payload.aal;
        }
      }
    } catch {}
  }
  if (!aal) {
    try {
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aalData?.currentLevel) {
        aal = aalData.currentLevel;
      }
    } catch {}
  }

  const userEmail = (user.email || '').toLowerCase().trim();

  // Check role from dedicated administrators table ONLY (Redis accelerated)
  const adminCacheKey = `aadhya:session:admin:${user.id}`;
  try {
    let adminRecord = await getCache<{ role: string; is_active: boolean; permissions: any }>(adminCacheKey);

    if (!adminRecord) {
      const rows = await queryDb(
        'SELECT id, email, full_name, role, is_active, permissions FROM administrators WHERE id = $1 OR email = $2',
        [user.id, userEmail]
      );

      // SECURITY: Never auto-promote based on email. Admin must have an explicit DB record.
      if (!rows || rows.length === 0) {
        return { valid: false, error: 'No administrator record found', status: 403 } as const;
      }

      adminRecord = rows[0];

      // Cache admin role for 5 minutes
      if (adminRecord) {
        await setCache(adminCacheKey, adminRecord, 300);
      }
    }

    if (!adminRecord) {
      return { valid: false, error: 'No administrator record found', status: 403 } as const;
    }

    if (adminRecord.is_active === false) {
      return { valid: false, error: 'Administrator account has been deactivated', status: 403 } as const;
    }

    const role = (adminRecord.role || '').toLowerCase().trim();
    const validRoles = ['super_admin', 'admin', 'editor', 'support'];

    if (!validRoles.includes(role)) {
      return { valid: false, error: 'Insufficient admin permissions', status: 403 } as const;
    }

    return { valid: true, user, role, aal } as const;
  } catch (err) {
    console.error('Admin validation error:', err);
    return { valid: false, error: 'Internal error during validation', status: 500 } as const;
  }
}

// Permission matrix
const PERMISSIONS: Record<string, string[]> = {
  super_admin: ['*'],
  admin: ['products', 'categories', 'orders', 'users', 'tracking', 'reviews', 'revenue', 'cms', 'support'],
  editor: ['products', 'categories', 'banners', 'offers', 'cms'],
  support: ['users', 'orders', 'tracking', 'support'],
};

export function hasPermission(role: string, resource: string): boolean {
  const perms = PERMISSIONS[role];
  if (!perms) return false;
  if (perms.includes('*')) return true;
  return perms.includes(resource);
}
