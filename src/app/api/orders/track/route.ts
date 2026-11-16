import { NextResponse } from 'next/server';
import { queryAppDb } from '@/utils/db';
import { createClient } from '@/utils/supabase/server';
import { redis } from '@/lib/redis';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const orderNo = searchParams.get('orderNo')?.trim();
    const contact = searchParams.get('contact')?.trim()?.toLowerCase(); // optional phone or email

    if (!orderNo) {
      return NextResponse.json({ success: false, error: 'Order number is required' }, { status: 400 });
    }

    // Input sanitization: order number should be alphanumeric and dashes only, max 50 chars
    if (!/^[a-zA-Z0-9\-_]{3,50}$/.test(orderNo)) {
      return NextResponse.json({ success: false, error: 'Invalid order number format' }, { status: 400 });
    }

    // Rate limiting: max 10 tracking queries per minute per IP to prevent automated enumeration
    const clientIp = request.headers.get('cf-connecting-ip') || 
                     request.headers.get('x-real-ip') || 
                     request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 
                     '127.0.0.1';
    
    const rateLimitKey = `aadhya:rate:track:${clientIp}`;
    try {
      const currentHits = await redis.incr(rateLimitKey);
      if (currentHits === 1) {
        await redis.expire(rateLimitKey, 60); // 1 minute TTL
      }
      if (currentHits > 10) {
        return NextResponse.json(
          { success: false, error: 'Too many tracking attempts. Please wait a minute and try again.' },
          { status: 429, headers: { 'Retry-After': '60' } }
        );
      }
    } catch {
      // Fail-open if Redis encounters transient error
    }

    // Check if requester is authenticated and owns the order
    let authenticatedUserId: string | null = null;
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) authenticatedUserId = user.id;
    } catch {}

    const query = `
      SELECT 
        o.id,
        o.order_number,
        o.status,
        o.courier,
        o.tracking_number,
        o.tracking_url,
        o.dispatched_at,
        o.delivered_at,
        o.expected_delivery_date,
        o.user_id,
        o.total_amount,
        p.phone AS customer_phone,
        au.email AS customer_email
      FROM orders o
      LEFT JOIN profiles p ON o.user_id = p.id
      LEFT JOIN auth.users au ON p.id = au.id
      WHERE o.order_number = $1 OR o.id::text = $1
      LIMIT 1
    `;

    const rows = await queryAppDb(query, [orderNo]);

    if (!rows || rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Order not found. Please verify the order number.' }, { status: 404 });
    }

    const order = rows[0];

    const isOwner = authenticatedUserId && authenticatedUserId === order.user_id;
    const matchesContact = contact && (
      (order.customer_phone && order.customer_phone.includes(contact)) ||
      (order.customer_email && order.customer_email.toLowerCase() === contact)
    );

    // Timeline queries
    let timeline: any[] = [];
    try {
      const historyRows = await queryAppDb(
        `SELECT id, status, note, created_at 
         FROM order_status_history 
         WHERE order_id = $1 
         ORDER BY created_at ASC`,
        [order.id]
      );
      // Clean notes to avoid leaking internal notes to public viewers
      timeline = (historyRows || []).map((h: any) => ({
        id: h.id,
        status: h.status,
        note: (isOwner || matchesContact) ? h.note : undefined,
        created_at: h.created_at
      }));
    } catch {}

    // Minimal public information disclosure:
    // Redact tracking number partially for unauthenticated public viewers (e.g. AWB-****1234)
    let sanitizedTrackingNumber = order.tracking_number;
    if (!isOwner && !matchesContact && sanitizedTrackingNumber && sanitizedTrackingNumber.length > 4) {
      sanitizedTrackingNumber = '••••' + sanitizedTrackingNumber.slice(-4);
    }

    const publicTrackingData = {
      order_number: order.order_number,
      status: order.status,
      courier: order.courier,
      tracking_number: sanitizedTrackingNumber,
      tracking_url: order.tracking_url,
      dispatched_at: order.dispatched_at,
      delivered_at: order.delivered_at,
      expected_delivery_date: order.expected_delivery_date,
      // Only include financial details if authenticated owner or verified contact
      ...(isOwner || matchesContact ? { total_amount: order.total_amount } : {})
    };

    return NextResponse.json({
      success: true,
      tracking: publicTrackingData,
      timeline
    });

  } catch (err: any) {
    console.error('Error fetching order tracking:', err);
    return NextResponse.json({ success: false, error: 'Failed to retrieve tracking info' }, { status: 500 });
  }
}
