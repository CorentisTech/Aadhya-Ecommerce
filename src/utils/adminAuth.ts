/**
 * adminAuth.ts — Centralized admin authentication guard
 * 
 * All admin API routes MUST call requireAdmin() or requireSuperAdmin() at the top.
 * Authentication source of truth: administrators table (never profiles.role or email lists).
 */

import { NextResponse } from 'next/server';
import { validateAdminSession } from '@/utils/sessionValidation';

export type AdminAuthResult =
  | { authorized: true; user: any; role: string }
  | { authorized: false; response: NextResponse };

/**
 * Require any authenticated admin (super_admin, admin, editor, support).
 * Returns { authorized: true, user, role } on success.
 * Returns { authorized: false, response } with a 401/403 NextResponse on failure.
 */
export async function requireAdmin(request: Request): Promise<AdminAuthResult> {
  const session = await validateAdminSession(request);
  if (!session.valid) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: session.error || 'Unauthorized' },
        { status: (session as any).status || 401 }
      ),
    };
  }
  return { authorized: true, user: session.user, role: session.role };
}

/**
 * Require super_admin role specifically.
 * Returns { authorized: true, user, role } on success.
 * Returns { authorized: false, response } with a 403 NextResponse on failure.
 */
export async function requireSuperAdmin(request: Request): Promise<AdminAuthResult> {
  const result = await requireAdmin(request);
  if (!result.authorized) return result;

  if (result.role !== 'super_admin') {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Forbidden: Super Admin access required' },
        { status: 403 }
      ),
    };
  }
  return result;
}
