import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { requireAdmin } from '@/utils/adminAuth';

export async function GET(request: Request) {
  const auth = await requireAdmin(request, 'revenue');
  if (!auth.authorized) return auth.response;

  const supabase = await createClient();

  try {
    // 1. Total Revenue
    const { data: revenueData } = await supabase
      .from('orders')
      .select('total_amount')
      .in('status', ['DELIVERED', 'SHIPPED', 'PROCESSING', 'CONFIRMED']);
    const totalRevenue = revenueData?.reduce((acc, order) => acc + Number(order.total_amount), 0) || 0;

    // 2. Active Orders
    const { count: activeOrders } = await supabase
      .from('orders')
      .select('*', { count: 'exact', head: true })
      .in('status', ['PENDING', 'PROCESSING']);

    // 3. New Customers (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const { count: newCustomers } = await supabase
      .from('profiles')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', thirtyDaysAgo.toISOString());

    // 4. Low Stock Alerts
    const { data: stockAlerts } = await supabase
      .from('product_variants')
      .select('sku, stock_quantity, products(name)')
      .lte('stock_quantity', 5)
      .order('stock_quantity', { ascending: true })
      .limit(10);

    return NextResponse.json({
      totalRevenue,
      activeOrders,
      newCustomers,
      stockAlerts
    });

  } catch (err: any) {
    console.error('Failed to fetch admin stats:', err);
    return NextResponse.json({ error: 'Failed to fetch admin stats' }, { status: 500 });
  }
}
