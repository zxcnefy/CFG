import {
  originOf, sessionCookie, loadProfile, saveProfile, emptyProfile, steamPersona, isSteamId, faceitLink,
} from '../_lib/core.js';

const STEAM = 'https://steamcommunity.com/openid/login';

function fail(origin) {
  return new Response(null, { status: 302, headers: { Location: `${origin}/?login=failed`, 'Cache-Control': 'no-store' } });
}

// Step 2: Steam sends the visitor back here; ask Steam to confirm the signature.
export async function GET(request) {
  const origin = originOf(request);
  const params = new URL(request.url).searchParams;

  if (params.get('openid.mode') !== 'id_res') return fail(origin);
  if (params.get('openid.op_endpoint') !== STEAM) return fail(origin);
  if (!(params.get('openid.return_to') || '').startsWith(`${origin}/api/auth/callback`)) return fail(origin);
  const m = (params.get('openid.claimed_id') || '').match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/);
  if (!m || !isSteamId(m[1]) || params.get('openid.identity') !== params.get('openid.claimed_id')) return fail(origin);
  const steamid = m[1];

  const check = new URLSearchParams();
  for (const [k, v] of params) if (k.startsWith('openid.')) check.set(k, v);
  check.set('openid.mode', 'check_authentication');
  try {
    const r = await fetch(STEAM, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: check,
      signal: AbortSignal.timeout(8000),
    });
    if (!/is_valid\s*:\s*true/.test(await r.text())) return fail(origin);
  } catch { return fail(origin); }

  // First login: create the player's page.
  const existing = await loadProfile(steamid);
  const [persona, faceit] = await Promise.all([steamPersona(steamid), existing ? '' : faceitLink(steamid)]);
  let firstTime = false;
  if (!existing) {
    const page = emptyProfile(steamid, persona.nick, persona.avatar);
    if (faceit) page.links.push(['FACEIT', faceit]);
    await saveProfile(page);
    firstTime = true;
  } else if (persona.avatar && existing.avatar !== persona.avatar) {
    // keeps the Steam avatar fresh (and stores the built-in NeFy page on its first login)
    await saveProfile({ ...existing, avatar: persona.avatar });
  }

  return new Response(null, {
    status: 302,
    headers: { Location: `${origin}/u/${steamid}${firstTime ? '?edit=1' : ''}`, 'Set-Cookie': sessionCookie(steamid), 'Cache-Control': 'no-store' },
  });
}
