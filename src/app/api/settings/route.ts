import { NextResponse } from 'next/server';
import { queryAppDb } from '@/utils/db';
import { getOrSetCache, CacheKeys, CACHE_TTL } from '@/lib/cache';

export async function GET() {
  try {
    const settings = await getOrSetCache(
      CacheKeys.cms('global'),
      async () => {
        const rows = await queryAppDb(`SELECT * FROM website_settings WHERE id = 'fashion' OR id = 'default' ORDER BY CASE WHEN id = 'fashion' THEN 1 ELSE 2 END LIMIT 1`);
        if (!rows || rows.length === 0) {
          return {
            brand_name: 'AADHYA',
            contact_email: 'support@aadhya.co',
            contact_phone: '+91 92847 77145',
            contact_address: 'Heritage Boulevard, Luxury Avenue, Mumbai, Maharashtra 400001, India',
            social_links: { instagram: '#', facebook: '#', youtube: '#' },
            quick_links: [],
            is_maintenance: false
          };
        }
        return rows[0];
      },
      CACHE_TTL.CMS
    );

    return NextResponse.json({ success: true, settings });
  } catch (err: any) {
    console.error('Error fetching public website settings:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
