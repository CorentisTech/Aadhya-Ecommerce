import { NextResponse } from 'next/server';
import { queryDb } from '@/utils/db';
import { requireAdmin } from '@/utils/adminAuth';
import { createClient } from '@/utils/supabase/server';

export async function GET(request: Request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.authorized) return auth.response;

    const user = auth.user;

    // Fetch authoritative administrator record
    const adminRows = await queryDb(
      `SELECT id, email, full_name, role, is_active, permissions, created_at 
       FROM administrators 
       WHERE id = $1`,
      [user.id]
    );

    const admin = adminRows && adminRows.length > 0 ? adminRows[0] : null;
    if (!admin) {
      return NextResponse.json({ success: false, error: 'Administrator record not found' }, { status: 403 });
    }

    // Optional profile extra info
    const profileRows = await queryDb(
      `SELECT phone, avatar FROM profiles WHERE id = $1`,
      [user.id]
    );
    const profileExtra = profileRows && profileRows.length > 0 ? profileRows[0] : {};

    return NextResponse.json({
      success: true,
      profile: {
        id: admin.id,
        email: admin.email || user.email,
        full_name: admin.full_name || user.user_metadata?.full_name || 'Admin',
        role: admin.role,
        permissions: admin.permissions || [],
        phone: profileExtra.phone || '',
        avatar: profileExtra.avatar || 'male',
        created_at: admin.created_at
      }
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

    const nameToSet = full_name || (first_name ? `${first_name} ${last_name || ''}`.trim() : null);

    if (password) {
      if (typeof password !== 'string' || password.length < 8) {
        return NextResponse.json({ 
          success: false, 
          error: 'Password must be at least 8 characters long' 
        }, { status: 400 });
      }
      const supabase = await createClient();
      const { error: pwdError } = await supabase.auth.updateUser({ password });
      if (pwdError) {
        return NextResponse.json({ success: false, error: pwdError.message }, { status: 400 });
      }
    }

    // Update administrator full_name
    if (nameToSet) {
      await queryDb(
        `UPDATE administrators SET full_name = $1, updated_at = NOW() WHERE id = $2`,
        [nameToSet, user.id]
      );
    }

    // Update profile record for phone/avatar
    await queryDb(`
      INSERT INTO profiles (id, first_name, last_name, phone, avatar, updated_at)
      VALUES ($1, COALESCE($2, 'Admin'), COALESCE($3, ''), $4, $5, NOW())
      ON CONFLICT (id) DO UPDATE SET
        first_name = COALESCE($2, profiles.first_name),
        last_name = COALESCE($3, profiles.last_name),
        phone = COALESCE($4, profiles.phone),
        avatar = COALESCE($5, profiles.avatar),
        updated_at = NOW()
    `, [user.id, first_name || nameToSet, last_name || '', phone || null, avatar || 'male']);

    return NextResponse.json({ success: true, message: 'Profile updated successfully' });

  } catch (err: any) {
    console.error('Error updating admin profile:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
