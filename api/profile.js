import { json, sessionUser, isSteamId, loadProfile, saveProfile, sanitize, originOf, crosshairPreview, crosshairCvars } from './_lib/core.js';

const MAX_BODY = 100_000;

// Anyone can read a page.
export async function GET(request) {
  const id = new URL(request.url).searchParams.get('id');
  if (!isSteamId(id)) return json({ error: 'bad_id' }, 400);
  const profile = await loadProfile(id);
  return profile ? json({ ...profile, xh: crosshairPreview(profile.cs?.crosshair), xcv: crosshairCvars(profile.cs?.crosshair) }) : json({ error: 'not_found' }, 404);
}

// Only the signed-in player can change their own page.
export async function PUT(request) {
  const steamid = sessionUser(request);
  if (!steamid) return json({ error: 'not_signed_in' }, 401);
  const origin = request.headers.get('origin');
  if (origin && origin !== originOf(request)) return json({ error: 'bad_origin' }, 403);
  if (!(request.headers.get('content-type') || '').includes('application/json')) return json({ error: 'bad_type' }, 415);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'bad_json' }, 400); }

  const prev = await loadProfile(steamid);
  const saved = await saveProfile(sanitize(body, steamid, prev));
  return json({ ...saved, xh: crosshairPreview(saved.cs?.crosshair), xcv: crosshairCvars(saved.cs?.crosshair) });
}
