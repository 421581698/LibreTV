/** Minimal application liveness for website monitoring.
 * This does not certify upstream data, playback, or user-session readiness.
 * Intentionally independent of cookies, secrets, and external services.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ service: 'libretv', status: 'ok' }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
