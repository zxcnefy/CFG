import { json, listPlayers } from './_lib/core.js';

// Public list of player pages for the home page.
export async function GET() {
  const players = (await listPlayers()).slice(0, 500);
  return json(players, 200, { 'Cache-Control': 'public, max-age=0, s-maxage=20, stale-while-revalidate=60' });
}
