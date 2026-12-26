import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ADMIN_COOKIE_NAME,
  clearFailedLogin,
  createSignedAdminSession,
  getLoginRateLimitStatus,
  recordFailedLogin,
  SESSION_MAX_AGE_SECONDS,
  sha256TimingSafeEqual,
} from '@/lib/adminAuth';

const DEFAULT_ADMIN_EMAILS = ['sauravahire15@gmail.com', 'sauavahire15@gmail.com'];

function getAllowedEmails(): string[] {
  const envEmails = process.env.ADMIN_EMAILS?.trim();
  if (envEmails) {
    return envEmails
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
  }
  return DEFAULT_ADMIN_EMAILS;
}

function getClientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const limit = getLoginRateLimitStatus(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many failed attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} min.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
    );
  }

  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const normalizedEmail = (body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!normalizedEmail || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    let isAuthorized = false;

    // 1. Check server-only ADMIN_PASSWORD (never falls back to a hardcoded password)
    const envAdminPassword = process.env.ADMIN_PASSWORD?.trim();
    if (envAdminPassword && getAllowedEmails().includes(normalizedEmail)) {
      const passwordOk = await sha256TimingSafeEqual(password, envAdminPassword);
      if (passwordOk) {
        isAuthorized = true;
      }
    }

    // 2. Verify via Supabase Auth + require profiles.is_admin === true on the server
    if (!isAuthorized) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (supabaseUrl && supabaseAnonKey) {
        const supabase = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data, error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (!error && data.user) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('is_admin')
            .eq('id', data.user.id)
            .maybeSingle();
          if (profile?.is_admin === true) {
            isAuthorized = true;
          } else {
            recordFailedLogin(ip);
            return NextResponse.json(
              { error: 'This account does not have admin access.' },
              { status: 403 }
            );
          }
        }
      }
    }

    if (!isAuthorized) {
      recordFailedLogin(ip);
      return NextResponse.json({ error: 'Invalid admin credentials.' }, { status: 401 });
    }

    const token = await createSignedAdminSession(normalizedEmail);
    if (!token) {
      return NextResponse.json(
        { error: 'Server session secret is not configured.' },
        { status: 503 }
      );
    }

    clearFailedLogin(ip);
    const response = NextResponse.json({ success: true });
    response.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return response;
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
