"use client";

/**
 * /admin/reset-password
 * ────────────────────────────────────────────────────────────────────────────
 * Supabase sends the administrator to this page with a URL fragment:
 *   #access_token=...&refresh_token=...&type=recovery
 *
 * Security model:
 * 1. Parse the hash and call supabase.auth.setSession() to establish a
 *    temporary recovery session valid only for password update.
 * 2. Before rendering the new-password form, hit /api/admin/reset-password
 *    (GET) to verify the user has an ACTIVE record in the administrators table.
 *    Inactive admins cannot reset their way back in.
 * 3. On submit, call supabase.auth.updateUser({ password }) with the
 *    recovery session in scope.
 * 4. Sign out the recovery session and redirect to /admin/login.
 *
 * Design: matches the existing admin portal dark theme.
 */

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles, Eye, EyeOff, AlertCircle, CheckCircle2,
  KeyRound, Loader2, ShieldAlert
} from 'lucide-react';
import { createClient } from '@/utils/supabase/client';

type ResetStep = 'verifying' | 'ready' | 'success' | 'error' | 'inactive';

function PasswordStrengthBar({ password }: { password: string }) {
  const checks = [
    { label: 'At least 8 characters', pass: password.length >= 8 },
    { label: 'Uppercase letter', pass: /[A-Z]/.test(password) },
    { label: 'Number', pass: /[0-9]/.test(password) },
    { label: 'Special character', pass: /[^A-Za-z0-9]/.test(password) },
  ];
  const score = checks.filter((c) => c.pass).length;
  const colors = ['', 'bg-rose-500', 'bg-amber-500', 'bg-yellow-400', 'bg-emerald-500'];
  const labels = ['', 'Weak', 'Fair', 'Good', 'Strong'];

  if (!password) return null;
  return (
    <div className="space-y-2 pt-1">
      <div className="flex gap-1">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className={`h-1 flex-1 rounded-full transition-colors duration-300 ${i <= score ? colors[score] : 'bg-white/10'}`}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {checks.map((c) => (
          <span
            key={c.label}
            className={`text-[10px] font-semibold transition-colors ${c.pass ? 'text-emerald-400' : 'text-gray-500'}`}
          >
            {c.pass ? '✓' : '·'} {c.label}
          </span>
        ))}
      </div>
      {score > 0 && (
        <p className={`text-[10px] font-black tracking-widest uppercase ${colors[score].replace('bg-', 'text-')}`}>
          {labels[score]}
        </p>
      )}
    </div>
  );
}

