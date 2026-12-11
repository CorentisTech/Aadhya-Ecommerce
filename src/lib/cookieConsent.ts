'use client';

export interface CookieConsentPreferences {
  essential: true;
  analytics: boolean;
  functional: boolean;
  updatedAt: string;
}

const CONSENT_COOKIE_NAME = 'aadhya_cookie_consent';
const CONSENT_STORAGE_KEY = 'aadhya_cookie_consent_v1';
const VISITOR_COOKIE_NAME = 'aadhya_analytics_id';
const VISITOR_IDENTITY_COOKIE = 'aadhya_visitor_identity';
const VISITOR_IDENTITY_STORAGE = 'aadhya_visitor_identity_v1';

export interface VisitorIdentity {
  name?: string;
  email?: string;
  phone?: string;
}

export function saveVisitorIdentity(identity: VisitorIdentity) {
  if (typeof window === 'undefined') return;
  const existing = getVisitorIdentity();
  const merged: VisitorIdentity = {
    name: identity.name?.trim() || existing.name || '',
    email: identity.email?.trim() || existing.email || '',
    phone: identity.phone?.trim() || existing.phone || '',
  };
  try {
    window.localStorage.setItem(VISITOR_IDENTITY_STORAGE, JSON.stringify(merged));
    if (hasAnalyticsConsent()) {
      setBrowserCookie(VISITOR_IDENTITY_COOKIE, JSON.stringify(merged), 365);
    }
  } catch {}
}

export function getVisitorIdentity(): VisitorIdentity {
  if (typeof window === 'undefined') return {};
  try {
    const raw =
      getBrowserCookie(VISITOR_IDENTITY_COOKIE) ||
      window.localStorage.getItem(VISITOR_IDENTITY_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        name: parsed.name || '',
        email: parsed.email || '',
        phone: parsed.phone || '',
      };
    }
  } catch {}
  return {};
}

function setBrowserCookie(name: string, value: string, days: number) {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function deleteBrowserCookie(name: string) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
}

function getBrowserCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

export function getCookieConsent(): CookieConsentPreferences | null {
  if (typeof window === 'undefined') return null;

  try {
    const cookieRaw = getBrowserCookie(CONSENT_COOKIE_NAME);
    const raw = cookieRaw || window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      essential: true,
      analytics: Boolean(parsed.analytics),
      functional: Boolean(parsed.functional),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent(): boolean {
  const consent = getCookieConsent();
  return Boolean(consent?.analytics);
}

export function hasFunctionalConsent(): boolean {
  const consent = getCookieConsent();
  return Boolean(consent?.functional);
}

export function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return 'anon';
  let id = getBrowserCookie(VISITOR_COOKIE_NAME) || window.localStorage.getItem(VISITOR_COOKIE_NAME);
  if (!id) {
    id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `vis_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  setBrowserCookie(VISITOR_COOKIE_NAME, id, 365);
  try {
    window.localStorage.setItem(VISITOR_COOKIE_NAME, id);
  } catch {}
  return id;
}

export function saveCookieConsent(prefs: { analytics: boolean; functional: boolean }): CookieConsentPreferences {
  const full: CookieConsentPreferences = {
    essential: true,
    analytics: Boolean(prefs.analytics),
    functional: Boolean(prefs.functional),
    updatedAt: new Date().toISOString(),
  };

  setBrowserCookie(CONSENT_COOKIE_NAME, JSON.stringify(full), 365);
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(full));
  } catch {}

  if (!full.analytics) {
    deleteBrowserCookie(VISITOR_COOKIE_NAME);
    try {
      window.localStorage.removeItem(VISITOR_COOKIE_NAME);
    } catch {}
  } else {
    getOrCreateVisitorId();
  }

  if (!full.functional) {
    deleteBrowserCookie('aadhya_last_dept');
  }

  // Record consent choice (essential audit event, no product tracking if declined)
  if (typeof window !== 'undefined') {
    const status = full.analytics ? 'accepted' : 'declined';
    const identity = full.analytics ? getVisitorIdentity() : {};
    if (full.analytics && (identity.name || identity.email || identity.phone)) {
      setBrowserCookie(VISITOR_IDENTITY_COOKIE, JSON.stringify(identity), 365);
    } else if (!full.analytics) {
      deleteBrowserCookie(VISITOR_IDENTITY_COOKIE);
    }

    fetch('/api/analytics/cookies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        visitorId: full.analytics ? getOrCreateVisitorId() : 'declined_visitor',
        visitorName: identity.name || null,
        visitorEmail: identity.email || null,
        visitorPhone: identity.phone || null,
        consentStatus: status,
        eventType: full.analytics ? 'consent_accepted' : 'consent_declined',
        pagePath: window.location.pathname,
      }),
    }).catch(() => {});

    window.dispatchEvent(new CustomEvent('aadhya:cookie-consent-updated', { detail: full }));
  }

  return full;
}

export function openCookiePreferencesModal() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('aadhya:open-cookie-preferences'));
  }
}

export interface CookieTrackPayload {
  eventType: 'page_view' | 'product_view' | 'add_to_cart' | 'checkout_start';
  productId?: string;
  productName?: string;
  price?: number;
  department?: string;
  cartCount?: number;
  cartTotal?: number;
  pagePath?: string;
}

export function trackCookieEvent(payload: CookieTrackPayload) {
  if (typeof window === 'undefined') return;
  // Strictly enforce prior consent before setting/sending analytics data
  if (!hasAnalyticsConsent()) return;

  if (window.location.pathname.startsWith('/admin')) return;

  const visitorId = getOrCreateVisitorId();
  const identity = getVisitorIdentity();
  if (payload.department && hasFunctionalConsent()) {
    setBrowserCookie('aadhya_last_dept', payload.department, 180);
  }

  fetch('/api/analytics/cookies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      visitorId,
      visitorName: identity.name || null,
      visitorEmail: identity.email || null,
      visitorPhone: identity.phone || null,
      consentStatus: 'accepted',
      eventType: payload.eventType,
      productId: payload.productId || null,
      productName: payload.productName || null,
      price: typeof payload.price === 'number' ? payload.price : null,
      department: payload.department || (window.location.pathname.startsWith('/numismatics') ? 'coins' : 'fashion'),
      cartCount: typeof payload.cartCount === 'number' ? payload.cartCount : 0,
      cartTotal: typeof payload.cartTotal === 'number' ? payload.cartTotal : 0,
      pagePath: payload.pagePath || window.location.pathname,
    }),
  }).catch(() => {});
}
