import { NextResponse } from 'next/server';
import { queryDb } from '@/utils/db';
import { invalidateCache, invalidateCachePattern, CacheKeys } from '@/lib/cache';
import { requireAdmin } from '@/utils/adminAuth';
import { redis } from '@/lib/redis';

export async function GET(request: Request) {
  try {
    const auth = await requireAdmin(request, 'cms');
    if (!auth.authorized) return auth.response;

    const { searchParams } = new URL(request.url);
    const site = searchParams.get('site') === 'coins' ? 'coins' : 'fashion';

    const rows = await queryDb(`SELECT * FROM website_settings WHERE id = $1`, [site]);
    if (!rows || rows.length === 0) {
      // Seed default if empty
      await queryDb(`
        INSERT INTO website_settings (id, brand_name, contact_email, contact_phone, contact_address)
        VALUES ($1, 'AADHYA', 'support@aadhya.co', '+91 92847 77145', 'Heritage Boulevard, Mumbai, India')
        ON CONFLICT DO NOTHING
      `, [site]);
      const newRows = await queryDb(`SELECT * FROM website_settings WHERE id = $1`, [site]);
      return NextResponse.json({ success: true, settings: newRows[0] });
    }
    return NextResponse.json({ success: true, settings: rows[0] });
  } catch (err: any) {
    console.error('Error fetching website settings:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requireAdmin(request, 'cms');
    if (!auth.authorized) return auth.response;

    const { searchParams } = new URL(request.url);
    let site = searchParams.get('site');
    
    const body = await request.json();
    if (!site && body.site) site = body.site;
    if (site !== 'coins') site = 'fashion'; // default to fashion

    const {
      brand_name,
      logo_url,
      contact_email,
      contact_phone,
      contact_address,
      privacy_policy,
      refund_policy,
      terms_conditions,
      shipping_policy,
      social_links,
      quick_links,
      is_maintenance
    } = body;

    // 0. Ensure target site row exists before updating
    await queryDb(
      `INSERT INTO website_settings (id, brand_name, contact_email, contact_phone, contact_address)
       VALUES ($1, COALESCE($2, 'AADHYA'), COALESCE($3, 'support@aadhya.co'), COALESCE($4, '+91 92847 77145'), COALESCE($5, 'Heritage Boulevard, Mumbai, India'))
       ON CONFLICT (id) DO NOTHING`,
      [site, brand_name || null, contact_email || null, contact_phone || null, contact_address || null]
    );

    // 1. Update Common Fields across ALL sites
    if (is_maintenance !== undefined) {
      try {
        await queryDb(`
          UPDATE website_settings
          SET 
            brand_name = COALESCE($1, brand_name),
            logo_url = COALESCE($2, logo_url),
            contact_email = COALESCE($3, contact_email),
            contact_phone = COALESCE($4, contact_phone),
            contact_address = COALESCE($5, contact_address),
            social_links = COALESCE($6, social_links),
            is_maintenance = COALESCE($7, is_maintenance),
            updated_at = NOW()
        `, [
          brand_name,
          logo_url,
          contact_email,
          contact_phone,
          contact_address,
          social_links ? JSON.stringify(social_links) : null,
          Boolean(is_maintenance)
        ]);
      } catch (colErr: any) {
        if (colErr?.code === '42703' || /column .*is_maintenance.* does not exist/i.test(colErr?.message || '')) {
          await queryDb(`
            UPDATE website_settings
            SET 
              brand_name = COALESCE($1, brand_name),
              logo_url = COALESCE($2, logo_url),
              contact_email = COALESCE($3, contact_email),
              contact_phone = COALESCE($4, contact_phone),
              contact_address = COALESCE($5, contact_address),
              social_links = COALESCE($6, social_links),
              updated_at = NOW()
          `, [
            brand_name,
            logo_url,
            contact_email,
            contact_phone,
            contact_address,
            social_links ? JSON.stringify(social_links) : null
          ]);
        } else {
          throw colErr;
        }
      }
    } else {
      await queryDb(`
        UPDATE website_settings
        SET 
          brand_name = COALESCE($1, brand_name),
          logo_url = COALESCE($2, logo_url),
          contact_email = COALESCE($3, contact_email),
          contact_phone = COALESCE($4, contact_phone),
          contact_address = COALESCE($5, contact_address),
          social_links = COALESCE($6, social_links),
          updated_at = NOW()
      `, [
        brand_name,
        logo_url,
        contact_email,
        contact_phone,
        contact_address,
        social_links ? JSON.stringify(social_links) : null
      ]);
    }

    // 2. Update Policies and Quick Links ONLY for the selected site
    const result = await queryDb(`
      UPDATE website_settings
      SET 
        privacy_policy = COALESCE($1, privacy_policy),
        refund_policy = COALESCE($2, refund_policy),
        terms_conditions = COALESCE($3, terms_conditions),
        shipping_policy = COALESCE($4, shipping_policy),
        quick_links = COALESCE($5, quick_links),
        updated_at = NOW()
      WHERE id = $6
      RETURNING *
    `, [
      privacy_policy,
      refund_policy,
      terms_conditions,
      shipping_policy,
      quick_links ? JSON.stringify(quick_links) : null,
      site
    ]);

    try {
      await queryDb(`
        INSERT INTO audit_logs (action, entity, entity_id, details)
        VALUES ('UPDATE_WEBSITE_SETTINGS', 'website_settings', $1, $2)
      `, [site, JSON.stringify({ brand_name, contact_email, admin_id: auth.user.id })]);
    } catch (auditErr) {
      console.warn('Non-fatal audit log error on website settings update:', auditErr);
    }

    if (is_maintenance !== undefined) {
      try {
        await redis.set('aadhya:maintenance_mode', Boolean(is_maintenance));
      } catch (redisErr) {
        console.warn('Failed to update maintenance mode in Redis:', redisErr);
      }
    }

    // Invalidate Redis CMS and homepage caches immediately
    await invalidateCache(CacheKeys.cms('global'));
    await invalidateCache(CacheKeys.cms('fashion'));
    await invalidateCache(CacheKeys.cms('coins'));
    await invalidateCachePattern('aadhya:cache:*:cms*');
    await invalidateCachePattern('aadhya:cache:*:homepage*');
    await invalidateCachePattern('aadhya:cache:*:settings*');

    return NextResponse.json({
      success: true,
      message: 'Website settings updated successfully',
      settings: result[0]
    });
  } catch (err: any) {
    console.error('Error updating website settings:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
