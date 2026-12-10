/**
 * /api/admin/reset-password
 * ────────────────────────────────────────────────────────────────────────────
 * Server-side verification for the admin password reset flow.
 *
 * GET  — Verify that the Bearer token (from recovery session) belongs to an
 *         ACTIVE administrator. Called by the reset-password page before
 *         rendering the new-password form.
 *
 * Security model:
 * - Never reveals whether an email exists or not (generic errors only for
 *   non-admin cases).
 * - Inactive admin accounts are explicitly blocked — resetting a password
 *   cannot reactivate a deactivated account.
 * - MFA is NOT bypassed — after a successful reset the admin must log in
 *   normally (which enforces MFA if ENFORCE_ADMIN_MFA=true).
 * - No POST route here — the actual password update uses supabase.auth.updateUser()
 *   client-side within the recovery session context.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { queryDb } from '@/utils/db';
import { logSecurityEvent } from '@/utils/auditLogger';

export async function GET(request: Request) {
  try {
    const supabase = await createClient();

    // Extract Bearer token from the recovery session
    const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
    let user: any = null;

    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token) {
        const { data, error } = await supabase.auth.getUser(token);
        if (data?.user && !error) user = data.user;
      }
    }

    // Fall back to cookie session (for same-origin requests)
    if (!user) {
      const { data: { user: cookieUser }, error } = await supabase.auth.getUser();
      if (!error && cookieUser) user = cookieUser;
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired reset session.' },
        { status: 401 }
      );
    }

    // Check administrators table for active record
    const rows = await queryDb<{ is_active: boolean; role: string }>(
      `SELECT is_active, role FROM administrators WHERE id = $1`,
      [user.id]
    );

    if (!rows || rows.length === 0) {
      // Not an administrator — do not reveal this, just deny
      await logSecurityEvent({
        actorId: user.id,
        actorName: user.email,
        action: 'PASSWORD_RESET_DENIED_NO_ADMIN_RECORD',
        entity: 'admin_reset_password',
        details: { reason: 'No administrators record found' },
      }).catch(() => {});

      return NextResponse.json(
        { success: false, error: 'Password reset is not available for this account.' },
        { status: 403 }
      );
    }

    const admin = rows[0];

    if (admin.is_active === false) {
      // Explicitly blocked: inactive admin cannot recover access via password reset
      await logSecurityEvent({
        actorId: user.id,
        actorName: user.email,
        action: 'PASSWORD_RESET_DENIED_INACTIVE_ADMIN',
        entity: 'admin_reset_password',
        details: { reason: 'Administrator account is deactivated' },
      }).catch(() => {});

      return NextResponse.json(
        { success: false, inactive: true, error: 'Administrator account is deactivated.' },
        { status: 403 }
      );
    }

    // Audit: valid admin is accessing the reset page
    await logSecurityEvent({
      actorId: user.id,
      actorName: user.email,
      action: 'PASSWORD_RESET_VERIFIED',
      entity: 'admin_reset_password',
      details: { role: admin.role },
    }).catch(() => {});

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[admin/reset-password] GET error:', err);
    return NextResponse.json(
      { success: false, error: 'Internal server error.' },
      { status: 500 }
    );
  }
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
