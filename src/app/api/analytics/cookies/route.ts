import { NextResponse } from 'next/server';
import { queryDb } from '@/utils/db';
import { requireSuperAdmin } from '@/utils/adminAuth';

const ALLOWED_EVENTS = new Set([
  'consent_accepted',
  'consent_declined',
  'page_view',
  'product_view',
  'add_to_cart',
  'checkout_start',
]);

async function ensureCookieEventsTable() {
  await queryDb(`
    CREATE TABLE IF NOT EXISTS visitor_cookie_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      visitor_id VARCHAR(120) NOT NULL,
      visitor_name VARCHAR(200),
      visitor_email VARCHAR(255),
      visitor_phone VARCHAR(50),
      consent_status VARCHAR(30) NOT NULL DEFAULT 'accepted',
      event_type VARCHAR(50) NOT NULL,
      product_id VARCHAR(120),
      product_name VARCHAR(255),
      price NUMERIC(12, 2),
      department VARCHAR(40),
      cart_count INTEGER DEFAULT 0,
      cart_total NUMERIC(12, 2) DEFAULT 0,
      page_path VARCHAR(255),
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await queryDb(`
    ALTER TABLE visitor_cookie_events
      ADD COLUMN IF NOT EXISTS visitor_name VARCHAR(200),
      ADD COLUMN IF NOT EXISTS visitor_email VARCHAR(255),
      ADD COLUMN IF NOT EXISTS visitor_phone VARCHAR(50)
  `);
}

export async function GET(request: Request) {
  try {
    const auth = await requireSuperAdmin(request);
    if (!auth.authorized) return auth.response;

    await ensureCookieEventsTable();

    const summaryRows = await queryDb(`
      SELECT
        COUNT(*)::int AS total_events,
        COUNT(CASE WHEN event_type = 'consent_accepted' THEN 1 END)::int AS accepted_count,
        COUNT(CASE WHEN event_type = 'consent_declined' THEN 1 END)::int AS declined_count,
        COUNT(CASE WHEN event_type = 'product_view' THEN 1 END)::int AS product_views,
        COUNT(CASE WHEN event_type = 'add_to_cart' THEN 1 END)::int AS cart_events,
        COALESCE(SUM(CASE WHEN event_type = 'add_to_cart' THEN price ELSE 0 END), 0)::numeric AS tracked_cart_value
      FROM visitor_cookie_events
    `);

    const events = await queryDb(`
      SELECT
        id,
        visitor_id,
        visitor_name,
        visitor_email,
        visitor_phone,
        consent_status,
        event_type,
        product_id,
        product_name,
        price,
        department,
        cart_count,
        cart_total,
        page_path,
        created_at
      FROM visitor_cookie_events
      ORDER BY created_at DESC
      LIMIT 200
    `);

    return NextResponse.json({
      success: true,
      summary: summaryRows[0] || {
        total_events: 0,
        accepted_count: 0,
        declined_count: 0,
        product_views: 0,
        cart_events: 0,
        tracked_cart_value: 0,
      },
      events: events || [],
    });
  } catch (err: any) {
    console.error('Admin cookie analytics fetch error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const eventType = String(body?.eventType || '').trim();
    if (!ALLOWED_EVENTS.has(eventType)) {
      return NextResponse.json({ success: false, error: 'Invalid event type' }, { status: 400 });
    }

    const consentStatus = body?.consentStatus === 'declined' ? 'declined' : 'accepted';

    // Never store behavioral/product telemetry if visitor declined analytics consent
    if (consentStatus === 'declined' && eventType !== 'consent_declined') {
      return NextResponse.json({ success: true, skipped: true });
    }

    await ensureCookieEventsTable();

    await queryDb(
      `INSERT INTO visitor_cookie_events (
        visitor_id,
        visitor_name,
        visitor_email,
        visitor_phone,
        consent_status,
        event_type,
        product_id,
        product_name,
        price,
        department,
        cart_count,
        cart_total,
        page_path
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        String(body?.visitorId || 'anon').slice(0, 120),
        body?.visitorName ? String(body.visitorName).slice(0, 200) : null,
        body?.visitorEmail ? String(body.visitorEmail).slice(0, 255) : null,
        body?.visitorPhone ? String(body.visitorPhone).slice(0, 50) : null,
        consentStatus,
        eventType,
        body?.productId ? String(body.productId).slice(0, 120) : null,
        body?.productName ? String(body.productName).slice(0, 255) : null,
        typeof body?.price === 'number' && Number.isFinite(body.price) ? body.price : null,
        body?.department ? String(body.department).slice(0, 40) : null,
        typeof body?.cartCount === 'number' ? Math.max(0, Math.floor(body.cartCount)) : 0,
        typeof body?.cartTotal === 'number' && Number.isFinite(body.cartTotal) ? body.cartTotal : 0,
        body?.pagePath ? String(body.pagePath).slice(0, 255) : '/',
      ]
    );

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('Cookie telemetry error:', err);
    return NextResponse.json({ success: false, error: 'Failed to log cookie event' }, { status: 500 });
  }
}
