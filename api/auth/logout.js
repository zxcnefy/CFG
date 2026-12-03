import { clearCookie, originOf } from '../_lib/core.js';

export function GET(request) {
  return new Response(null, {
    status: 302,
    headers: { Location: `${originOf(request)}/`, 'Set-Cookie': clearCookie(), 'Cache-Control': 'no-store' },
  });
}
