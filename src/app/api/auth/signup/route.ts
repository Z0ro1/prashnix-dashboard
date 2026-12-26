import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  getLoginRateLimitStatus,
  recordFailedLogin,
  sha256TimingSafeEqual,
} from '@/lib/adminAuth';

function getClientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const limit = getLoginRateLimitStatus(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} min.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
    );
  }

  try {
    const body = (await req.json()) as {
      email?: string;
      password?: string;
      inviteCode?: string;
      name?: string;
    };

    const email = (body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const inviteCode = (body.inviteCode || '').trim();
    const name = (body.name || '').trim().slice(0, 60);

    if (!EMAIL_REGEX.test(email)) {
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: 'Password must be at least 8 characters long.' },
        { status: 400 }
      );
    }

    // Fail-closed security: never allow uninvited strangers to create admin accounts.
    const requiredInvite = process.env.ADMIN_INVITE_CODE?.trim();
    if (!requiredInvite) {
      return NextResponse.json(
        {
          error:
            'Admin signup is locked. Set ADMIN_INVITE_CODE in Vercel environment variables to allow new invites, or sign in with your existing admin account.',
        },
        { status: 403 }
      );
    }

    if (!inviteCode || !(await sha256TimingSafeEqual(inviteCode, requiredInvite))) {
      recordFailedLogin(ip);
      return NextResponse.json({ error: 'Invalid invite code.' }, { status: 403 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: 'Supabase configuration is missing.' }, { status: 500 });
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: name ? { full_name: name } : undefined,
      },
    });

    if (error) {
      return NextResponse.json({ error: error.message || 'Unable to create account.' }, { status: 400 });
    }

    // Note: Supabase trigger `trg_guard_profile_integrity` enforces is_admin = false on client inserts.
    // The owner approves new invited accounts in Supabase (profiles.is_admin = true) or via service role.
    const needsConfirmation = !data.session;
    return NextResponse.json({
      success: true,
      needsConfirmation,
      message: needsConfirmation
        ? 'Account created! Verify your email, then ask the owner to enable admin access on your profile.'
        : 'Account created! Ask the owner to enable admin access (is_admin = true) before signing in.',
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}
