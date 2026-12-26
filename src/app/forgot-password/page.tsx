'use client';

import { useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Mail, Loader2, AlertCircle, CheckCircle2, ArrowLeft } from 'lucide-react';
import { AuthCardShell } from '@/components/AuthCardShell';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const redirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : undefined;

      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo,
      });

      if (resetErr) {
        throw resetErr;
      }

      // Non-enumerating confirmation message (prevents email probing)
      setSent(true);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to send password reset email right now.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCardShell
      title="Reset your password"
      subtitle="Enter your admin email and we'll send you a secure link to choose a new password."
      footer={
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-900 leading-relaxed space-y-1">
              <p className="font-medium">Check your inbox</p>
              <p>
                If an account exists for <span className="font-medium">{email.trim()}</span>, a
                password reset link has been sent. Open it to set a new password.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSent(false)}
            className="w-full py-2 px-4 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
          >
            Try another email
          </button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleResetRequest}>
          <div>
            <label htmlFor="reset-email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Email address
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Mail className="h-4 w-4 text-slate-400" />
              </div>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="block w-full pl-9 pr-3 text-sm border-slate-200 rounded-lg py-2 border focus:border-slate-400 focus:outline-none text-slate-900 bg-white placeholder:text-slate-400"
                placeholder="admin@prashnix.com"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
              <p className="text-xs font-medium text-rose-700">{error}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex justify-center items-center gap-2 py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 className="animate-spin h-4 w-4" /> : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}