export default function AdminResetPasswordPage() {
  const router = useRouter();

  const [step, setStep] = useState<ResetStep>('verifying');
  const [errorMsg, setErrorMsg] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [refreshToken, setRefreshToken] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // ── Step 1: Parse URL hash and verify admin status ────────────────────────
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) {
      setErrorMsg('Invalid or expired reset link. Please request a new one.');
      setStep('error');
      return;
    }

    const params = new URLSearchParams(hash.substring(1));
    const at = params.get('access_token') || '';
    const rt = params.get('refresh_token') || '';
    const type = params.get('type') || '';

    if (type !== 'recovery' || !at) {
      setErrorMsg('This link is not a valid password recovery link.');
      setStep('error');
      return;
    }

    setAccessToken(at);
    setRefreshToken(rt);

    const supabase = createClient();

    // Establish recovery session in Supabase client
    supabase.auth
      .setSession({ access_token: at, refresh_token: rt })
      .then(async ({ error }) => {
        if (error) {
          setErrorMsg('Recovery link has expired or is invalid. Please request a new password reset.');
          setStep('error');
          return;
        }

        // Server-side: verify this person has an ACTIVE administrators record
        try {
          const res = await fetch('/api/admin/reset-password', {
            headers: { Authorization: `Bearer ${at}` },
          });
          const data = await res.json();

          if (!data.success) {
            if (data.inactive) {
              setStep('inactive');
            } else {
              setErrorMsg(data.error || 'This account is not authorized for admin password reset.');
              setStep('error');
            }
            // Sign out the recovery session immediately — no access granted
            await supabase.auth.signOut();
            return;
          }

          setStep('ready');
        } catch {
          setErrorMsg('Unable to verify administrator status. Please try again later.');
          setStep('error');
          await supabase.auth.signOut();
        }
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Step 2: Submit new password ───────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    // Client-side validation
    if (newPassword.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }
    if (!/[A-Z]/.test(newPassword)) {
      setFormError('Password must contain at least one uppercase letter.');
      return;
    }
    if (!/[0-9]/.test(newPassword)) {
      setFormError('Password must contain at least one number.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const supabase = createClient();
      // Update password via recovery session already set
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) {
        setFormError(updateError.message || 'Failed to update password. Please try again.');
        return;
      }

      // Sign out the recovery session — force fresh login
      await supabase.auth.signOut();
      setStep('success');

      // Auto-redirect to login after 3 seconds
      setTimeout(() => router.replace('/admin/login'), 3000);
    } catch (err: any) {
      setFormError(err.message || 'An unexpected error occurred.');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Shared card wrapper ───────────────────────────────────────────────────
  const BrandHeader = () => (
    <div className="space-y-3 text-center">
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

        {/* ── VERIFYING ───────────────────────────────────────────────── */}
        {step === 'verifying' && (
          <motion.div
            key="verifying"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-center"
          >
            <BrandHeader />
            <div className="flex flex-col items-center space-y-3">
              <Loader2 className="w-8 h-8 text-[#cca05b] animate-spin" />
              <p className="text-xs text-gray-400 font-semibold">Verifying reset link…</p>
            </div>
          </motion.div>
        )}

        {/* ── READY: New password form ─────────────────────────────────── */}
        {step === 'ready' && (
          <motion.div
            key="ready"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-left"
          >
            <BrandHeader />

            <div className="text-center space-y-1">
              <div className="inline-flex items-center space-x-2 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-xl">
                <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-[10px] font-black text-emerald-400 tracking-widest uppercase">
                  Secure Reset Verified
                </span>
              </div>
              <p className="text-[11px] text-gray-400 pt-1">
                Choose a strong new password for your administrator account.
              </p>
            </div>

            {formError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* New password */}
              <div className="space-y-1.5">
                <label htmlFor="new-password" className="text-[10px] font-bold text-gray-400 tracking-widest uppercase">
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="new-password"
                    type={showNew ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="w-full bg-[#202229] border border-white/10 px-4 py-3 pr-11 rounded-2xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#cca05b] transition-colors"
                  />
                  <button
                    type="button"
                    aria-label={showNew ? 'Hide password' : 'Show password'}
                    onClick={() => setShowNew((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-[#cca05b] transition-colors rounded-lg focus:outline-none focus:ring-1 focus:ring-[#cca05b]"
                  >
                    {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <PasswordStrengthBar password={newPassword} />
              </div>

              {/* Confirm password */}
              <div className="space-y-1.5">
                <label htmlFor="confirm-password" className="text-[10px] font-bold text-gray-400 tracking-widest uppercase">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="confirm-password"
                    type={showConfirm ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full bg-[#202229] border border-white/10 px-4 py-3 pr-11 rounded-2xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#cca05b] transition-colors"
                  />
                  <button
                    type="button"
                    aria-label={showConfirm ? 'Hide password' : 'Show password'}
                    onClick={() => setShowConfirm((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-[#cca05b] transition-colors rounded-lg focus:outline-none focus:ring-1 focus:ring-[#cca05b]"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword && newPassword !== confirmPassword && (
                  <p className="text-[10px] text-rose-400 font-semibold">Passwords do not match.</p>
                )}
                {confirmPassword && newPassword === confirmPassword && confirmPassword.length >= 8 && (
                  <p className="text-[10px] text-emerald-400 font-semibold">✓ Passwords match.</p>
                )}
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3.5 bg-[#cca05b] hover:bg-[#d8ae69] text-[#15171c] text-xs font-black tracking-widest uppercase rounded-2xl transition-all shadow-md disabled:opacity-50 flex items-center justify-center space-x-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>UPDATING PASSWORD…</span>
                    </>
                  ) : (
                    <span>SET NEW PASSWORD →</span>
                  )}
                </button>
              </div>
            </form>

            <p className="text-[10px] text-center text-gray-500">
              After reset, you will be redirected to login. MFA requirements still apply.
            </p>
          </motion.div>
        )}

        {/* ── SUCCESS ──────────────────────────────────────────────────── */}
        {step === 'success' && (
          <motion.div
            key="success"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-center"
          >
            <BrandHeader />
            <div className="flex flex-col items-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7 text-emerald-400" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-sm font-black text-white">Password Updated</h2>
                <p className="text-[11px] text-gray-400 leading-relaxed max-w-xs mx-auto">
                  Your administrator password has been changed successfully. You will be redirected to the login page in a moment.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-center space-x-2 text-[10px] text-[#cca05b] font-bold">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Redirecting to login…</span>
            </div>
          </motion.div>
        )}

        {/* ── INACTIVE ADMIN ───────────────────────────────────────────── */}
        {step === 'inactive' && (
          <motion.div
            key="inactive"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-center"
          >
            <BrandHeader />
            <div className="flex flex-col items-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                <ShieldAlert className="w-7 h-7 text-amber-400" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-sm font-black text-white">Account Deactivated</h2>
                <p className="text-[11px] text-gray-400 leading-relaxed max-w-xs mx-auto">
                  This administrator account has been deactivated. Password reset cannot restore access.
                  Please contact your Super Administrator.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => router.replace('/admin/login')}
              className="w-full py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-black tracking-widest uppercase rounded-2xl transition-all"
            >
              ← BACK TO LOGIN
            </button>
          </motion.div>
        )}

        {/* ── ERROR ────────────────────────────────────────────────────── */}
        {step === 'error' && (
          <motion.div
            key="error"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-[#15171c] border border-white/10 p-8 sm:p-10 rounded-[32px] shadow-2xl space-y-6 text-center"
          >
            <BrandHeader />
            <div className="flex flex-col items-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center">
                <AlertCircle className="w-7 h-7 text-rose-400" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-sm font-black text-white">Reset Link Invalid</h2>
                <p className="text-[11px] text-gray-400 leading-relaxed max-w-xs mx-auto">{errorMsg}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => router.replace('/admin/login')}
              className="w-full py-3.5 bg-[#cca05b] hover:bg-[#d8ae69] text-[#15171c] text-xs font-black tracking-widest uppercase rounded-2xl transition-all shadow-md"
            >
              REQUEST NEW RESET LINK
            </button>
          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
}
