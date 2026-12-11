'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Cookie, ShieldCheck, SlidersHorizontal, X, Check } from 'lucide-react';
import { getCookieConsent, saveCookieConsent } from '@/lib/cookieConsent';

export function CookieConsentBanner() {
  const pathname = usePathname();
  const [showBanner, setShowBanner] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);
  const [functionalEnabled, setFunctionalEnabled] = useState(false);

  useEffect(() => {
    if (pathname?.startsWith('/admin')) return;

    const existing = getCookieConsent();
    if (!existing) {
      setShowBanner(true);
    } else {
      setAnalyticsEnabled(existing.analytics);
      setFunctionalEnabled(existing.functional);
    }

    const handleOpenPrefs = () => {
      const latest = getCookieConsent();
      setAnalyticsEnabled(latest?.analytics ?? false);
      setFunctionalEnabled(latest?.functional ?? false);
      setShowPreferences(true);
      setShowBanner(false);
    };

    window.addEventListener('aadhya:open-cookie-preferences', handleOpenPrefs);
    return () => window.removeEventListener('aadhya:open-cookie-preferences', handleOpenPrefs);
  }, [pathname]);

  if (pathname?.startsWith('/admin')) {
    return null;
  }

  const handleAcceptAll = () => {
    saveCookieConsent({ analytics: true, functional: true });
    setAnalyticsEnabled(true);
    setFunctionalEnabled(true);
    setShowBanner(false);
    setShowPreferences(false);
  };

  const handleDeclineNonEssential = () => {
    saveCookieConsent({ analytics: false, functional: false });
    setAnalyticsEnabled(false);
    setFunctionalEnabled(false);
    setShowBanner(false);
    setShowPreferences(false);
  };

  const handleSavePreferences = () => {
    saveCookieConsent({ analytics: analyticsEnabled, functional: functionalEnabled });
    setShowBanner(false);
    setShowPreferences(false);
  };

  return (
    <>
      {/* Bottom Cookie Consent Banner */}
      {showBanner && !showPreferences && (
        <div className="fixed bottom-16 md:bottom-6 left-4 right-4 md:left-6 md:right-auto md:max-w-lg z-[998] bg-[#FAF7F2] border border-[#D5C7B5] rounded-2xl shadow-2xl p-5 sm:p-6 text-left">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#cca05b]/15 text-[#996522] flex items-center justify-center shrink-0 mt-0.5">
              <Cookie className="w-5 h-5" />
            </div>
            <div className="space-y-2.5 flex-1">
              <h3 className="font-serif font-bold text-base text-[#181818] tracking-tight">
                Manage Your Cookie Preferences
              </h3>
              <p className="text-[11px] sm:text-xs text-[#5B5046] leading-relaxed">
                Strictly necessary cookies run automatically to keep your session, security, and shopping bag working.
                With your prior consent, we also set first-party Analytics &amp; Functional cookies (up to 12 months; no third-party ad networks) to record product views, prices, and cart activity for store insights.{' '}
                <Link href="/cookie-policy" className="underline font-semibold text-[#181818] hover:text-[#996522]">
                  Cookie Policy
                </Link>
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleAcceptAll}
                  className="px-4 py-2 bg-[#cca05b] hover:bg-[#b88b47] text-white text-xs font-bold tracking-wide rounded-xl transition-colors cursor-pointer"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={handleDeclineNonEssential}
                  className="px-4 py-2 bg-[#cca05b] hover:bg-[#b88b47] text-white text-xs font-bold tracking-wide rounded-xl transition-colors cursor-pointer"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={() => setShowPreferences(true)}
                  className="px-4 py-2 bg-white hover:bg-[#EFE6DA] border border-[#cca05b] text-[#996522] text-xs font-bold tracking-wide rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Manage Preference</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manage Cookie Preferences Modal */}
      {showPreferences && (
        <div className="fixed inset-0 z-[1000] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FAF7F2] border border-[#D5C7B5] rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden text-left">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#EFE6DA] bg-white">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-[#996522]" />
                <h2 className="font-serif font-bold text-lg text-[#181818]">Cookie Preferences</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPreferences(false);
                  if (!getCookieConsent()) setShowBanner(true);
                }}
                className="p-1.5 rounded-full hover:bg-[#EFE6DA] text-[#5B5046] cursor-pointer"
                aria-label="Close cookie preferences"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <p className="text-xs text-[#5B5046] leading-relaxed">
                Choose which non-essential cookies you allow. You can decline or withdraw your consent at any time. Read our{' '}
                <Link href="/cookie-policy" onClick={() => setShowPreferences(false)} className="underline font-semibold text-[#181818]">
                  Cookie Policy
                </Link>{' '}
                for full details on cookie duration and purpose.
              </p>

              {/* Essential Cookies */}
              <div className="p-4 rounded-2xl bg-white border border-[#EFE6DA] flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#181818]">Strictly Necessary Cookies</p>
                  <p className="text-[11px] text-[#7A6B5C] leading-relaxed">
                    Required for authentication, cart session security, and consent storage (30–365 days). Cannot be disabled.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase shrink-0">
                  Always Active
                </span>
              </div>

              {/* Analytics Cookies */}
              <label className="p-4 rounded-2xl bg-white border border-[#EFE6DA] flex items-start justify-between gap-4 cursor-pointer">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#181818]">Analytics &amp; Store Insights</p>
                  <p className="text-[11px] text-[#7A6B5C] leading-relaxed">
                    First-party cookies (`aadhya_analytics_id`, 12 months) that record viewed products, prices, cart activity, and timestamps to help improve AADHYA&apos;s catalog. Never shared with third-party ad networks.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={analyticsEnabled}
                  onChange={(e) => setAnalyticsEnabled(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#cca05b] rounded cursor-pointer shrink-0"
                />
              </label>

              {/* Functional Cookies */}
              <label className="p-4 rounded-2xl bg-white border border-[#EFE6DA] flex items-start justify-between gap-4 cursor-pointer">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#181818]">Functional &amp; Personalization</p>
                  <p className="text-[11px] text-[#7A6B5C] leading-relaxed">
                    Remembers your preferred storefront department (`aadhya_last_dept`, 6 months) and browsing preferences.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={functionalEnabled}
                  onChange={(e) => setFunctionalEnabled(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#cca05b] rounded cursor-pointer shrink-0"
                />
              </label>
            </div>

            <div className="px-6 py-4 border-t border-[#EFE6DA] bg-white flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleDeclineNonEssential}
                className="px-4 py-2 rounded-xl border border-[#D5C7B5] text-[#5B5046] hover:bg-[#FAF7F2] text-xs font-bold cursor-pointer"
              >
                Decline Non-Essential
              </button>
              <button
                type="button"
                onClick={handleSavePreferences}
                className="px-4 py-2 rounded-xl bg-[#181818] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Preferences</span>
              </button>
              <button
                type="button"
                onClick={handleAcceptAll}
                className="px-4 py-2 rounded-xl bg-[#cca05b] hover:bg-[#b88b47] text-white text-xs font-bold cursor-pointer"
              >
                Accept All
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
