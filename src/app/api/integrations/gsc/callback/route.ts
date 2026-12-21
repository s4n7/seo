import { NextResponse } from 'next/server';
import { googleOAuthConfig, exchangeCodeForTokens, encryptTokens, getAccessToken } from '@/lib/integrations/google-oauth';
import { encryptionAvailable } from '@/lib/security/crypto';
import { listGscSites } from '@/lib/integrations/search-console';
import { asJson } from '@/lib/supabase/json';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * OAuth callback: validates state, exchanges the code, lists properties and
 * stores the (encrypted) refresh token + selected property in integrations.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  const appUrl = process.env.APP_URL ?? url.origin;
  const redirectUri = `${appUrl}/api/integrations/gsc/callback`;

  if (errorParam) {
    return NextResponse.redirect(`${appUrl}/integrations?error=${encodeURIComponent(errorParam)}`);
  }
  if (!code || !state) {
    return NextResponse.redirect(`${appUrl}/integrations?error=missing_code_or_state`);
  }

  // CSRF: state must match the HttpOnly cookie set at authorize time.
  const cookieState = request.headers
    .get('cookie')
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('gsc_oauth_state='))
    ?.split('=')[1];
  if (!cookieState || cookieState !== state) {
    return NextResponse.redirect(`${appUrl}/integrations?error=oauth_state_mismatch`);
  }

  const conf = googleOAuthConfig('GOOGLE_SEARCH_CONSOLE');
  if (!conf) {
    return NextResponse.redirect(`${appUrl}/integrations?error=oauth_client_not_configured`);
  }
  if (!encryptionAvailable()) {
    return NextResponse.redirect(`${appUrl}/integrations?error=encryption_key_missing`);
  }

  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return NextResponse.redirect(`${appUrl}/login?next=/integrations`);
  }

  try {
    const tokens = await exchangeCodeForTokens(conf, code, redirectUri);
    const { accessToken } = await getAccessToken(conf, tokens.refreshToken);
    const sites = await listGscSites(accessToken);

    const config = {
      tokens: encryptTokens({ refreshToken: tokens.refreshToken, accessToken, expiresAt: Date.now() + tokens.expiresIn * 1000 }),
      property: sites[0]?.siteUrl ?? null,
      properties: sites.map((s) => s.siteUrl),
    };

    const { error } = await supabase
      .from('integrations')
      .upsert(
        {
          user_id: data.user.id,
          provider: 'search_console',
          status: 'connected',
          config: asJson(config),
          last_synced_at: null,
          last_error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,provider' }
      );
    if (error) {
      return NextResponse.redirect(`${appUrl}/integrations?error=storage_failed`);
    }

    const response = NextResponse.redirect(`${appUrl}/integrations?connected=search_console`);
    response.cookies.delete('gsc_oauth_state');
    return response;
  } catch (e) {
    const message = e instanceof Error ? e.message : 'oauth_failed';
    return NextResponse.redirect(`${appUrl}/integrations?error=${encodeURIComponent(message.slice(0, 120))}`);
  }
}
