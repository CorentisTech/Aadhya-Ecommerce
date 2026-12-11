"use client";

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, AlertCircle, ArrowLeft, Eye, EyeOff, Mail, KeyRound, ChevronLeft, ShieldCheck, Copy, Check } from 'lucide-react';
import { createClient } from '@/utils/supabase/client';

type LoginMode = 'login' | 'forgot' | 'forgot-sent' | 'mfa-enroll' | 'mfa-verify';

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

  // MFA (Microsoft Authenticator TOTP) state
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaQrCode, setMfaQrCode] = useState<string | null>(null);
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaLoading, setMfaLoading] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // ── Login Handler ──────────────────────────────────────────────────────────
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const supabase = createClient();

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

      if (!profileData.success && profileData.mfaRequired) {
        // Keep the aal1 session alive so we can enroll or verify Microsoft Authenticator TOTP
        const { data: factorsData, error: factorsErr } = await supabase.auth.mfa.listFactors();
        if (factorsErr) {
          setError(factorsErr.message || 'Unable to check MFA status.');
          await supabase.auth.signOut();
          return;
        }

        const verifiedTotp = factorsData?.totp?.find((f) => f.status === 'verified');
        if (verifiedTotp) {
          setMfaFactorId(verifiedTotp.id);
          setMfaCode('');
          setMfaError(null);
          setMode('mfa-verify');
          return;
        }

        // Remove any stale unverified TOTP factors before enrolling a fresh one
        const staleFactors = (factorsData?.all || []).filter(
          (f) => f.factor_type === 'totp' && f.status === 'unverified'
        );
        for (const stale of staleFactors) {
          await supabase.auth.mfa.unenroll({ factorId: stale.id }).catch(() => {});
        }

        const { data: enrollData, error: enrollErr } = await supabase.auth.mfa.enroll({
          factorType: 'totp',
          friendlyName: 'Microsoft Authenticator',
          issuer: 'Aadhya Online Admin',
        });

        if (enrollErr || !enrollData) {
          setError(enrollErr?.message || 'Unable to initialize Microsoft Authenticator setup.');
          await supabase.auth.signOut();
          return;
        }

        setMfaFactorId(enrollData.id);
        setMfaQrCode(enrollData.totp.qr_code);
        setMfaSecret(enrollData.totp.secret);
        setMfaCode('');
        setMfaError(null);
        setMode('mfa-enroll');
        return;
      }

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

      completeAdminLogin(token);
    } catch (err: any) {
      setError(err.message || 'Authentication error.');
    } finally {
      setLoading(false);
    }
  };

  const completeAdminLogin = (token?: string) => {
    // Register device for Single Device Policy
    const deviceId =
      localStorage.getItem('aadhya_device_id') ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 'dev_' + Date.now());
    localStorage.setItem('aadhya_device_id', deviceId);

    fetch('/api/auth/device', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ deviceId, deviceName: 'Admin Portal' }),
    }).catch(() => {});

    window.location.href = '/admin/dashboard';
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaFactorId) return;
    const cleanCode = mfaCode.replace(/\s+/g, '').trim();
    if (cleanCode.length !== 6) {
      setMfaError('Please enter the 6-digit code from Microsoft Authenticator.');
      return;
    }

    setMfaLoading(true);
    setMfaError(null);

    try {
      const supabase = createClient();
      const { data: challengeData, error: challengeErr } = await supabase.auth.mfa.challenge({
        factorId: mfaFactorId,
      });
      if (challengeErr || !challengeData) {
        setMfaError(challengeErr?.message || 'Failed to create MFA challenge.');
        return;
      }

      const { error: verifyErr } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challengeData.id,
        code: cleanCode,
      });
      if (verifyErr) {
        setMfaError(verifyErr.message || 'Invalid 6-digit code. Please try again.');
        return;
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const freshToken = sessionData.session?.access_token;

      const res = await fetch('/api/admin/profile', {
        headers: freshToken ? { Authorization: `Bearer ${freshToken}` } : {},
      });
      const profileData = await res.json();

      if (!profileData.success || !profileData.profile) {
        setMfaError(profileData.error || 'MFA verified, but admin validation failed.');
        return;
      }

      const role = (profileData.profile?.role || '').toLowerCase().trim();
      const validAdminRoles = ['super_admin', 'admin', 'editor', 'support'];
      if (!validAdminRoles.includes(role)) {
        setMfaError('This account does not have admin access.');
        await supabase.auth.signOut();
        return;
      }

      completeAdminLogin(freshToken);
    } catch (err: any) {
      setMfaError(err.message || 'Unexpected error during MFA verification.');
    } finally {
      setMfaLoading(false);
    }
  };

  const handleCancelMfa = async () => {
    const supabase = createClient();
    await supabase.auth.signOut().catch(() => {});
    setMode('login');
    setMfaFactorId(null);
    setMfaQrCode(null);
    setMfaSecret(null);
    setMfaCode('');
    setMfaError(null);
  };

  const handleCopySecret = async () => {
    if (!mfaSecret) return;
    try {
      await navigator.clipboard.writeText(mfaSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // Clipboard fallback ignored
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

        {/* ── MODE 4: MICROSOFT AUTHENTICATOR ENROLLMENT ── */}
        {mode === 'mfa-enroll' && (
          <motion.div
            key="mfa-enroll"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className="w-full max-w-md bg-[#15171c] rounded-3xl p-8 md:p-10 shadow-2xl border border-[#2a2d36]"
          >
            <CardHeader showBack onBack={handleCancelMfa} />

            <div className="space-y-4">
              <div className="p-3.5 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-[#cca05b] shrink-0 mt-0.5" />
                <div className="text-[11px] text-gray-300 leading-relaxed">
                  <p className="font-bold text-white mb-1">Set up Two-Factor Authentication</p>
                  <p>Open <span className="text-[#cca05b] font-semibold">Microsoft Authenticator</span> on your phone, tap <span className="text-white font-semibold">+</span> → <span className="text-white font-semibold">Other account</span>, and scan the QR code below.</p>
                </div>
              </div>

              {mfaQrCode && (
                <div className="flex flex-col items-center justify-center p-4 bg-white rounded-2xl border border-[#2a2d36]">
                  <img
                    src={mfaQrCode}
                    alt="Microsoft Authenticator QR Code"
                    className="w-44 h-44 object-contain"
                  />
                </div>
              )}

              {mfaSecret && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold text-gray-400 tracking-widest uppercase">
                    Can&apos;t scan? Enter Setup Key manually
                  </p>
                  <div className="flex items-center gap-2 bg-[#1e2128] border border-gray-800 rounded-xl px-3 py-2.5">
                    <code className="text-[11px] text-[#cca05b] font-mono break-all flex-1 select-all">
                      {mfaSecret}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopySecret}
                      className="text-gray-400 hover:text-white transition-colors shrink-0 p-1"
                      title="Copy setup key"
                    >
                      {copiedSecret ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mfaError && (
                <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <p className="text-xs font-medium text-rose-300 leading-relaxed">{mfaError}</p>
                </div>
              )}

              <form onSubmit={handleMfaVerify} className="space-y-4">
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 tracking-widest uppercase mb-2">
                    Enter 6-Digit Code from App
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-4 py-3.5 bg-[#1e2128] border border-gray-800 rounded-xl text-white text-center text-lg font-mono tracking-[0.4em] focus:outline-none focus:border-[#cca05b] transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={mfaLoading || mfaCode.length !== 6}
                  className="w-full py-4 bg-gradient-to-r from-[#cca05b] to-[#b98846] text-[#15171c] text-xs font-black tracking-widest uppercase rounded-2xl shadow-lg shadow-[#cca05b]/20 hover:opacity-90 active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {mfaLoading ? 'VERIFYING CODE...' : 'VERIFY & ACTIVATE →'}
                </button>
              </form>

              <button
                type="button"
                onClick={handleCancelMfa}
                className="w-full py-2.5 text-[10px] font-bold text-gray-400 hover:text-white tracking-widest uppercase transition-colors flex items-center justify-center gap-1.5"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Cancel &amp; Back to Login
              </button>
            </div>
          </motion.div>
        )}

        {/* ── MODE 5: MICROSOFT AUTHENTICATOR VERIFICATION ── */}
        {mode === 'mfa-verify' && (
          <motion.div
            key="mfa-verify"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className="w-full max-w-md bg-[#15171c] rounded-3xl p-8 md:p-10 shadow-2xl border border-[#2a2d36]"
          >
            <CardHeader showBack onBack={handleCancelMfa} />

            <div className="space-y-4">
              <div className="p-3.5 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-[#cca05b] shrink-0 mt-0.5" />
                <p className="text-[11px] text-gray-300 leading-relaxed">
                  Enter the 6-digit verification code from your <span className="text-[#cca05b] font-semibold">Microsoft Authenticator</span> app to unlock the admin portal.
                </p>
              </div>

              {mfaError && (
                <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <p className="text-xs font-medium text-rose-300 leading-relaxed">{mfaError}</p>
                </div>
              )}

              <form onSubmit={handleMfaVerify} className="space-y-5">
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 tracking-widest uppercase mb-2">
                    Authenticator Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-4 py-3.5 bg-[#1e2128] border border-gray-800 rounded-xl text-white text-center text-lg font-mono tracking-[0.4em] focus:outline-none focus:border-[#cca05b] transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={mfaLoading || mfaCode.length !== 6}
                  className="w-full py-4 bg-gradient-to-r from-[#cca05b] to-[#b98846] text-[#15171c] text-xs font-black tracking-widest uppercase rounded-2xl shadow-lg shadow-[#cca05b]/20 hover:opacity-90 active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {mfaLoading ? 'VERIFYING...' : 'VERIFY & ACCESS PORTAL →'}
                </button>
              </form>

              <button
                type="button"
                onClick={handleCancelMfa}
                className="w-full py-2.5 text-[10px] font-bold text-gray-400 hover:text-white tracking-widest uppercase transition-colors flex items-center justify-center gap-1.5"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Sign Out &amp; Back to Login
              </button>
            </div>
          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
}
