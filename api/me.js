import { json, sessionUser, loadProfile } from './_lib/core.js';

export async function GET(request) {
  const steamid = sessionUser(request);
  if (!steamid) return json({ steamid: null });
  const p = await loadProfile(steamid).catch(() => null);
  return json({ steamid, nick: p?.nick || '', avatar: p?.avatar || '' });
}
