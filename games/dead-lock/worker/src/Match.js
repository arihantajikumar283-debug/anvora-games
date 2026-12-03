// DEAD LOCK - Match Durable Object.
//
// One Match object = one 1v1 match between exactly two players (best of 3, rules in engine.js).
//
// RELIABILITY DESIGN (Cloudflare Durable Object lifecycle)
//   A Durable Object can be removed from memory at any time: when it is idle ("hibernation"), when Cloudflare moves it, when a
//   new version of the code is rolled out, or after a crash. Everything stored in normal JavaScript variables is lost then, and
//   so is every setTimeout. So this object follows four rules:
//     1. WebSockets are accepted with ctx.acceptWebSocket() (the Hibernation API). Players stay connected while the object is
//        asleep, and each socket carries a tiny attachment { slot } plus a tag "s0"/"s1" to find it again.
//     2. All match state lives in Durable Object storage: "init" (players + secret tokens), "eng" (the full engine snapshot:
//        phase, round, scores, health, ammo, weapons, deadlines) and "meta" (deadlines, absent players, finished flag).
//        The constructor loads it back before any event is handled.
//     3. No setTimeout. Every deadline (join timeout, weapon/countdown/fight/round timers, reconnect grace, maximum lifetime)
//        is stored, and ONE Durable Object alarm is always set to the earliest of them. alarm() does whatever is due.
//     4. Cleanup is repeatable: the "finished" flag is saved first, so a crash half way through cleanup is finished by the alarm.
//   What cannot survive: a hard restart (crash, forced code update) closes every WebSocket. The match itself is kept, and each
//   player can reconnect with the same token within RECONNECT_GRACE_MS (they get "ready" and then "resume").
//   RECONNECT GRACE: when a player's connection drops (not an intentional "leave") the engine is PAUSED (clocks stop, nobody can be
//   hurt) and the other player gets {t:'peer', state:'away', ms}. The same player may come back with the same secret token within
//   RECONNECT_GRACE_MS: the match continues exactly where it stopped. Nobody else can take the seat (the token is the key). If the
//   time runs out, the player who stayed wins. A second connection with the same token replaces the first (the old one is closed).
//   REMATCH: when a match ends normally both players stay connected for REMATCH_MS. If both send {t:'rematch', accept:true} a
//   completely fresh best-of-3 starts; a decline, a timeout or a player leaving closes the match.

import { DurableObject } from 'cloudflare:workers';
import { MatchEngine } from './engine.js';
import { CLOSE, readConfig, isObj, replyClose, randomHex, TokenBucket } from '../../shared/gamedata.js';

const MAX_MESSAGE_BYTES = 2048;

