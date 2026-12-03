// DEAD LOCK - Lobby Durable Object (matchmaking).
//
// There is ONE Lobby object (the Worker always asks for the one named "global"). It handles:
//   - Quick Match: players wait in a queue; two waiting players are paired.
//   - Private rooms: the host asks for a room, gets a unique 4-digit code, a friend joins with that code.
//   - Room expiry: a room nobody joins is removed after ROOM_TTL_MS.
//   - Rate limits: sockets per IP, connection attempts per IP, wrong room-code guesses per IP, messages per socket.
//
// The Lobby does NOT play the game. When two players are paired it creates a Match object, gives each player a one-time
// token, tells them where to connect (/match/<id>?token=...), and closes the lobby socket. The Match object does the rest.
//
// RELIABILITY DESIGN (Cloudflare Durable Object lifecycle)
//   The Lobby can be removed from memory at any time (hibernation, code update, crash). So:
//     1. Sockets use ctx.acceptWebSocket() (Hibernation API). Each socket carries an attachment with everything the Lobby needs
//        to know about it: { id, ip, state, profile, room code, deadline, queued-at }. After a wake-up the constructor rebuilds
//        the Quick Match queue, the open rooms and the per-IP socket counts from the sockets that are still connected, so
//        waiting players and hosts keep their place.
//     2. Records that no socket carries are kept in storage: "match:<id>" (a running match) and "full:<code>" (a private-room
//        code that already became a match, so a third player gets "full"). They have an expiry time and are loaded on wake-up.
//     3. No setTimeout. Every deadline (first message, Quick Match wait, room expiry, record expiry) is stored with its owner and
//        one Durable Object alarm is kept at the earliest one. alarm() sweeps everything that is due.
//   What cannot survive: a hard restart closes all sockets, so queued players and waiting hosts see a disconnect and must search
//   or create a room again (there is nothing left to restore a room for). Running matches are not affected (see Match.js).
//   Rate-limit counters (per-IP connection and wrong-code counts) are memory only and start from zero after a wake-up.
//
// Messages the client sends (JSON text), all within the first HELLO_TIMEOUT_MS:
//   { t: 'find',   name, gender, skin, look }               Quick Match
//   { t: 'create', name, gender, skin, look }               new private room
//   { t: 'join',   name, gender, skin, look, code: '1234' } join a private room
//   { t: 'leave' }                                          cancel
// Messages the Lobby sends:
//   { t: 'room', code, ttlMs }                              private room created (waiting for a guest)
//   { t: 'match', map, host, room, opponent, matchId, token, slot, path, protocol }   paired: connect to `path`
//   { t: 'error', code, field? }                            invalid | noroom | full | rate | expired | busy | timeout | bad_profile | ...

import { DurableObject } from 'cloudflare:workers';
import {
  PROTOCOL_VERSION, MAP_IDS, ROOM_CODE_RE, CLOSE, readConfig, validateProfile, isObj, randomHex, randomInt, replyClose, TokenBucket
} from '../../shared/gamedata.js';

