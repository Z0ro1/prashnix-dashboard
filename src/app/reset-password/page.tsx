'use client';

import { useEffect, useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { Loader2, AlertCircle } from 'lucide-react';
import { AuthCardShell } from '@/components/AuthCardShell';
import { PasswordInput } from '@/components/PasswordInput';

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checkingLink, setCheckingLink] = useState(true);
  const [linkValid, setLinkValid] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function verifyRecoveryLink() {
      try {
        // 1. Handle PKCE flow (?code=...)
        const code = searchParams.get('code');
        if (code) {
          const { error: exchErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exchErr) throw exchErr;
          if (active) {
            setLinkValid(true);
            setCheckingLink(false);
          }
          return;
        }

        // 2. Handle implicit recovery hash (#access_token=...&type=recovery) or active recovery session
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (active) {
          if (session) {
            setLinkValid(true);
          } else {
            setError('This reset link is invalid or has expired. Please request a new link.');
          }
          setCheckingLink(false);
        }
      } catch {
        if (active) {
          setError('This reset link is invalid or has expired. Please request a new link.');
          setCheckingLink(false);
        }
      }
    }

    verifyRecoveryLink();
    return () => {
      active = false;
    };
  }, [searchParams]);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updateErr) throw updateErr;

      await supabase.auth.signOut().catch(() => {});
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      router.replace('/?reset=success');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCardShell
      title="Set a new password"
      subtitle="Choose a strong password (minimum 8 characters) for your admin account."
      footer={
        <Link href="/forgot-password" className="font-medium text-slate-700 hover:text-slate-900">
          Need a new reset link?
        </Link>
      }
    >
      {checkingLink ? (
        <div className="py-8 flex flex-col items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-slate-700" />
          <span>Verifying secure reset link...</span>
        </div>
      ) : !linkValid ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <p className="text-xs font-medium text-rose-700">
              {error || 'Invalid or expired reset link.'}
            </p>
          </div>
          <Link
            href="/forgot-password"
            className="w-full flex justify-center py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 transition-colors"
          >
            Request new link
          </Link>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleUpdatePassword}>
          <PasswordInput
            id="new-password"
            label="New password"
            value={newPassword}
            onChange={setNewPassword}
            autoComplete="new-password"
            showStrength
          />

          <PasswordInput
            id="confirm-new-password"
            label="Confirm new password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
          />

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
            {loading ? <Loader2 className="animate-spin h-4 w-4" /> : 'Update password'}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <ResetPasswordContent />
    </Suspense>
  );
}
