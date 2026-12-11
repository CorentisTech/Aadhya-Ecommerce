import { PolicyPage } from '@/components/ui/PolicyPage';

const COOKIE_POLICY_HTML = `
  <h2>1. What Are Cookies?</h2>
  <p>Cookies are small text files stored on your browser when you visit AADHYA. They help keep your session secure, remember your shopping bag, and—only if you consent—understand which products, prices, and collections interest our visitors.</p>

  <h2>2. Consent Before Non-Essential Cookies</h2>
  <p>In line with global privacy standards (including the GDPR and ePrivacy Directive), strictly necessary cookies load automatically to operate the website, while optional Analytics and Functional cookies are only set after you grant explicit consent.</p>

  <h2>3. Cookies We Use</h2>
  <ul>
    <li><strong>Strictly Necessary (Always Active, 30–365 days):</strong> <code>aadhya_device_id</code>, Supabase authentication session cookies, and <code>aadhya_cookie_consent</code> (stores your cookie preference).</li>
    <li><strong>Analytics &amp; Store Insights (Consent Required, up to 12 months):</strong> <code>aadhya_analytics_id</code> — first-party identifier used to record timestamps, viewed products, prices, and cart activity for internal business reporting.</li>
    <li><strong>Functional &amp; Personalization (Consent Required, up to 6 months):</strong> <code>aadhya_last_dept</code> — remembers your preferred storefront department (Fashion or Coins &amp; Notes).</li>
  </ul>

  <h2>4. Third-Party Cookies</h2>
  <p>AADHYA does not sell your browsing data or load third-party advertising trackers. Payment processing cookies are only used when you proceed to checkout with an authorized payment provider.</p>

  <h2>5. How to Withdraw or Change Consent</h2>
  <p>You can decline non-essential cookies or withdraw your consent at any time by clicking <strong>Cookie Preferences</strong> in the website footer, or by clearing cookies in your browser settings.</p>
`;

export default function CookiePolicyPage() {
  return (
    <PolicyPage
      title="Cookie Policy"
      subtitle="Transparency, Consent & Data Usage"
      content={COOKIE_POLICY_HTML}
    />
  );
}
