"use client";

import React, { useEffect, useState } from 'react';
import { Cookie, RefreshCcw, Eye, ShoppingCart, CheckCircle2, XCircle, Clock } from 'lucide-react';

interface CookieEventRow {
  id: string;
  visitor_id: string;
  visitor_name?: string | null;
  visitor_email?: string | null;
  visitor_phone?: string | null;
  consent_status: string;
  event_type: string;
  product_id: string | null;
  product_name: string | null;
  price: string | number | null;
  department: string | null;
  cart_count: number;
  cart_total: string | number;
  page_path: string | null;
  created_at: string;
}

export default function AdminCookieAnalyticsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<any>({
    total_events: 0,
    accepted_count: 0,
    declined_count: 0,
    product_views: 0,
    cart_events: 0,
    tracked_cart_value: 0,
  });
  const [events, setEvents] = useState<CookieEventRow[]>([]);
  const [filterType, setFilterType] = useState<string>('all');

  const fetchAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/analytics/cookies');
      const data = await res.json();
      if (data.success) {
        setSummary(data.summary || {});
        setEvents(data.events || []);
      } else {
        setError(data.error || 'Failed to load cookie analytics.');
      }
    } catch (err: any) {
      setError(err?.message || 'Network error.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, []);

  const filteredEvents =
    filterType === 'all' ? events : events.filter((ev) => ev.event_type === filterType);

  const formatDateTime = (iso: string) => {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const formatINR = (val: string | number | null | undefined) => {
    if (val === null || val === undefined || val === '') return '—';
    const num = Number(val);
    if (!Number.isFinite(num)) return '—';
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(num);
  };

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-6xl text-left">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-gradient-to-tr from-[#996522] to-[#dfa658] rounded-2xl shadow-md">
            <Cookie className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="font-display font-black text-xl tracking-wide text-gray-900">
              Cookie &amp; Visitor Insights
            </h1>
            <p className="text-xs text-gray-500 font-medium">
              Consented visitor activity: timestamps, viewed products, prices &amp; cart telemetry
            </p>
          </div>
        </div>

        <button
          onClick={fetchAnalytics}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
        >
          <RefreshCcw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-emerald-600 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Consents Accepted</span>
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-gray-900">{summary.accepted_count || 0}</p>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-rose-500 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Consents Declined</span>
            <XCircle className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-gray-900">{summary.declined_count || 0}</p>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-amber-600 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Product Views</span>
            <Eye className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-gray-900">{summary.product_views || 0}</p>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-blue-600 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Cart Events</span>
            <ShoppingCart className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-gray-900">{summary.cart_events || 0}</p>
          <p className="text-[10px] text-gray-400 font-semibold mt-0.5">
            Value: {formatINR(summary.tracked_cart_value)}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'all', label: 'All Events' },
          { id: 'product_view', label: 'Product Views' },
          { id: 'add_to_cart', label: 'Cart Additions' },
          { id: 'page_view', label: 'Page Views' },
          { id: 'consent_accepted', label: 'Consent Accepted' },
          { id: 'consent_declined', label: 'Consent Declined' },
        ].map((f) => (
          <button
            key={f.id}
            onClick={() => setFilterType(f.id)}
            className={`px-3.5 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
              filterType === f.id
                ? 'bg-[#cca05b] text-white shadow-xs'
                : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Events Table */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs">
        {loading ? (
          <div className="p-12 text-center text-gray-400 text-xs font-bold">
            Loading cookie &amp; visitor telemetry...
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-xs font-bold">
            No consented cookie events recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/70">
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Date &amp; Time</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Visitor / Contact</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Event</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Product / Page</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Price</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Cart</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Department</th>
                  <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider">Consent</th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.map((ev) => (
                  <tr key={ev.id} className="border-b border-gray-50 hover:bg-gray-50/40">
                    <td className="px-4 py-3 text-[11px] text-gray-600 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-gray-400" />
                        {formatDateTime(ev.created_at)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[11px]">
                      <div className="font-bold text-gray-900">
                        {ev.visitor_name || 'Guest Visitor'}
                      </div>
                      <div className="text-[10px] text-gray-500">
                        {ev.visitor_email || 'No email'} {ev.visitor_phone ? `• ${ev.visitor_phone}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-lg bg-gray-100 text-gray-800 text-[10px] font-bold uppercase">
                        {ev.event_type.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-gray-900">
                      {ev.product_name || ev.page_path || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs font-bold text-gray-800">
                      {formatINR(ev.price)}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-gray-600">
                      {ev.cart_count > 0 ? `${ev.cart_count} item(s) • ${formatINR(ev.cart_total)}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-gray-600 capitalize">
                      {ev.department || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          ev.consent_status === 'accepted'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {ev.consent_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
