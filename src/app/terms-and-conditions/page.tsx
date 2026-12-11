import { queryAppDb } from '@/utils/db';
import { PolicyPage } from '@/components/ui/PolicyPage';

export const dynamic = 'force-dynamic';

export default async function TermsAndConditionsPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  let content = '';
  const params = await searchParams;
  const siteId = params?.site === 'coins' ? 'coins' : 'fashion';

  try {
    const rows = await queryAppDb(
      `SELECT terms_conditions FROM website_settings
       WHERE id IN ($1, 'fashion', 'default')
       ORDER BY CASE WHEN id = $1 THEN 1 WHEN id = 'fashion' THEN 2 ELSE 3 END`,
      [siteId]
    );
    const match = rows?.find((r: any) => typeof r.terms_conditions === 'string' && r.terms_conditions.trim().length > 0);
    content = match ? match.terms_conditions : '';
  } catch (error) {
    console.error('Failed to load Terms & Conditions:', error);
  }

  if (!content) {
    content = '<p class="text-gray-500 italic text-center py-10">Content is currently unavailable.</p>';
  }

  return (
    <PolicyPage 
      title="Terms & Conditions"
      subtitle="Purchase Agreements & Legal Protection"
      content={content}
    />
  );
}