export class Match extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.cfg = readConfig(env);
    this.boot = randomHex(4);        // changes every time the object is rebuilt in memory (shown by the debug endpoint only)
    this.init = null;                // { matchId, map, room, players: [{ profile, token }] }   (from storage)
    this.engine = null;              // MatchEngine                                               (from storage)
    this.meta = null;                // { joinDeadline, maxDeadline, absent: [ts|null, ts|null], fin, finTries }  (from storage)
    this.finished = false;
    this.alarmAt = null;
    this.buckets = [null, null];     // message rate limits: cheap to lose, they start full again after a wake-up
    this.strikes = [0, 0];           // same: a restart gives a player a clean slate
    this.cache = [null, null];       // socket lookup cache (always re-checked against readyState)
    // Runs before any request or WebSocket event is delivered, so no handler ever sees half-loaded state.
    ctx.blockConcurrencyWhile(() => this.load());
  }

  // ---- loading and saving --------------------------------------------------------------------------------------------------
  async load() {
    const got = await this.ctx.storage.get(['init', 'eng', 'meta']);
    this.init = got.get('init') || null;
    if (!this.init) return;
    this.meta = got.get('meta') || { joinDeadline: Date.now() + this.cfg.joinTimeoutMs, maxDeadline: Date.now() + this.cfg.matchMaxMs, absent: [null, null], fin: false, finTries: 0, rematch: null };
    this.alarmAt = await this.ctx.storage.getAlarm();
    this.finished = !!this.meta.fin;
    const eng = got.get('eng');
    if (eng) {
      try { this.engine = MatchEngine.restore(eng, this.cfg); }
      catch { this.engine = null; this.meta.fin = true; this.finished = true; }   // unreadable snapshot: end the match safely
    }
    if (this.engine && !this.finished && this.engine.phase === 'match_over') {
      // Restarted while the rematch window was open: a vote cannot be carried over reliably, so the match is simply closed.
      if (!(this.live(0) && this.live(1)) || !this.meta.rematch) {
        this.meta.fin = true; this.finished = true;
        await this.ctx.storage.put('meta', this.meta);
        await this.ctx.storage.setAlarm(Date.now() + 1); this.alarmAt = Date.now() + 1;
      }
    } else if (this.engine && !this.finished) {
      // Which players are connected right now? After a hibernation both sockets are still there; after a hard restart they are not.
      const now = Date.now();
      let changed = false;
      for (const slot of [0, 1]) {
        const here = !!this.live(slot);
        if (!here && !this.meta.absent[slot]) { this.meta.absent[slot] = now; changed = true; }
        if (here && this.meta.absent[slot]) { this.meta.absent[slot] = null; changed = true; }
      }
      if (this.meta.absent[0] || this.meta.absent[1]) this.engine.pause(now);
      if (changed) { await this.save(); await this.syncAlarm(); }   // re-arm the alarm for the reconnect grace period
    }
  }

  async save() {
    if (!this.engine) return;
    await this.ctx.storage.put({ eng: this.engine.serialize(), meta: this.meta });
  }

  live(slot) {
    const c = this.cache[slot];
    if (c && c.readyState === 1) return c;
    this.cache[slot] = null;
    for (const ws of this.ctx.getWebSockets('s' + slot)) if (ws.readyState === 1) { this.cache[slot] = ws; return ws; }
    return null;
  }

  // ---- alarm: the single timer ----------------------------------------------------------------------------------------------
  desiredAlarm(now) {
    const m = this.meta;
    if (m.fin) return this.alarmAt && this.alarmAt > now ? this.alarmAt : now + 5000;   // retry cleanup
    let t = m.maxDeadline;
    if (!this.engine) t = Math.min(t, m.joinDeadline);
    else {
      const d = this.engine.nextDeadline();
      if (d) t = Math.min(t, d);
      for (const slot of [0, 1]) if (m.absent[slot]) t = Math.min(t, m.absent[slot] + this.cfg.reconnectGraceMs);
      if (m.rematch) t = Math.min(t, m.rematch.deadline);
    }
    return t + 1;
  }

  async syncAlarm() {
    if (!this.init) return;
    const t = this.desiredAlarm(Date.now());
    if (this.alarmAt !== t) { await this.ctx.storage.setAlarm(t); this.alarmAt = t; }
  }

  async alarm() {
    this.alarmAt = null;
    if (!this.init) return;
    const now = Date.now();
    if (this.meta.fin) { await this.cleanup(); return; }
    if (now >= this.meta.maxDeadline) {                       // absolute lifetime reached
      if (this.engine) this.dispatch(this.engine.expire());
      await this.finish('expired');
      return;
    }
    if (!this.engine) {                                       // match never started
      if (now >= this.meta.joinDeadline) await this.finish('nobody_joined', true); else await this.syncAlarm();
      return;
    }
    if (this.meta.rematch && now >= this.meta.rematch.deadline) { this.send('all', { t: 'rematch_end', reason: 'timeout' }); await this.finish('rematch_timeout'); return; }
    if (this.engine.phase === 'match_over') { await this.syncAlarm(); return; }
    const grace = this.cfg.reconnectGraceMs;
    const gone = [0, 1].filter((i) => this.meta.absent[i] && now >= this.meta.absent[i] + grace);
    if (gone.length === 2) { this.dispatch(this.engine.expire()); await this.finish('abandoned'); return; }
    if (gone.length === 1) { this.dispatch(this.engine.forfeit(gone[0])); await this.settle(true); return; }
    this.dispatch(this.engine.tick(now));                     // phase timers: weapon select, countdown, round time, round pause
    await this.settle(true);
  }

  // ---- requests ------------------------------------------------------------------------------------------------------------
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') return this.handleInit(request);
    if (url.pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') return this.handleSocket(url);
    if (url.pathname === '/stats' && this.cfg.debugStats) {      // numbers only; local testing
      const e = this.engine;
      return Response.json({ boot: this.boot, exists: !!this.init, started: !!e, finished: this.finished, phase: e ? e.phase : null, round: e ? e.roundNo : 0,
        scores: e ? e.scores : null, health: e ? e.s.map((p) => p.health) : null, live: [!!this.live(0), !!this.live(1)], absent: this.meta ? this.meta.absent : null });
    }
    return new Response('Not found', { status: 404 });
  }

  async handleInit(request) {
    if (this.init) return new Response('already initialised', { status: 409 });
    let body;
    try { body = await request.json(); } catch { return new Response('bad json', { status: 400 }); }
    if (!body || typeof body.matchId !== 'string' || !Array.isArray(body.players) || body.players.length !== 2) return new Response('bad init', { status: 400 });
    const now = Date.now();
    this.init = body;
    this.meta = { joinDeadline: now + this.cfg.joinTimeoutMs, maxDeadline: now + this.cfg.matchMaxMs, absent: [null, null], fin: false, finTries: 0, rematch: null };
    await this.ctx.storage.put({ init: this.init, meta: this.meta });     // both keys are written together
    await this.syncAlarm();                                                // join timeout + maximum lifetime
    return new Response('ok');
  }

  async handleSocket(url) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const reject = (code, text, err) => {                    // short-lived socket that only delivers the refusal
      server.accept();
      try { server.send(JSON.stringify({ t: 'error', code: err })); } catch { /* ignore */ }
      try { server.close(code, text); } catch { /* ignore */ }
      return new Response(null, { status: 101, webSocket: client });
    };
    if (!this.init || this.finished) return reject(CLOSE.NOT_FOUND, 'match not found', 'nomatch');
    const token = url.searchParams.get('token') || '';
    const slot = this.init.players.findIndex((p) => constantTimeEqual(p.token, token));
    if (slot < 0) return reject(CLOSE.BAD_TOKEN, 'bad token', 'badtoken');
    const old = this.live(slot);
    if (old) {                                               // same player, second connection: the newest one wins, the old one is closed
      try { old.serializeAttachment({ slot, x: 1 }); old.close(CLOSE.REPLACED, 'replaced by a new connection'); } catch { /* ignore */ }
      this.cache[slot] = null;
    }

    this.ctx.acceptWebSocket(server, ['s' + slot]);          // hibernation-capable
    server.serializeAttachment({ slot });
    this.cache[slot] = null;
    this.buckets[slot] = new TokenBucket(60, 100);

    this.send(slot, { t: 'ready', slot, map: this.init.map, opponent: this.init.players[1 - slot].profile, room: this.init.room || null });
    if (!this.engine) {
      if (this.live(0) && this.live(1)) await this.startMatch();
    } else {
      // The match was already running: this is a reconnect (dropped connection, restart, or a replaced duplicate connection).
      this.meta.absent[slot] = null;
      if (this.engine.phase === 'match_over') {
        if (this.meta.rematch) this.send(slot, { t: 'rematch_open', ms: Math.max(0, this.meta.rematch.deadline - Date.now()), mine: this.meta.rematch.votes[slot], theirs: this.meta.rematch.votes[1 - slot] });
      } else {
        this.engine.markResync(slot);
        if (!this.meta.absent[0] && !this.meta.absent[1]) this.engine.resume(Date.now());
        this.send(slot, this.resumeMessage(slot));
        this.send(1 - slot, { t: 'peer', state: 'back' });
      }
      await this.save();
      await this.syncAlarm();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async startMatch() {
    this.engine = new MatchEngine(this.init.players.map((p) => p.profile), this.init.map, this.cfg, Date.now());
    this.meta.absent = [null, null];
    this.send('all', { t: 'phase', phase: 'weapon', round: 1, ms: this.cfg.weaponSelectMs, scores: [0, 0] });
    await this.save();
    await this.syncAlarm();
  }

  resumeMessage(slot) {
    const e = this.engine, sn = e.snapshot();
    return { t: 'resume', slot, phase: sn.phase, round: sn.round, scores: sn.scores, health: sn.health, weapons: sn.weapons, mag: e.s.map((p) => p.mag), pos: e.s.map((p) => ({ x: p.x, y: p.y, a: p.a })), paused: e.paused, ms: e.deadline ? Math.max(0, e.deadline - Date.now()) : 0 };
  }

  // ---- WebSocket events (Hibernation API handlers) --------------------------------------------------------------------------
  async webSocketMessage(ws, message) {
    if (this.finished || !this.init) return;
    const att = ws.deserializeAttachment();
    const slot = att ? att.slot : -1;
    if (slot !== 0 && slot !== 1) { try { ws.close(CLOSE.POLICY, 'unknown session'); } catch { /* ignore */ } return; }
    const now = Date.now();
    if (typeof message !== 'string' || message.length > MAX_MESSAGE_BYTES) { await this.strike(slot, 'bad_message'); return; }
    if (!this.buckets[slot]) this.buckets[slot] = new TokenBucket(60, 100, now);
    if (!this.buckets[slot].take(now)) {
      await this.strike(slot, 'rate');
      if (this.strikes[slot] >= 10) await this.kick(slot, CLOSE.POLICY, 'too many messages');
      return;
    }
    let m;
    try { m = JSON.parse(message); } catch { await this.strike(slot, 'bad_json'); return; }
    if (!isObj(m) || typeof m.t !== 'string') { await this.strike(slot, 'bad_message'); return; }
    if (m.t === 'ping') { this.send(slot, { t: 'pong' }); return; }
    if (!this.engine) { await this.strike(slot, 'not_ready'); return; }
    if (m.t === 'rematch') { await this.onRematch(slot, m, now); return; }

    let r;
    switch (m.t) {
      case 'weapon': r = this.engine.submitWeapon(slot, m.k, m.how, now); break;
      case 'state':  r = this.engine.onState(slot, m, now); break;
      case 'fire':   r = this.engine.onFire(slot, m, now); break;
      case 'reload': r = this.engine.onReload(slot, now); break;
      case 'hit':    r = this.engine.onHit(slot, m, now); break;
      case 'leave':  await this.kick(slot, CLOSE.NORMAL, 'left'); return;
      default:       await this.strike(slot, 'unknown_type'); return;
    }
    this.dispatch(r.ev);
    if (r.err) {
      this.send(slot, { t: 'error', code: r.err });
      if (!r.benign) await this.strike(slot, r.err, true);
    }
    if (m.t === 'state') return;                 // positions are not saved (they change 30 times a second; resync after a restore covers them)
    await this.settle(r.err === null);           // every other accepted change is saved before the reply leaves the server
  }

  async webSocketClose(ws, code) {
    const att = ws.deserializeAttachment();      // read BEFORE replying: a closed socket loses its attachment
    replyClose(ws, { code });
    await this.socketGone(att);
  }

  async webSocketError(ws) {
    await this.socketGone(ws.deserializeAttachment());
  }

  async socketGone(att) {
    if (this.finished || !this.init) return;
    if (!att || att.x) return;                   // closed by us on purpose (kick / finish / replaced): already handled
    if (this.live(att.slot)) return;             // a newer connection of the same player is already there
    await this.afterDrop(att.slot);
  }

  async strike(slot, code, alreadySent = false) {
    this.strikes[slot] += 1;
    if (!alreadySent) this.send(slot, { t: 'error', code });
    if (this.strikes[slot] >= this.cfg.strikeLimit) await this.kick(slot, CLOSE.KICKED, 'too many violations');
  }

  async kick(slot, code, text) {
    for (const ws of this.ctx.getWebSockets('s' + slot)) {
      try { ws.serializeAttachment({ slot, x: 1 }); ws.close(code, text); } catch { /* ignore */ }
    }
    this.cache[slot] = null;
    await this.afterLeave(slot);
  }

  // A connection dropped without a "leave": give the player RECONNECT_GRACE_MS to come back, the match is paused meanwhile.
  async afterDrop(slot) {
    if (this.finished) return;
    if (!this.engine) { await this.finish('player_left_early', true); return; }
    if (this.engine.phase === 'match_over') { await this.afterLeave(slot); return; }
    const now = Date.now();
    if (!this.meta.absent[slot]) this.meta.absent[slot] = now;
    this.engine.pause(now);
    this.send(1 - slot, { t: 'peer', state: 'away', ms: this.cfg.reconnectGraceMs });
    await this.save();
    await this.syncAlarm();
  }

  // ---- rematch --------------------------------------------------------------------------------------------------------------
  async onRematch(slot, m, now) {
    const e = this.engine;
    if (e.phase !== 'match_over' || !this.meta.rematch) { this.send(slot, { t: 'error', code: 'no_rematch' }); return; }
    if (typeof m.accept !== 'boolean') { await this.strike(slot, 'bad_message'); return; }
    const r = this.meta.rematch;
    if (!m.accept) {
      this.send(1 - slot, { t: 'rematch_end', reason: 'declined' });
      this.send(slot, { t: 'rematch_end', reason: 'you_declined' });
      await this.finish('rematch_declined');
      return;
    }
    r.votes[slot] = true;
    this.send(1 - slot, { t: 'rematch_vote', accepted: true });
    if (r.votes[0] && r.votes[1]) {
      this.meta.rematch = null;
      this.strikes = [0, 0];
      this.send('all', { t: 'rematch_go' });
      this.dispatch(e.rematch(now));
      this.meta.maxDeadline = Math.max(this.meta.maxDeadline, now + this.cfg.matchMaxMs);   // a new match gets a new lifetime
    }
    await this.save();
    await this.syncAlarm();
  }

  async openRematch(now) {
    this.meta.rematch = { deadline: now + this.cfg.rematchMs, votes: [null, null] };
    this.send('all', { t: 'rematch_open', ms: this.cfg.rematchMs, mine: null, theirs: null });
    await this.save();
    await this.syncAlarm();
  }

  async afterLeave(slot) {
    if (this.finished) return;
    if (!this.engine) { await this.finish('player_left_early', true); return; }   // left before the match started
    if (this.engine.phase === 'match_over') {                                       // left during the rematch window: no rematch
      this.send(1 - slot, { t: 'rematch_end', reason: 'left' });
      await this.finish('rematch_left');
      return;
    }
    this.dispatch(this.engine.forfeit(slot));                                      // the player who stays wins
    await this.settle(true);
  }

  // ---- sending, saving, finishing ------------------------------------------------------------------------------------------
  dispatch(events) { for (const e of events) this.send(e.to, e.msg); }

  send(to, msg) {
    const data = JSON.stringify(msg);
    for (const i of to === 'all' ? [0, 1] : [to]) { try { const ws = this.live(i); if (ws) ws.send(data); } catch { /* socket already closed */ } }
  }

  // After the engine changed: finish the match if it is over, otherwise save it and move the alarm.
  async settle(save) {
    if (this.engine.phase === 'match_over') {
      const e = this.engine;
      const normal = e.endReason === 'complete' || e.endReason === 'draw';       // forfeits and timeouts end the match for good
      if (normal && !this.meta.rematch && this.live(0) && this.live(1) && !this.meta.absent[0] && !this.meta.absent[1]) { await this.openRematch(Date.now()); return; }
      if (this.meta.rematch) { await this.save(); await this.syncAlarm(); return; }
      await this.finish('match_over');
      return;
    }
    if (save) await this.save();
    await this.syncAlarm();
  }

  async finish(reason, notifyPlayers = false) {
    if (this.finished) return;
    this.finished = true;
    this.meta.fin = true;
    // The "finished" flag is written first (a crash from here on is finished by the alarm). The write is started, then the sockets
    // are closed right away without waiting for it, so players are released immediately.
    const saved = this.ctx.storage.put('meta', this.meta).catch(() => { /* cleanup below still runs */ });
    if (notifyPlayers) this.send('all', { t: 'left' });
    for (const slot of [0, 1]) {
      for (const ws of this.ctx.getWebSockets('s' + slot)) {
        if (ws.readyState !== 1) continue;           // already closing: closing it twice is not allowed
        try { ws.serializeAttachment({ slot, x: 1 }); ws.close(CLOSE.NORMAL, reason); } catch { /* ignore */ }
      }
      this.cache[slot] = null;
    }
    await saved;
    await this.cleanup();
  }

  // Tells the Lobby this match is over, then erases everything. If the Lobby cannot be reached the alarm retries a few times.
  async cleanup() {
    let told = true;
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
      const res = await lobby.fetch('https://lobby/match-ended', { method: 'POST', body: JSON.stringify({ matchId: this.init.matchId, room: this.init.room || null }) });
      await res.text();                                      // always read the reply: an unread body keeps the other object awake
      told = res.ok;
    } catch { told = false; }
    if (!told && this.meta.finTries < 5) {
      this.meta.finTries += 1;
      await this.ctx.storage.put('meta', this.meta);
      await this.syncAlarm();
      return;
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.alarmAt = null; this.init = null; this.engine = null;
  }
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
