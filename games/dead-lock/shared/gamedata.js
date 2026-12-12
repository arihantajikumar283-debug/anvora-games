// DEAD LOCK - shared game data and validation helpers (used by the Cloudflare backend and by the local tests).
//
// IMPORTANT: this file is a COPY of the numbers that live in js/main.js (weapon table, skins, outfit ids, maps, player health).
// main.js has not been touched in Phase 2. If you ever rebalance a weapon in main.js, change the same number here, otherwise the
// server will judge hits with the old value. The server never trusts a damage number sent by a client: it always uses this table.
//
// This file has no Cloudflare-specific imports, so Node can import it too (the tests do).

export const PROTOCOL_VERSION = 1;

// ---------------------------------------------------------------------------------------------------------------------------
// Weapons (same numbers as WEAPONS in js/main.js). interval / reload are in milliseconds, speed / range in pixels (per second / total).
// ---------------------------------------------------------------------------------------------------------------------------
export const WEAPONS = {
  pistol:  { dmg: 12, interval: 260,  speed: 900,  range: 700,  spread: 0.02, pellets: 1, mag: 12, reload: 1000 },
  rifle:   { dmg: 7,  interval: 110,  speed: 850,  range: 650,  spread: 0.07, pellets: 1, mag: 30, reload: 1500 },
  shotgun: { dmg: 7,  interval: 850,  speed: 800,  range: 340,  spread: 0.2,  pellets: 6, mag: 6,  reload: 1800 },
  sniper:  { dmg: 45, interval: 1150, speed: 1100, range: 1400, spread: 0,    pellets: 1, mag: 4,  reload: 2000 },
  // Newer weapons (same numbers as js/main.js, except laser.interval). The Laser Gun is a beam: every accepted "shot" is one 100 ms damage tick
  // (30 ticks = the 3 s battery, 4 s recharge). The client ticks every 100 ms; the server allows 80 so ticks that arrive a little early are not rejected.
  laser:   { dmg: 4,  interval: 80,   speed: 1500, range: 900,  spread: 0,    pellets: 1, mag: 30, reload: 4000 },
  flame:   { dmg: 3,  interval: 60,   speed: 480,  range: 170,  spread: 0.14, pellets: 1, mag: 80, reload: 2400 },
  viper:   { dmg: 4,  interval: 65,   speed: 800,  range: 420,  spread: 0.1,  pellets: 1, mag: 40, reload: 1700 }
  // The rocket launcher exists in main.js, but it is unlocked by progress that is only stored inside the player's browser.
  // The server cannot verify that unlock, so online matches only allow the four weapons below.
};
export const SELECTABLE_WEAPONS = ['pistol', 'rifle', 'shotgun', 'sniper', 'laser', 'flame', 'viper'];
export const DEFAULT_WEAPON = 'pistol';

// ---------------------------------------------------------------------------------------------------------------------------
// Cosmetics (ids only; the server just checks that an id exists, it never draws anything).
// ---------------------------------------------------------------------------------------------------------------------------
export const GENDERS = ['male', 'female'];
export const SKIN_IDS = ['default', 'inferno', 'toxic'];
export const OUTFIT = {
  helm:  ['default', 'rift', 'cap', 'hard', 'beanie', 'visor', 'band', 'none'],
  upper: ['default', 'jacket', 'hoodie', 'tee', 'racer', 'ember'],
  pants: ['default', 'cargo', 'denim', 'black', 'camo', 'crimson'],
  boots: ['default', 'sneaker', 'combat', 'hitop', 'rain', 'steel'],
  acc:   ['none', 'shades', 'eyepatch', 'headset', 'scarf', 'mask']
};
export const DEFAULT_LOOK = { helm: 'default', upper: 'default', pants: 'default', boots: 'default', acc: 'none' };

