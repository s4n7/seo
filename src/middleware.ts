import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Middleware: Supabase session refresh + route protection (spec §16).
 * - Unauthenticated users are redirected to /login (public paths excluded).
 * - Authenticated users hitting /login or /register are sent to /dashboard.
 * - Mutating API requests from browsers must be same-origin (CSRF).
 */

const PUBLIC_PATHS = ['/', '/login', '/register', '/auth/callback'];
const PUBLIC_PREFIXES = ['/api/cron', '/api/integrations/gsc'];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // CSRF: same-origin enforcement for browser mutations (exempt cron/oauth).
  if (pathname.startsWith('/api/') && !PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const origin = request.headers.get('origin');
      if (origin) {
        try {
          if (new URL(origin).host !== request.headers.get('host')) {
            return NextResponse.json({ error: 'Cross-origin request rejected' }, { status: 403 });
          }
        } catch {
          return NextResponse.json({ error: 'Cross-origin request rejected' }, { status: 403 });
        }
      }
    }
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublicPath = PUBLIC_PATHS.some((p) => pathname === p) || pathname.startsWith('/api/') || pathname.startsWith('/_next') || pathname.startsWith('/favicon');

  if (!user && !isPublicPath) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  if (user && (pathname === '/login' || pathname === '/register')) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
