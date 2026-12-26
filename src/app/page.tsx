'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { Mail, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { AuthCardShell } from '@/components/AuthCardShell';
import { PasswordInput } from '@/components/PasswordInput';

function LoginFormContent() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const resetSuccess = searchParams.get('reset') === 'success';

  useEffect(() => {
    // If already holding a valid server session, jump straight to dashboard
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((res) => {
        if (res.ok) router.replace('/dashboard');
      })
      .catch(() => {});
  }, [router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const normalizedEmail = email.trim().toLowerCase();

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Invalid login credentials');
      }

      // Sync Supabase browser session when credentials match a Supabase Auth account
      await supabase.auth
        .signInWithPassword({ email: normalizedEmail, password })
        .catch(() => {});

      router.replace('/dashboard');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'An error occurred during sign in');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCardShell
      title="Sign in to your account"
      subtitle="Enter your administrator credentials to access Prashnix."
      footer={
        <span>
          Have an invite code?{' '}
          <Link href="/signup" className="font-medium text-slate-900 hover:underline">
            Create admin account
          </Link>
        </span>
      }
    >
      <form className="space-y-4" onSubmit={handleLogin}>
        {resetSuccess && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <p className="text-xs font-medium text-emerald-800">
              Password updated successfully. Sign in with your new password.
            </p>
          </div>
        )}

        <div>
          <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1.5">
            Email address
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Mail className="h-4 w-4 text-slate-400" />
            </div>
            <input
              id="email"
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

        <div className="space-y-1.5">
          <PasswordInput
            id="password"
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
          />
          <div className="flex justify-end">
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
            >
              Forgot password?
            </Link>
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
          {loading ? <Loader2 className="animate-spin h-4 w-4" /> : 'Sign in'}
        </button>
      </form>
    </AuthCardShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <LoginFormContent />
    </Suspense>
  );
}
