import { originOf } from '../_lib/core.js';

// Step 1: send the visitor to Steam's OpenID login page.
export function GET(request) {
  const origin = originOf(request);
  const q = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${origin}/api/auth/callback`,
    'openid.realm': origin,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  });
  return Response.redirect(`https://steamcommunity.com/openid/login?${q}`, 302);
}
