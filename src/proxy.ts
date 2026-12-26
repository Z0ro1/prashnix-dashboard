import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_COOKIE_NAME, verifySignedAdminSession } from '@/lib/adminAuth';

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const isDashboard = pathname.startsWith('/dashboard');
  const isAiApi = pathname.startsWith('/api/ai/');

  if (!isDashboard && !isAiApi) {
    return NextResponse.next();
  }

  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  const check = await verifySignedAdminSession(token);

  if (!check.valid) {
    if (isAiApi) {
      return NextResponse.json(
        { error: 'Unauthorized — admin session required.' },
        { status: 401 }
      );
    }
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = '/';
    loginUrl.search = '';
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/api/ai/:path*'],
};
