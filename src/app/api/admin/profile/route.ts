import { NextResponse } from 'next/server';
import { queryDb } from '@/utils/db';
import { requireAdmin } from '@/utils/adminAuth';
import { createClient } from '@/utils/supabase/server';

/**
 * /api/admin/profile
 * ────────────────────────────────────────────────────────────────────────────
 * GET  — Return the authenticated administrator's profile data.
 *         Source of truth: administrators table ONLY.
 *         phone and avatar are stored in administrators (not profiles) to
 *         maintain strict customer/admin data separation.
 *
 * PUT  — Update administrator's displayable fields (name, phone, avatar,
 *         optionally password).
 *         All writes go to administrators table ONLY.
 *         Never creates or modifies a profiles row for admin users.
 */

export async function GET(request: Request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.authorized) return auth.response;

    const user = auth.user;

    // Fetch authoritative administrator record — all fields from administrators
    let adminRows;
    try {
      adminRows = await queryDb(
        `SELECT id, email, full_name, role, is_active, permissions, phone, avatar, created_at
         FROM administrators
         WHERE id = $1`,
        [user.id]
      );
    } catch (colErr: any) {
      // Graceful fallback if Migration 1 (phone/avatar columns) has not been applied yet
      if (colErr?.code === '42703' || /column .* does not exist/i.test(colErr?.message || '')) {
        adminRows = await queryDb(
          `SELECT id, email, full_name, role, is_active, permissions, created_at
           FROM administrators
           WHERE id = $1`,
          [user.id]
        );
      } else {
        throw colErr;
      }
    }

    const admin = adminRows && adminRows.length > 0 ? adminRows[0] : null;
    if (!admin) {
      return NextResponse.json(
        { success: false, error: 'Administrator record not found' },
        { status: 403 }
      );
    }

    // Derive first_name / last_name from full_name for profile page compatibility
    const nameParts = (admin.full_name || '').trim().split(/\s+/);
    const firstName = nameParts[0] || 'Admin';
    const lastName = nameParts.slice(1).join(' ') || '';

    return NextResponse.json({
      success: true,
      profile: {
        id: admin.id,
        email: admin.email || user.email,
        full_name: admin.full_name || user.user_metadata?.full_name || 'Admin',
        first_name: firstName,
        last_name: lastName,
        role: admin.role,
        permissions: admin.permissions || [],
        phone: admin.phone || '',
        avatar: admin.avatar || 'male',
        created_at: admin.created_at,
      },
    });
  } catch (err: any) {
    console.error('Error fetching admin profile:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.authorized) return auth.response;

    const user = auth.user;
    const body = await request.json();
    const { full_name, first_name, last_name, phone, avatar, password } = body;

    // Build canonical full_name
    const nameToSet =
      full_name ||
      (first_name ? `${first_name} ${last_name || ''}`.trim() : null);

    // ── Password change (optional) ─────────────────────────────────────────
    if (password) {
      if (typeof password !== 'string' || password.length < 8) {
        return NextResponse.json(
          { success: false, error: 'Password must be at least 8 characters long' },
          { status: 400 }
        );
      }
      const supabase = await createClient();
      const { error: pwdError } = await supabase.auth.updateUser({ password });
      if (pwdError) {
        return NextResponse.json({ success: false, error: pwdError.message }, { status: 400 });
      }
    }

    // ── Update administrators table ONLY ───────────────────────────────────
    // Builds a parameterized UPDATE for whichever fields are provided
    const updates: string[] = [];
    const params: any[] = [user.id]; // $1 = admin id
    let idx = 2;

    if (nameToSet) {
      updates.push(`full_name = $${idx++}`);
      params.push(nameToSet);
    }
    if (phone !== undefined) {
      updates.push(`phone = $${idx++}`);
      params.push(phone || null);
    }
    if (avatar !== undefined) {
      const validAvatars = ['male', 'female'];
      if (!validAvatars.includes(avatar)) {
        return NextResponse.json({ success: false, error: 'Invalid avatar value' }, { status: 400 });
      }
      updates.push(`avatar = $${idx++}`);
      params.push(avatar);
    }

    if (updates.length > 0) {
      updates.push('updated_at = NOW()');
      try {
        await queryDb(
          `UPDATE administrators SET ${updates.join(', ')} WHERE id = $1`,
          params
        );
      } catch (colErr: any) {
        if (colErr?.code === '42703' || /column .* does not exist/i.test(colErr?.message || '')) {
          // Graceful fallback if Migration 1 (phone/avatar columns) has not been applied yet
          const fallbackUpdates: string[] = [];
          const fallbackParams: any[] = [user.id];
          if (nameToSet) {
            fallbackUpdates.push('full_name = $2');
            fallbackParams.push(nameToSet);
          }
          if (fallbackUpdates.length > 0) {
            fallbackUpdates.push('updated_at = NOW()');
            await queryDb(
              `UPDATE administrators SET ${fallbackUpdates.join(', ')} WHERE id = $1`,
              fallbackParams
            );
          }
        } else {
          throw colErr;
        }
      }
    }

    // NOTE: We deliberately do NOT touch the profiles table for admin users.
    // Admin data lives exclusively in the administrators table.

    return NextResponse.json({ success: true, message: 'Profile updated successfully' });
  } catch (err: any) {
    console.error('Error updating admin profile:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