const MAX_MESSAGE_BYTES = 1024;
const TOMBSTONE_EXTRA_MS = 60000;      // records for a running match outlive the match's maximum lifetime by this much

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.cfg = readConfig(env);
    this.boot = randomHex(4);           // changes every time the object is rebuilt in memory (shown by the debug endpoint only)
    this.conn = new Map();              // socket id -> connection record (rebuilt from socket attachments)
    this.queue = [];                    // connection records waiting for Quick Match, oldest first (rebuilt)
    this.rooms = new Map();             // code -> host connection record (rebuilt)
    this.full = new Map();              // code -> { id, until }   room code that already became a match   (from storage)
    this.matches = new Map();           // matchId -> until                                               (from storage)
    this.ipSockets = new Map();         // ip -> number of open lobby sockets (rebuilt)
    this.ipConnects = new Map();        // ip -> { count, resetAt }   memory only
    this.ipWrong = new Map();           // ip -> { count, resetAt }   memory only: failed room-code guesses
    this.lastSweep = Date.now();
    this.alarmAt = null;
    // Runs before any request or WebSocket event is delivered.
    ctx.blockConcurrencyWhile(() => this.load());
  }

  async load() {
    const now = Date.now();
    const [recs, alarm] = await Promise.all([this.ctx.storage.list(), this.ctx.storage.getAlarm()]);
    this.alarmAt = alarm;
    const stale = [];
    for (const [key, v] of recs) {
      if (key.startsWith('match:')) { if (v > now) this.matches.set(key.slice(6), v); else stale.push(key); }
      else if (key.startsWith('full:')) { if (v && v.until > now) this.full.set(key.slice(5), v); else stale.push(key); }
    }
    if (stale.length) await this.ctx.storage.delete(stale);
    // Rebuild what the connected sockets say about themselves.
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      const a = ws.deserializeAttachment();
      if (!a || typeof a.id !== 'string') continue;
      const c = { id: a.id, ws, ip: a.ip, state: a.s, profile: a.p, code: a.code || null, dl: a.dl || 0, at: a.at || 0, closed: false, bucket: new TokenBucket(5, 8), strikes: 0 };
      this.conn.set(c.id, c);
      this.ipSockets.set(c.ip, (this.ipSockets.get(c.ip) || 0) + 1);
      if (c.state === 'queued') this.queue.push(c);
      if (c.state === 'hosting' && c.code) this.rooms.set(c.code, c);
    }
    this.queue.sort((x, y) => x.at - y.at);
  }

  // ---- storage records, alarm -----------------------------------------------------------------------------------------------
  persist(c) {      // the attachment is the socket's own copy of its state (kept small: well under 2 KB)
    try { c.ws.serializeAttachment({ id: c.id, ip: c.ip, s: c.state, p: c.profile, code: c.code, dl: c.dl, at: c.at }); } catch { /* socket gone */ }
  }

  // Make sure the alarm fires no later than `at`.
  wake(at) {
    if (this.alarmAt && this.alarmAt > Date.now() && this.alarmAt <= at) return;
    this.alarmAt = at;
    this.ctx.storage.setAlarm(at).catch(() => { this.alarmAt = null; });
  }

  async alarm() {
    this.alarmAt = null;
    const now = Date.now();
    for (const c of [...this.conn.values()]) {
      if (c.closed || !c.dl || c.dl > now) continue;
      if (c.state === 'hosting') { this.dropRoom(c.code); this.fail(c, 'expired', CLOSE.TIMEOUT, 'room expired'); }
      else this.fail(c, 'timeout', CLOSE.TIMEOUT, c.state === 'queued' ? 'nobody found' : 'no request received');
    }
    const stale = [];
    for (const [id, until] of this.matches) if (until <= now) { this.matches.delete(id); stale.push('match:' + id); }
    for (const [code, v] of this.full) if (v.until <= now) { this.full.delete(code); stale.push('full:' + code); }
    if (stale.length) await this.ctx.storage.delete(stale);
    this.scheduleNext();
  }

  scheduleNext() {
    let next = Infinity;
    for (const c of this.conn.values()) if (!c.closed && c.dl && c.dl < next) next = c.dl;
    for (const u of this.matches.values()) if (u < next) next = u;
    for (const v of this.full.values()) if (v.until < next) next = v.until;
    if (next !== Infinity) this.wake(next + 1);
  }

  // ---- requests -------------------------------------------------------------------------------------------------------------
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/match-ended' && request.method === 'POST') {          // called by Match objects only (never routed from the internet)
      try {
        const b = await request.json();
        const del = [];
        if (b && typeof b.matchId === 'string') { this.matches.delete(b.matchId); del.push('match:' + b.matchId); }
        if (b && typeof b.room === 'string') { this.full.delete(b.room); del.push('full:' + b.room); }
        if (del.length) await this.ctx.storage.delete(del);
      } catch { /* ignore */ }
      return new Response('ok');
    }

    if ((url.pathname === '/stats' || url.pathname === '/boot') && this.cfg.debugStats) {   // numbers only, no codes, no names
      const stats = { queued: this.queue.length, openRooms: this.rooms.size, fullRooms: this.full.size, activeMatches: this.matches.size, ips: this.ipSockets.size };
      return Response.json(url.pathname === '/boot' ? { boot: this.boot, sockets: this.conn.size, ...stats } : stats);
    }

    if (url.pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      const ip = request.headers.get('X-Client-IP') || 'unknown';
      const now = Date.now();
      this.sweep(now);
      if ((this.ipSockets.get(ip) || 0) >= this.cfg.maxSocketsPerIp) return new Response('Too many connections', { status: 429 });
      if (!this.bump(this.ipConnects, ip, this.cfg.connectsPerMinPerIp, now, false)) return new Response('Too many connection attempts', { status: 429 });
      return this.accept(ip, now);
    }
    return new Response('Not found', { status: 404 });
  }

  // ---- connection lifecycle -------------------------------------------------------------------------------------------------
  accept(ip, now) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);                               // Hibernation API: the socket survives the Lobby leaving memory
    this.ipSockets.set(ip, (this.ipSockets.get(ip) || 0) + 1);
    const c = { id: randomHex(8), ws: server, ip, state: 'new', profile: null, code: null, dl: now + this.cfg.helloTimeoutMs, at: now, closed: false, bucket: new TokenBucket(5, 8), strikes: 0 };
    this.conn.set(c.id, c);
    this.persist(c);
    this.wake(c.dl + 1);                                            // must send its first message in time
    return new Response(null, { status: 101, webSocket: client });
  }

  lookup(ws) {
    const a = ws.deserializeAttachment();
    return a && typeof a.id === 'string' ? this.conn.get(a.id) || null : null;
  }

  async webSocketMessage(ws, message) {
    const c = this.lookup(ws);
    if (!c) { try { ws.close(CLOSE.NORMAL, 'unknown session'); } catch { /* ignore */ } return; }
    this.onMessage(c, message);
  }

  async webSocketClose(ws, code) {
    const c = this.lookup(ws);                    // read the attachment BEFORE replying: a closed socket loses it
    replyClose(ws, { code });
    if (c) this.onClose(c);
  }

  async webSocketError(ws) {
    const c = this.lookup(ws);
    if (c) this.onClose(c);
  }

  onClose(c) {
    if (c.closed) return;
    c.closed = true;
    this.conn.delete(c.id);
    const n = (this.ipSockets.get(c.ip) || 1) - 1;
    if (n <= 0) this.ipSockets.delete(c.ip); else this.ipSockets.set(c.ip, n);
    this.queue = this.queue.filter((q) => q !== c);                 // leaving cancels a Quick Match search
    if (c.state === 'hosting' && c.code && this.rooms.get(c.code) === c) this.dropRoom(c.code);   // host left: the room is cleaned up at once
  }

  send(c, msg) { try { c.ws.send(JSON.stringify(msg)); } catch { /* already closed */ } }

  fail(c, code, closeCode = CLOSE.NORMAL, text = code, extra = {}) {
    if (c.closed) return;
    this.send(c, { t: 'error', code, ...extra });
    try { c.ws.close(closeCode, String(text).slice(0, 100)); } catch { /* ignore */ }
    this.onClose(c);
  }

  // ---- messages -------------------------------------------------------------------------------------------------------------
  onMessage(c, data) {
    if (c.closed) return;
    if (typeof data !== 'string' || data.length > MAX_MESSAGE_BYTES) return this.fail(c, 'bad_message', CLOSE.POLICY, 'bad message');
    if (!c.bucket.take()) {
      c.strikes += 1;
      if (c.strikes >= 5) this.fail(c, 'rate', CLOSE.POLICY, 'too many messages');
      return;
    }
    let m;
    try { m = JSON.parse(data); } catch { return this.fail(c, 'bad_message', CLOSE.POLICY, 'bad json'); }
    if (!isObj(m) || typeof m.t !== 'string') return this.fail(c, 'bad_message', CLOSE.POLICY, 'bad message');

    if (m.t === 'leave') { this.send(c, { t: 'left' }); try { c.ws.close(CLOSE.NORMAL, 'left'); } catch { /* ignore */ } this.onClose(c); return; }
    if (c.state !== 'new') return;                                  // one request per connection; later messages are ignored
    if (m.t !== 'find' && m.t !== 'create' && m.t !== 'join') return this.fail(c, 'unknown_type', CLOSE.POLICY, 'unknown type');

    // A wrong room-code format is reported before anything else (the client shows "enter a 4-digit code").
    if (m.t === 'join' && !(typeof m.code === 'string' && ROOM_CODE_RE.test(m.code))) return this.fail(c, 'invalid');

    const v = validateProfile(m);
    if (!v.ok) return this.fail(c, 'bad_profile', CLOSE.NORMAL, 'bad profile', { field: v.field });
    c.profile = v.profile;
    c.dl = 0;                                                       // the first-message deadline is met

    if (m.t === 'find') return this.quick(c);
    if (m.t === 'create') return this.createRoom(c);
    return this.joinRoom(c, m.code);
  }

  // ---- Quick Match ----------------------------------------------------------------------------------------------------------
  quick(c) {
    this.queue = this.queue.filter((q) => !q.closed && q.ws.readyState === 1);   // drop dead sockets
    const other = this.queue.shift();
    if (other) { this.pair(other, c, null); return; }
    if (this.queue.length >= this.cfg.maxQueue) return this.fail(c, 'busy');
    c.state = 'queued'; c.at = Date.now(); c.dl = c.at + this.cfg.quickWaitMs;
    this.persist(c);
    this.queue.push(c);
    this.wake(c.dl + 1);
  }

  // ---- Private rooms --------------------------------------------------------------------------------------------------------
  createRoom(c) {
    if (this.rooms.size + this.full.size >= this.cfg.maxRooms) return this.fail(c, 'busy');
    let code = null;
    for (let i = 0; i < 60 && !code; i++) {
      const cand = String(randomInt(10000)).padStart(4, '0');
      if (!this.rooms.has(cand) && !this.full.has(cand)) code = cand;
    }
    if (!code) return this.fail(c, 'busy');
    c.state = 'hosting'; c.code = code; c.at = Date.now(); c.dl = c.at + this.cfg.roomTtlMs;   // room expiry: nobody joined in time
    this.persist(c);
    this.rooms.set(code, c);
    this.wake(c.dl + 1);
    this.send(c, { t: 'room', code, ttlMs: this.cfg.roomTtlMs });
  }

  dropRoom(code) { if (code) this.rooms.delete(code); }

  joinRoom(c, code) {
    const now = Date.now();
    if (!this.bump(this.ipWrong, c.ip, this.cfg.wrongCodesPerMin, now, true)) return this.fail(c, 'rate');   // already locked out
    const room = this.rooms.get(code);
    if (!room || room.dl <= now || room.closed || room.ws.readyState !== 1) {
      if (this.full.has(code)) return this.guess(c, 'full', now);
      if (room) this.dropRoom(code);
      return this.guess(c, 'noroom', now);
    }
    this.dropRoom(code);
    this.pair(room, c, code);
  }

  guess(c, code, now) {            // a failed guess counts against the caller's IP
    this.bump(this.ipWrong, c.ip, this.cfg.wrongCodesPerMin, now, false);
    this.fail(c, code);
  }

  // ---- pairing --------------------------------------------------------------------------------------------------------------
  async pair(first, second, room) {
    first.state = 'paired'; second.state = 'paired'; first.dl = 0; second.dl = 0;
    const matchId = randomHex(16);
    const map = MAP_IDS[randomInt(MAP_IDS.length)];                 // one random map, chosen once by the server
    const players = [first, second].map((p) => ({ profile: p.profile, token: randomHex(16) }));
    const until = Date.now() + this.cfg.matchMaxMs + TOMBSTONE_EXTRA_MS;
    // Record the match (and the room code, so a third player gets "full") BEFORE telling anybody: after a restart the records still exist.
    this.matches.set(matchId, until);
    const rec = { ['match:' + matchId]: until };
    if (room) { this.full.set(room, { id: matchId, until }); rec['full:' + room] = { id: matchId, until }; }
    try {
      await this.ctx.storage.put(rec);
      const stub = this.env.MATCH.get(this.env.MATCH.idFromName(matchId));
      const res = await stub.fetch('https://match/init', { method: 'POST', body: JSON.stringify({ matchId, map, room, players }) });
      await res.text();                                          // always read the reply: an unread body keeps the other object awake
      if (!res.ok) throw new Error('init failed');
    } catch {
      this.matches.delete(matchId); if (room) this.full.delete(room);
      try { await this.ctx.storage.delete(Object.keys(rec)); } catch { /* the alarm removes expired records anyway */ }
      this.fail(first, 'busy'); this.fail(second, 'busy');
      return;
    }
    this.wake(until + 1);
    [first, second].forEach((p, slot) => {
      this.send(p, {
        t: 'match', protocol: PROTOCOL_VERSION, map, host: slot === 0, room: room || undefined,
        opponent: players[1 - slot].profile, matchId, token: players[slot].token, slot, path: `/match/${matchId}`
      });
      try { p.ws.close(CLOSE.NORMAL, 'handoff'); } catch { /* ignore */ }
      this.onClose(p);
    });
  }

  // ---- rate-limit bookkeeping (memory only) ---------------------------------------------------------------------------------
  // Counts events per IP in a 60 second window. With peek = true it only checks; otherwise it counts one event.
  // Returns false when the limit is already reached.
  bump(map, ip, limit, now, peek) {
    let e = map.get(ip);
    if (!e || e.resetAt <= now) { e = { count: 0, resetAt: now + 60000 }; if (!peek) map.set(ip, e); }
    if (e.count >= limit) return false;
    if (!peek) e.count += 1;
    return true;
  }

  sweep(now) {                       // forget old IP records so memory does not grow forever
    if (now - this.lastSweep < 30000) return;
    this.lastSweep = now;
    for (const m of [this.ipConnects, this.ipWrong]) for (const [k, e] of m) if (e.resetAt <= now) m.delete(k);
  }
}
