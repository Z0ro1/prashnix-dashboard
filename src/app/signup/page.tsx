'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Mail, User, KeyRound, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { AuthCardShell } from '@/components/AuthCardShell';
import { PasswordInput } from '@/components/PasswordInput';

export default function SignupPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
          inviteCode: inviteCode.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to create account.');
      }
      setSuccessMsg(
        data.message ||
          'Account created! Verify your email and wait for the owner to enable admin access.'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCardShell
      title="Create admin account"
      subtitle="Invite-only access for authorized Prashnix administrators."
      footer={
        <span>
          Already have an account?{' '}
          <Link href="/" className="font-medium text-slate-900 hover:underline">
            Sign in
          </Link>
        </span>
      }
    >
      {successMsg ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <p className="text-xs text-emerald-900 leading-relaxed">{successMsg}</p>
          </div>
          <Link
            href="/"
            className="w-full flex justify-center py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 transition-colors"
          >
            Back to sign in
          </Link>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleSignup}>
          <div>
            <label htmlFor="name" className="block text-xs font-medium text-slate-700 mb-1.5">
              Full name
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <User className="h-4 w-4 text-slate-400" />
              </div>
              <input
                id="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="block w-full pl-9 pr-3 text-sm border-slate-200 rounded-lg py-2 border focus:border-slate-400 focus:outline-none text-slate-900 bg-white placeholder:text-slate-400"
                placeholder="Your name"
              />
            </div>
          </div>

          <div>
            <label htmlFor="signup-email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Email address
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Mail className="h-4 w-4 text-slate-400" />
              </div>
              <input
                id="signup-email"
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

          <PasswordInput
            id="signup-password"
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            showStrength
          />

          <PasswordInput
            id="signup-confirm"
            label="Confirm password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
          />

          <div>
            <label htmlFor="invite-code" className="block text-xs font-medium text-slate-700 mb-1.5">
              Admin invite code
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <KeyRound className="h-4 w-4 text-slate-400" />
              </div>
              <input
                id="invite-code"
                type="password"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                className="block w-full pl-9 pr-3 text-sm border-slate-200 rounded-lg py-2 border focus:border-slate-400 focus:outline-none text-slate-900 bg-white placeholder:text-slate-400"
                placeholder="Enter invite code"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <p className="text-xs font-medium text-rose-700">{error}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex justify-center items-center gap-2 py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 className="animate-spin h-4 w-4" /> : 'Create account'}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}
