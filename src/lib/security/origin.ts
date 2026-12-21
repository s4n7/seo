/**
 * CSRF protection for mutating API routes (spec §16).
 * Validates that cross-origin requests carry a same-origin Origin header.
 * Vercel Cron requests (no Origin) must authenticate via CRON_SECRET instead.
 */

export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) {
    // Non-browser clients (curl, cron): allowed, auth is handled elsewhere.
    return true;
  }
  const host = request.headers.get('host');
  if (!host) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

export function csrfFailure(): Response {
  return new Response(JSON.stringify({ error: 'Cross-origin request rejected' }), {
    status: 403,
    headers: { 'content-type': 'application/json' },
  });
}

export function requireSameOrigin(request: Request): Response | null {
  return isSameOrigin(request) ? null : csrfFailure();
}

/** Bearer secret check for the cron worker endpoint. */
export function verifyCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization');
  if (header === `Bearer ${secret}`) return true;
  // Vercel Cron also sends the secret via this header.
  return request.headers.get('x-cron-secret') === secret;
}
