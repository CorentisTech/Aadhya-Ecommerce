"use client";

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, AlertCircle, ArrowLeft, Eye, EyeOff, Mail, KeyRound, ChevronLeft } from 'lucide-react';
import { createClient } from '@/utils/supabase/client';

type LoginMode = 'login' | 'forgot' | 'forgot-sent';

const ADMIN_RESET_URL =
  (typeof window !== 'undefined' ? window.location.origin : process.env.NEXT_PUBLIC_SITE_URL || '') +
  '/admin/reset-password';

export default function AdminLoginPage() {
  const router = useRouter();

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Screen mode
  const [mode, setMode] = useState<LoginMode>('login');

  // Forgot password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);

  // ── Login Handler ──────────────────────────────────────────────────────────
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const supabase = createClient();

      // Clean up any stale or customer session first
      await supabase.auth.signOut().catch(() => {});

      const cleanEmail = email.trim().toLowerCase();
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (authError) {
        setError('Invalid email or password.');
        return;
      }

      if (!data.user) {
        setError('Authentication failed.');
        return;
      }

      const token = data.session?.access_token;

      // Authoritative role check: query server API with fresh access token
      const res = await fetch('/api/admin/profile', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const profileData = await res.json();

      if (!profileData.success || !profileData.profile) {
        setError(profileData.error || 'Access denied: No active administrator privileges found.');
        await supabase.auth.signOut();
        return;
      }

      const role = (profileData.profile?.role || '').toLowerCase().trim();
      const validAdminRoles = ['super_admin', 'admin', 'editor', 'support'];
      if (!validAdminRoles.includes(role)) {
        setError('This account does not have admin access.');
        await supabase.auth.signOut();
        return;
      }

      // Register device for Single Device Policy
      const deviceId =
        localStorage.getItem('aadhya_device_id') ||
        (typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : 'dev_' + Date.now());
      localStorage.setItem('aadhya_device_id', deviceId);

      await fetch('/api/auth/device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ deviceId, deviceName: 'Admin Portal' }),
      }).catch(() => {});

      window.location.href = '/admin/dashboard';
    } catch (err: any) {
      setError(err.message || 'Authentication error.');
    } finally {
      setLoading(false);
    }
  };

  // ── Forgot Password Handler ────────────────────────────────────────────────
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotLoading(true);
    setForgotError(null);

    try {
      const supabase = createClient();
      const cleanEmail = forgotEmail.trim().toLowerCase();

      // Send reset email via Supabase Auth.
      // Generic response regardless of whether the email exists — prevents enumeration.
      await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: ADMIN_RESET_URL,
      });

      // Always show the same sent screen
      setMode('forgot-sent');
    } catch {
      // Even on unexpected errors, show the generic screen to prevent enumeration
      setMode('forgot-sent');
    } finally {
      setForgotLoading(false);
    }
  };

  // ── Shared card wrapper ───────────────────────────────────────────────────
  const CardHeader = ({ showBack = false, onBack }: { showBack?: boolean; onBack?: () => void }) => (
    <div className="space-y-3 text-center relative">
      {showBack && (
        <button
          type="button"
          onClick={onBack}
          className="absolute left-0 top-1/2 -translate-y-1/2 inline-flex items-center space-x-1 text-[10px] font-bold tracking-widest text-gray-400 hover:text-[#cca05b] transition-colors"
          aria-label="Back to login"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      )}
      <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#996522] via-[#cb9752] to-[#dfa658] mx-auto flex items-center justify-center shadow-lg shadow-black/40">
        <Sparkles className="w-6 h-6 text-white" />
      </div>
      <div>
        <h1 className="font-display font-black text-2xl tracking-[0.25em] text-white">AADHYA</h1>
        <p className="text-[10px] text-[#cca05b] tracking-widest font-extrabold uppercase mt-1">
          STORE MANAGEMENT PLATFORM
        </p>
      </div>
    </div>
  );

  return (
    <div className="w-full min-h-screen bg-[#b98846] flex items-center justify-center p-4 select-none">
      <AnimatePresence mode="wait">

        {/* ── LOGIN SCREEN ─────────────────────────────────────────────── */}
        {mode === 'login' && (
          <motion.div
            key="login"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-left"
          >
            <CardHeader />

            {error && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              {/* Email */}
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-email"
                  className="text-[10px] font-bold text-gray-400 tracking-widest uppercase"
                >
                  EMAIL ADDRESS
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@aadhya.co"
                  className="w-full bg-[#202229] border border-white/10 px-4 py-3 rounded-2xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#cca05b] transition-colors"
                />
              </div>

              {/* Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-password"
                  className="text-[10px] font-bold text-gray-400 tracking-widest uppercase"
                >
                  PASSWORD
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#202229] border border-white/10 px-4 py-3 pr-11 rounded-2xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#cca05b] transition-colors"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    tabIndex={0}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-[#cca05b] transition-colors rounded-lg focus:outline-none focus:ring-1 focus:ring-[#cca05b]"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Forgot password link */}
                <div className="text-right pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotEmail(email); // pre-fill from login email if present
                      setForgotError(null);
                      setMode('forgot');
                    }}
                    className="text-[10px] font-bold text-gray-400 hover:text-[#cca05b] transition-colors tracking-widest uppercase"
                  >
                    Forgot Password?
                  </button>
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 bg-[#cca05b] hover:bg-[#d8ae69] text-[#15171c] text-xs font-black tracking-widest uppercase rounded-2xl transition-all shadow-md disabled:opacity-50"
                >
                  {loading ? 'AUTHENTICATING...' : 'ACCESS PORTAL →'}
                </button>
              </div>
            </form>

            <div className="text-center pt-1">
              <button
                onClick={() => router.push('/')}
                className="text-[10px] font-bold tracking-widest text-gray-400 hover:text-white transition-colors uppercase inline-flex items-center space-x-1"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back to Storefront</span>
              </button>
            </div>
          </motion.div>
        )}

        {/* ── FORGOT PASSWORD SCREEN ────────────────────────────────────── */}
        {mode === 'forgot' && (
          <motion.div
            key="forgot"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-left"
          >
            <CardHeader
              showBack
              onBack={() => {
                setForgotError(null);
                setMode('login');
              }}
            />

            <div className="text-center space-y-1">
              <h2 className="text-sm font-black text-white tracking-wide">Password Recovery</h2>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                Enter your administrator email address. If an account exists, you will receive a secure reset link.
              </p>
            </div>

            {forgotError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{forgotError}</span>
              </div>
            )}

            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="forgot-email"
                  className="text-[10px] font-bold text-gray-400 tracking-widest uppercase"
                >
                  Administrator Email
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" aria-hidden="true" />
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="admin@aadhya.co"
                    className="w-full bg-[#202229] border border-white/10 pl-10 pr-4 py-3 rounded-2xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#cca05b] transition-colors"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={forgotLoading}
                className="w-full py-3.5 bg-[#cca05b] hover:bg-[#d8ae69] text-[#15171c] text-xs font-black tracking-widest uppercase rounded-2xl transition-all shadow-md disabled:opacity-50"
              >
                {forgotLoading ? 'SENDING...' : 'SEND RESET LINK →'}
              </button>
            </form>

            <div className="text-center">
              <button
                type="button"
                onClick={() => { setForgotError(null); setMode('login'); }}
                className="text-[10px] font-bold tracking-widest text-gray-400 hover:text-white transition-colors uppercase inline-flex items-center space-x-1"
              >
                <ChevronLeft className="w-3 h-3" />
                <span>Back to Login</span>
              </button>
            </div>
          </motion.div>
        )}

        {/* ── FORGOT SENT SCREEN ───────────────────────────────────────── */}
        {mode === 'forgot-sent' && (
          <motion.div
            key="forgot-sent"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-center"
          >
            <CardHeader />

            <div className="flex flex-col items-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
                <Mail className="w-7 h-7 text-emerald-400" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-sm font-black text-white tracking-wide">Check Your Email</h2>
                <p className="text-[11px] text-gray-400 leading-relaxed max-w-xs mx-auto">
                  If that email address is registered as an administrator, a secure password reset link has been sent.
                  The link expires in 60 minutes.
                </p>
                <p className="text-[10px] text-gray-500 leading-relaxed max-w-xs mx-auto pt-1">
                  Do not share the link. Passwords are never sent by email.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => { setMode('login'); setForgotEmail(''); }}
              className="w-full py-3.5 bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-black tracking-widest uppercase rounded-2xl transition-all"
            >
              ← BACK TO LOGIN
            </button>
          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
}
