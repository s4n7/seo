import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { googleOAuthConfig, buildAuthUrl } from '@/lib/integrations/google-oauth';
import { GSC_SCOPES } from '@/lib/integrations/search-console';

export const dynamic = 'force-dynamic';

/**
 * Starts the Google Search Console OAuth flow.
 * CSRF protection: random state stored in an HttpOnly cookie and validated
 * in the callback.
 */
export async function GET(request: Request) {
  const conf = googleOAuthConfig('GOOGLE_SEARCH_CONSOLE');
  if (!conf) {
    return NextResponse.json(
      { error: 'Search Console OAuth client is not configured (GOOGLE_SEARCH_CONSOLE_CLIENT_ID / CLIENT_SECRET).' },
      { status: 503 }
    );
  }

  const appUrl = process.env.APP_URL ?? new URL(request.url).origin;
  const redirectUri = `${appUrl}/api/integrations/gsc/callback`;
  const state = crypto.randomBytes(16).toString('hex');

  const response = NextResponse.redirect(buildAuthUrl(conf, redirectUri, GSC_SCOPES, state));
  response.cookies.set('gsc_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return response;
}
