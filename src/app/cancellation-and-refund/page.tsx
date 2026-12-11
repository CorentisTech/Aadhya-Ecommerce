import { queryAppDb } from '@/utils/db';
import { PolicyPage } from '@/components/ui/PolicyPage';

export const dynamic = 'force-dynamic';

export default async function CancellationAndRefundPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  let content = '';
  const params = await searchParams;
  const siteId = params?.site === 'coins' ? 'coins' : 'fashion';

  try {
    const rows = await queryAppDb(
      `SELECT refund_policy FROM website_settings
       WHERE id IN ($1, 'fashion', 'default')
       ORDER BY CASE WHEN id = $1 THEN 1 WHEN id = 'fashion' THEN 2 ELSE 3 END`,
      [siteId]
    );
    const match = rows?.find((r: any) => typeof r.refund_policy === 'string' && r.refund_policy.trim().length > 0);
    content = match ? match.refund_policy : '';
  } catch (error) {
    console.error('Failed to load Refund Policy:', error);
  }

  if (!content) {
    content = '<p class="text-gray-500 italic text-center py-10">Content is currently unavailable.</p>';
  }

  return (
    <PolicyPage 
      title="Cancellation & Refund"
      subtitle="Hassle-Free Return Policy"
      content={content}
    />
  );
}
