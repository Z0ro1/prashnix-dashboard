'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { ShieldCheck, LogOut, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { PasswordInput } from '@/components/PasswordInput';

export default function AccountSettingsPage() {
  const router = useRouter();
  const [email, setEmail] = useState<string>('');
  const [hasSupabaseSession, setHasSupabaseSession] = useState<boolean>(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { email?: string }) => {
        if (d.email) setEmail(d.email);
      })
      .catch(() => {});

    supabase.auth
      .getSession()
      .then(({ data }) => setHasSupabaseSession(Boolean(data.session)))
      .catch(() => {});
  }, []);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updateErr) throw updateErr;

      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password updated successfully.');
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update password. Use Forgot Password from the sign-in screen if signed in via env password.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSignOutEverywhere = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await supabase.auth.signOut({ scope: 'global' }).catch(() => {});
    router.replace('/');
  };

  return (
    <div className="max-w-2xl mx-auto pb-16 space-y-6">
      <div>
        <h1 className="text-2xl font-medium text-slate-900 tracking-tight">Account &amp; security</h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage your administrator session and password.
        </p>
      </div>

      {/* Session Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <ShieldCheck size={18} />
          </div>
          <div>
            <div className="text-sm font-medium text-slate-900">{email || 'Administrator'}</div>
            <div className="text-xs text-slate-500 mt-0.5">
              Verified HttpOnly signed session · 7-day expiry
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSignOutEverywhere}
          className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
        >
          <LogOut size={14} />
          Sign out all devices
        </button>
      </div>

      {/* Change Password Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Change password</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {hasSupabaseSession
              ? 'Update your Supabase admin account password immediately.'
              : 'You are currently signed in via environment password (ADMIN_PASSWORD). Update ADMIN_PASSWORD in Vercel or sign in with your Supabase admin account to change password here.'}
          </p>
        </div>

        <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
          <PasswordInput
            id="acct-new-pw"
            label="New password"
            value={newPassword}
            onChange={setNewPassword}
            autoComplete="new-password"
            showStrength
          />

          <PasswordInput
            id="acct-confirm-pw"
            label="Confirm new password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
          />

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <p className="text-xs font-medium text-rose-700">{error}</p>
            </div>
          )}

          {success && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <p className="text-xs font-medium text-emerald-800">{success}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={saving || !hasSupabaseSession}
            className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 transition-colors"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            Update password
          </button>
        </form>
      </div>
    </div>
  );
}
