import { createHmac, timingSafeEqual } from 'node:crypto';
import { get, put, list, BlobPreconditionFailedError } from '@vercel/blob';
import { crosshairPreview, crosshairCvars } from './crosshair.js';
export { crosshairPreview, crosshairCvars };

export const OWNER_ID = '76561198724315262';
const COOKIE = 'cfg_session';
const SESSION_DAYS = 30;
const ID_RE = /^7656119\d{10}$/;

export const isSteamId = (id) => typeof id === 'string' && ID_RE.test(id);

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export function originOf(request) {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  return `${proto}://${host}`;
}

// ---------- session cookie: base64url(payload).hmac ----------
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET is not set');
  return s;
}
const sign = (data) => createHmac('sha256', secret()).update(data).digest('base64url');

export function sessionCookie(steamid) {
  const payload = Buffer.from(JSON.stringify({ s: steamid, e: Date.now() + SESSION_DAYS * 864e5 })).toString('base64url');
  const value = `${payload}.${sign(payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function sessionUser(request) {
  const raw = request.headers.get('cookie') || '';
  const m = raw.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [payload, mac] = m[1].split('.');
  if (!payload || !mac) return null;
  const a = Buffer.from(mac), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { s, e } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return isSteamId(s) && e > Date.now() ? s : null;
  } catch { return null; }
}

// ---------- profile storage (private Vercel Blob) ----------
const path = (id) => `profiles/${id}.json`;

export async function loadProfile(id) {
  const res = await get(path(id), { access: 'private', useCache: false }).catch((e) => {
    if (e && /not.?found/i.test(e.name + e.message)) return null;
    throw e;
  });
  if (!res || res.statusCode !== 200) return id === OWNER_ID ? ownerSeed() : null;
  return JSON.parse(await new Response(res.stream).text());
}

export async function saveProfile(profile) {
  await put(path(profile.steamid), JSON.stringify(profile), {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
  });
  await touchIndex(profile).catch((e) => console.error('index update failed', e));
  return profile;
}

// ---------- player list (index.json: one short entry per page) ----------
const INDEX = 'index.json';
const entry = (p) => ({
  id: p.steamid, nick: p.nick, avatar: p.avatar || '', updated: p.updated,
  dpi: p.cs?.dpi || '', sens: p.cs?.cvars?.sensitivity || '',
  crosshair: p.cs?.crosshair || '', xh: crosshairPreview(p.cs?.crosshair),
});
const byUpdated = (a, b) => String(b.updated).localeCompare(String(a.updated));

async function readIndex() {
  const r = await get(INDEX, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return { etag: r.blob.etag, list: JSON.parse(await new Response(r.stream).text()) };
}

async function rebuildIndex() {
  const out = [];
  let cursor;
  do {
    const r = await list({ prefix: 'profiles/', cursor, limit: 1000 });
    for (const b of r.blobs) {
      const id = b.pathname.slice('profiles/'.length, -'.json'.length);
      const p = isSteamId(id) ? await loadProfile(id) : null;
      if (p) out.push(entry(p));
    }
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  if (!out.some((e) => e.id === OWNER_ID)) out.push(entry(ownerSeed()));
  out.sort(byUpdated);
  await put(INDEX, JSON.stringify(out), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json' });
  return out;
}

async function touchIndex(profile) {
  for (let i = 0; i < 4; i++) {
    const idx = await readIndex();
    if (!idx) { await rebuildIndex(); return; }
    const next = [entry(profile), ...idx.list.filter((e) => e.id !== profile.steamid)].sort(byUpdated);
    try {
      await put(INDEX, JSON.stringify(next), { access: 'private', addRandomSuffix: false, contentType: 'application/json', ifMatch: idx.etag });
      return;
    } catch (e) {
      if (!(e instanceof BlobPreconditionFailedError)) throw e;
    }
  }
}

export async function listPlayers() {
  const idx = await readIndex();
  // entries written before crosshair previews existed get rebuilt once
  if (!idx || idx.list.some((e) => !('crosshair' in e))) return rebuildIndex();
  return idx.list;
}

// ---------- validation ----------
const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const text = (v, max) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').slice(0, max);
const pairs = (v, n, kMax, vMax) => (Array.isArray(v) ? v : []).filter(Array.isArray).slice(0, n).map(([k, x]) => [str(k, kMax), str(x, vMax)]).filter(([k]) => k);
const today = () => new Date().toISOString().slice(0, 10);

export function cleanNick(v) {
  // strip invisible / tag characters some Steam names use
  const s = str(v, 64).replace(/[​-‏⁠-⁯﻿]|[\u{e0000}-\u{e007f}]/gu, '').trim().slice(0, 32);
  return s || 'Player';
}

export function sanitize(input, steamid, prev) {
  const p = input && typeof input === 'object' ? input : {};
  const cs = p.cs && typeof p.cs === 'object' ? p.cs : {};
  const cvars = {};
  if (cs.cvars && typeof cs.cvars === 'object') {
    for (const [k, v] of Object.entries(cs.cvars).slice(0, 80)) {
      if (/^[a-z_][\w.]{0,63}$/i.test(k)) cvars[k.toLowerCase()] = str(v, 64);
    }
  }
  return {
    steamid,
    avatar: prev?.avatar || '',
    nick: cleanNick(p.nick || prev?.nick),
    links: pairs(p.links, 6, 24, 300).filter(([, u]) => /^https:\/\/[^\s"<>]+$/i.test(u)),
    updated: today(),
    pc: pairs(p.pc, 16, 32, 120),
    gear: pairs(p.gear, 16, 32, 120),
    cs: {
      dpi: str(cs.dpi, 40), polling: str(cs.polling, 40), scaling: str(cs.scaling, 40),
      res: str(cs.res, 40), rapid: str(cs.rapid, 40), crosshair: str(cs.crosshair, 80),
      launch: str(cs.launch, 400), desc: text(cs.desc, 1500),
      cvars,
      binds: pairs(cs.binds, 150, 32, 1000),
    },
  };
}

// ---------- new profiles ----------
export function emptyProfile(steamid, nick, avatar) {
  return {
    steamid, nick: cleanNick(nick), avatar: avatar || '',
    links: [['Steam', `https://steamcommunity.com/profiles/${steamid}/`]],
    updated: today(),
    pc: ['CPU', 'GPU', 'Motherboard', 'RAM', 'Cooling', 'PSU', 'SSD', 'Case'].map((k) => [k, '']),
    gear: ['Headset', 'Mouse', 'Keyboard', 'Mousepad', 'Monitor'].map((k) => [k, '']),
    cs: { dpi: '', polling: '', scaling: '', res: '', rapid: '', launch: '', desc: '', crosshair: '', cvars: {}, binds: [] },
  };
}

