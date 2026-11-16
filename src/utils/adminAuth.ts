/**
 * adminAuth.ts — Centralized admin authentication & granular RBAC guard
 * 
 * All admin API routes MUST call requireAdmin(), requirePermission(), or requireSuperAdmin() at the top.
 * Authentication source of truth: administrators table (never profiles.role or email lists).
 */

import { NextResponse } from 'next/server';
import { validateAdminSession, hasPermission } from '@/utils/sessionValidation';

export type AdminAuthResult =
  | { authorized: true; user: any; role: string; permissions?: any }
  | { authorized: false; response: NextResponse };

/**
 * Require any authenticated and active administrator.
 * Optionally verifies resource permissions if `resource` is provided.
 */
export async function requireAdmin(request: Request, resource?: string): Promise<AdminAuthResult> {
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

  // Check granular resource permission if specified
  if (resource) {
    const isAllowed = hasPermission(session.role, resource);
    if (!isAllowed) {
      return {
        authorized: false,
        response: NextResponse.json(
          { success: false, error: `Forbidden: Role '${session.role}' lacks permission for '${resource}'` },
          { status: 403 }
        ),
      };
    }
  }

  return { authorized: true, user: session.user, role: session.role };
}

/**
 * Require specific resource permission (e.g. 'products', 'users', 'orders', 'revenue', 'cms').
 */
export async function requirePermission(request: Request, resource: string): Promise<AdminAuthResult> {
  return requireAdmin(request, resource);
}

/**
 * Require super_admin role specifically.
 * Used for admin management, role provisioning, and platform-level operations.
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