// ---------------------------------------------------------------------------------------------------------------------------
// Maps and arena. The game world is 960 x 540. Players start at x = 80 and x = 880 (main.js spawns the local player at x = 80).
// The server does not know the platform layout, only the arena size and the spawn height of each map.
// ---------------------------------------------------------------------------------------------------------------------------
export const ARENA = { width: 960, height: 540 };
export const MAPS = {
  neon:   { spawnY: 440 },
  nature: { spawnY: 392 },
  desert: { spawnY: 440 },
  bunker: { spawnY: 400 }
};
export const MAP_IDS = Object.keys(MAPS);
export const SPAWN_X = [80, 880];

// Player physics from main.js (P = { health: 100, maxSpeed: 260, jump: 620, gravity: 1300 }).
export const PLAYER = { health: 100, maxSpeed: 260, jump: 620, gravity: 1300 };

// ---------------------------------------------------------------------------------------------------------------------------
// Anti-cheat tolerances. They are deliberately generous so that normal lag never gets an honest player punished.
// ---------------------------------------------------------------------------------------------------------------------------
export const CHEAT = {
  speedFactor: 1.6,         // horizontal speed may reach maxSpeed * this (dashes, knock-back, timer jitter)
  maxVerticalSpeed: 1600,   // px per second, both directions (free fall from the top of the arena is about 1200)
  positionSlack: 30,        // extra pixels allowed on top of speed * time
  worldMargin: 120,         // how far outside the 960 x 540 arena a position may be before it is rejected
  firePositionSlack: 90,    // a shot may be reported this far from the last accepted position
  fireIntervalFactor: 0.7,  // a shot may arrive at 70% of the weapon interval (network jitter makes packets bunch up)
  hitRadius: 40,            // generous body radius used to check that the aim really pointed at the target
  rangeSlack: 120,          // extra range for stale positions
  hitWindowExtraMs: 700,    // flight time + this = how long after a shot a hit claim is still accepted
  maxPelletsPerShot: 6
};

// ---------------------------------------------------------------------------------------------------------------------------
// Close codes (WebSocket application codes 4000-4999) and error codes (strings sent in { t: 'error', code }).
// ---------------------------------------------------------------------------------------------------------------------------
export const CLOSE = {
  NORMAL: 1000,
  POLICY: 1008,        // too many messages / kicked for flooding
  BAD_TOKEN: 4001,
  NOT_FOUND: 4002,     // match does not exist (or already finished)
  KICKED: 4003,        // too many protocol or anti-cheat violations
  REPLACED: 4005,      // the same player opened a newer connection; this older one is closed
  FULL: 4009,          // that seat in the match is already taken
  TIMEOUT: 4010
};

export const MATCH_RULES = { roundsToWin: 2, maxRounds: 5 };

