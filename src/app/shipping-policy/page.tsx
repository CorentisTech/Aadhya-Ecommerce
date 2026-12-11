import { queryAppDb } from '@/utils/db';
import { PolicyPage } from '@/components/ui/PolicyPage';

// Opt out of static rendering so changes in admin CMS update immediately
export const dynamic = 'force-dynamic';

export default async function ShippingPolicyPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  let content = '';
  const params = await searchParams;
  const siteId = params?.site === 'coins' ? 'coins' : 'fashion';

  try {
    const rows = await queryAppDb(
      `SELECT shipping_policy FROM website_settings
       WHERE id IN ($1, 'fashion', 'default')
       ORDER BY CASE WHEN id = $1 THEN 1 WHEN id = 'fashion' THEN 2 ELSE 3 END`,
      [siteId]
    );
    const match = rows?.find((r: any) => typeof r.shipping_policy === 'string' && r.shipping_policy.trim().length > 0);
    content = match ? match.shipping_policy : '';
  } catch (error) {
    console.error('Failed to load Shipping Policy:', error);
  }

  if (!content) {
    content = '<p class="text-gray-500 italic text-center py-10">Content is currently unavailable.</p>';
  }

  return (
    <PolicyPage 
      title="Shipping Policy"
      subtitle="Delivery Information & Timelines"
      content={content}
    />
  );
}