export async function steamPersona(steamid) {
  try {
    const r = await fetch(`https://steamcommunity.com/profiles/${steamid}/?xml=1`, { signal: AbortSignal.timeout(5000) });
    const x = await r.text();
    const pick = (tag) => (x.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`)) || [])[1] || '';
    const avatar = pick('avatarMedium');
    return { nick: pick('steamID'), avatar: /^https:\/\/[a-z0-9.-]+\.(steamstatic|akamaihd)\.(com|net)\//i.test(avatar) ? avatar : '' };
  } catch { return { nick: '', avatar: '' }; }
}

// FACEIT profile link for a Steam account, or '' when there is none (or FACEIT does not answer in time).
export async function faceitLink(steamid) {
  if (!isSteamId(steamid)) return '';
  for (const game of ['cs2', 'csgo']) {
    try {
      const r = await fetch(`https://api.faceit.com/users/v1/users?game_id=${steamid}&game=${game}`, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) continue;
      const nick = ((await r.json()).payload || [])[0]?.nickname || '';
      if (/^[\w.-]{2,32}$/.test(nick)) return `https://www.faceit.com/en/players/${encodeURIComponent(nick)}`;
    } catch {}
  }
  return '';
}

export function ownerSeed() {
  return {
    steamid: OWNER_ID, nick: 'NeFy', avatar: '',
    links: [['Steam', 'https://steamcommunity.com/id/zxcnefy/'], ['FACEIT', 'https://www.faceit.com/en/players/NeFy'], ['Trade', 'https://steamcommunity.com/tradeoffer/new/?partner=764049534&token=268rBp-k']],
    updated: '2026-12-03',
    pc: [['CPU', 'AMD Ryzen 7 9800X3D'], ['GPU', 'MSI RTX 5060 Ventus 2X OC 8GB'], ['Motherboard', 'ASRock B850M Pro RS WiFi'], ['RAM', 'Corsair Vengeance RGB DDR5 32GB 6000 MHz CL30'], ['Cooling', 'Cooler Master MasterLiquid 240L Core'], ['PSU', 'Thermalright TG S 650W Gold'], ['SSD', 'Kingston NV3 1TB PCIe 4.0'], ['Case', 'Montech KING 65 Pro White']],
    gear: [['Headset', 'Logitech G Pro X 2 Lightspeed'], ['Mouse', 'Logitech Superstrike X2'], ['Keyboard', 'Logitech G Pro X 2 Rapid'], ['Mousepad', 'SteelSeries QcK Heavy XXL, white'], ['Monitor', 'AOC 25G4S/XU, 25", 300 Hz'], ['2nd monitor', '144 Hz']],
    cs: {
      dpi: '', polling: '', scaling: '', res: '', rapid: '',
      launch: '-language english -high -novid -nojoy -noreflex +rate 1000000', desc: '',
      crosshair: 'CSZW4HcmXdZmofJQHu8OtLdabzCjE48GQWUjhxUBiHZ4hC',
      cvars: { viewmodel_fov: '68', viewmodel_offset_x: '2.5', viewmodel_offset_y: '2', viewmodel_offset_z: '-2', cl_hud_color: '11', safezonex: '1', safezoney: '1', cl_hud_radar_scale: '1', cl_radar_scale: '0.28', cl_radar_always_centered: 'true', cl_radar_rotate: 'true', cl_radar_icon_scale_min: '0.6' },
      binds: [],
    },
  };
}
