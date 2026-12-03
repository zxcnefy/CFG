import { json, sessionUser } from './_lib/core.js';

export function GET(request) {
  const steamid = sessionUser(request);
  return json({ steamid: steamid || null });
}
