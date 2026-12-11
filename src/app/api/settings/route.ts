import { NextResponse } from 'next/server';
import { queryAppDb } from '@/utils/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const rows = await queryAppDb(
      `SELECT * FROM website_settings WHERE id IN ('fashion', 'default') ORDER BY CASE WHEN id = 'fashion' THEN 1 ELSE 2 END LIMIT 1`
    );

    const settings =
      rows && rows.length > 0
        ? rows[0]
        : {
            brand_name: 'AADHYA',
            contact_email: 'support@aadhya.co',
            contact_phone: '+91 92847 77145',
            contact_address: 'Heritage Boulevard, Luxury Avenue, Mumbai, Maharashtra 400001, India',
            social_links: { instagram: '#', facebook: '#', youtube: '#' },
            quick_links: [],
            is_maintenance: false,
          };

    return NextResponse.json(
      { success: true, settings },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err: any) {
    console.error('Error fetching public website settings:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