// ---------------------------------------------------------------------------------------------------------------------------
// Tunable settings. Everything can be overridden with [vars] in wrangler.toml (or --var on the command line). Values are clamped.
// ---------------------------------------------------------------------------------------------------------------------------
export function readConfig(env = {}) {
  const n = (v, d, lo, hi) => {
    if (v === undefined || v === null || v === '') return d;
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.floor(x))) : d;
  };
  return {
    roomTtlMs: n(env.ROOM_TTL_MS, 300000, 500, 3600000),             // a private room waits this long for a guest
    quickWaitMs: n(env.QUICK_MATCH_WAIT_MS, 120000, 500, 3600000),   // longest wait in the Quick Match queue
    helloTimeoutMs: n(env.HELLO_TIMEOUT_MS, 10000, 500, 60000),      // a new connection must send its first message in this time
    joinTimeoutMs: n(env.MATCH_JOIN_TIMEOUT_MS, 20000, 500, 120000), // both players must connect to the match in this time
    reconnectGraceMs: n(env.RECONNECT_GRACE_MS, 10000, 500, 300000), // how long a player whose connection dropped may take to come back (network drop or server restart)
    rematchMs: n(env.REMATCH_MS, 20000, 500, 120000),                // after a finished match both players have this long to agree to a rematch
    matchMaxMs: n(env.MATCH_MAX_MS, 1200000, 5000, 7200000),         // absolute lifetime of one match (cleanup guarantee)
    weaponSelectMs: n(env.WEAPON_SELECT_MS, 15000, 200, 60000),
    weaponGraceMs: n(env.WEAPON_GRACE_MS, 2000, 0, 10000),
    countdownMs: n(env.COUNTDOWN_MS, 3000, 0, 10000),
    roundTimeMs: n(env.ROUND_TIME_MS, 90000, 1000, 600000),
    roundEndPauseMs: n(env.ROUND_END_PAUSE_MS, 3000, 0, 20000),
    maxRooms: n(env.MAX_ROOMS, 2000, 1, 9000),
    maxQueue: n(env.MAX_QUEUE, 500, 1, 5000),
    maxSocketsPerIp: n(env.MAX_SOCKETS_PER_IP, 10, 1, 1000),
    connectsPerMinPerIp: n(env.CONNECTS_PER_MIN_PER_IP, 120, 1, 100000),
    wrongCodesPerMin: n(env.WRONG_CODES_PER_MIN, 8, 1, 1000),        // failed room-code guesses per IP per minute
    strikeLimit: n(env.STRIKE_LIMIT, 25, 3, 1000),                   // violations before a player is removed from a match
    debugStats: String(env.DEBUG_STATS) === 'true',                  // enables GET /debug/stats (numbers only). Keep false in production.
    allowedOrigins: String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------------------------------------
export const NAME_RE = /^[A-Za-z0-9 _-]+$/;   // same characters the game's own profile screen allows
export const ROOM_CODE_RE = /^\d{4}$/;

export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateName(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length < 3 || s.length > 12 || !NAME_RE.test(s)) return null;
  return s;
}

// Returns { ok: true, look } with all five categories filled in, or { ok: false }.
export function validateLook(v) {
  if (v === undefined || v === null) return { ok: true, look: { ...DEFAULT_LOOK } };
  if (!isObj(v)) return { ok: false };
  const look = { ...DEFAULT_LOOK };
  for (const key of Object.keys(v)) {
    if (!Object.prototype.hasOwnProperty.call(OUTFIT, key)) return { ok: false };   // unknown category
  }
  for (const cat of Object.keys(OUTFIT)) {
    if (v[cat] === undefined) continue;
    if (typeof v[cat] !== 'string' || !OUTFIT[cat].includes(v[cat])) return { ok: false };
    look[cat] = v[cat];
  }
  return { ok: true, look };
}

// Checks the player details that come with find / create / join. Returns { ok: true, profile } or { ok: false, field }.
export function validateProfile(m) {
  if (!isObj(m)) return { ok: false, field: 'message' };
  const name = validateName(m.name);
  if (!name) return { ok: false, field: 'name' };
  if (!GENDERS.includes(m.gender)) return { ok: false, field: 'gender' };
  const skin = m.skin === undefined || m.skin === null ? 'default' : m.skin;
  if (typeof skin !== 'string' || !SKIN_IDS.includes(skin)) return { ok: false, field: 'skin' };
  const l = validateLook(m.look);
  if (!l.ok) return { ok: false, field: 'look' };
  return { ok: true, profile: { name, gender: m.gender, skin, look: l.look } };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------------------
export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

export function randomHex(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomInt(max) {   // 0 .. max-1
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % max;
}

// Completes the WebSocket closing handshake. When a client closes its end, the server must answer with its own close, otherwise the
// client keeps waiting (about 30 seconds) for the connection to finish closing. Codes 1005, 1006 and 1015 may not be sent.
export function replyClose(ws, ev) {
  let code = ev && Number.isInteger(ev.code) ? ev.code : 1000;
  if (code === 1005 || code === 1006 || code === 1015 || code < 1000 || code > 4999) code = 1000;
  try { ws.close(code, 'bye'); } catch { /* already closed */ }
}

// Token bucket: allows `rate` actions per second with bursts up to `burst`. take() returns false when the limit is exceeded.
export class TokenBucket {
  constructor(rate, burst, now = Date.now()) { this.rate = rate; this.burst = burst; this.tokens = burst; this.at = now; }
  take(now = Date.now()) {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
