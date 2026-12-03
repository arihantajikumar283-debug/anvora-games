// DEAD LOCK - MatchEngine: the game rules for one best-of-3 match (phases, health, damage, round results, scores, anti-cheat).
//
// No Cloudflare code lives here and the clock is always passed in, so this file runs in plain Node (the unit tests do that) and
// the whole engine can be saved with serialize() and rebuilt with MatchEngine.restore(). The Match Durable Object stores that
// snapshot, so a restart or eviction cannot reset health, scores, round number or the match phase.
//
// What "server-authoritative" means here: health, damage, ammo, fire rate, round results and scores exist ONLY on the server.
// Clients send what they did (position, "I fired", "my shot hit"); the server checks it against the weapon table and the last
// known positions and decides. A client can never send a damage number or a health value. See README-deploy.md for the limits.

import {
  WEAPONS, SELECTABLE_WEAPONS, DEFAULT_WEAPON, MAPS, SPAWN_X, PLAYER, ARENA, CHEAT, MATCH_RULES, isNum, angleDiff
} from '../../shared/gamedata.js';

// Every handler returns { ev: [...events], err: null | 'code', benign?: true }.
// An event is { to: 0 | 1 | 'all', msg: {...} } and is delivered by the caller.
export class MatchEngine {
  constructor(profiles, mapId, cfg, now = 0) {
    this.profiles = profiles;                       // [{ name, gender, skin, look }, ...] (already validated)
    this.mapId = MAPS[mapId] ? mapId : 'neon';
    this.cfg = cfg;
    this.scores = [0, 0];
    this.roundNo = 0;
    this.phase = 'weapon';
    this.deadline = 0;
    this.winner = null;
    this.endReason = null;
    this.history = [];                               // [{ round, winner, reason }]
    this._decided = false;
    this.paused = false; this.pausedAt = 0;          // true while a player's connection is down (clocks stop, nobody can be hurt)
    this.s = [this._fresh(0), this._fresh(1)];
    this.startRound(now);
  }

  // ---- save / restore (used by the Match Durable Object) ------------------------------------------------------------------
  // Everything is plain JSON. Positions are saved too, but after a restore both players are flagged `resync`: the first position
  // or shot they send is accepted as the new truth (their saved position may be seconds old), so honest players are never
  // punished for the restart.
  serialize() {
    return {
      v: 1, profiles: this.profiles, mapId: this.mapId, scores: this.scores, roundNo: this.roundNo, phase: this.phase,
      deadline: this.deadline, winner: this.winner, endReason: this.endReason, history: this.history, decided: this._decided, paused: this.paused, pausedAt: this.pausedAt,
      s: this.s.map((p) => ({ ...p, resync: false, fires: [...p.fires] }))
    };
  }

  static restore(d, cfg) {
    if (!d || d.v !== 1 || !Array.isArray(d.s) || d.s.length !== 2) throw new Error('bad engine snapshot');
    const e = Object.create(MatchEngine.prototype);
    e.profiles = d.profiles; e.mapId = MAPS[d.mapId] ? d.mapId : 'neon'; e.cfg = cfg;
    e.scores = [...d.scores]; e.roundNo = d.roundNo; e.phase = d.phase; e.deadline = d.deadline;
    e.winner = d.winner; e.endReason = d.endReason; e.history = d.history || []; e._decided = !!d.decided; e.paused = !!d.paused; e.pausedAt = d.pausedAt || 0;
    e.s = d.s.map((p) => ({ ...p, fires: new Map(p.fires || []), resync: true }));
    return e;
  }

  _fresh(i) {
    return {
      health: PLAYER.health, alive: true, weapon: null, chosen: false,
      x: SPAWN_X[i], y: MAPS[this.mapId] ? MAPS[this.mapId].spawnY : 440, vx: 0, vy: 0, a: 0, lastStateAt: 0, hasState: false,
      mag: 0, reloadEnd: 0, lastFireAt: -1e12, lastSeq: -1, fires: new Map(), dealt: 0, resync: false
    };
  }

  // ---- phase control -----------------------------------------------------------------------------------------------------
  startRound(now) {
    this.roundNo += 1;
    this.s = [this._fresh(0), this._fresh(1)];
    this.phase = 'weapon';
    this.deadline = now + this.cfg.weaponSelectMs + this.cfg.weaponGraceMs;
    return [{ to: 'all', msg: { t: 'phase', phase: 'weapon', round: this.roundNo, ms: this.cfg.weaponSelectMs, scores: [...this.scores] } }];
  }

  _startCountdown(now) {
    this.phase = 'countdown';
    this.deadline = now + this.cfg.countdownMs;
    return [{ to: 'all', msg: { t: 'phase', phase: 'countdown', round: this.roundNo, ms: this.cfg.countdownMs, weapons: [this.s[0].weapon, this.s[1].weapon] } }];
  }

  _startFight(now) {
    this.phase = 'fight';
    this.deadline = now + this.cfg.roundTimeMs;
    for (let i = 0; i < 2; i++) {
      const w = WEAPONS[this.s[i].weapon];
      this.s[i].mag = w.mag; this.s[i].lastStateAt = now; this.s[i].lastFireAt = -1e12;
    }
    const spawns = [0, 1].map((i) => ({ x: this.s[i].x, y: this.s[i].y }));
    return [{ to: 'all', msg: { t: 'phase', phase: 'fight', round: this.roundNo, ms: this.cfg.roundTimeMs, spawns, health: [this.s[0].health, this.s[1].health], mag: [this.s[0].mag, this.s[1].mag] } }];
  }

  _endRound(winner, reason, now) {
    if (this.phase !== 'fight') return [];
    this.phase = 'round_end';
    if (winner !== null) this.scores[winner] += 1;
    this.history.push({ round: this.roundNo, winner, reason });
    const ev = [{ to: 'all', msg: { t: 'round_end', round: this.roundNo, winner, reason, scores: [...this.scores], health: [this.s[0].health, this.s[1].health] } }];
    const over = this.scores[0] >= MATCH_RULES.roundsToWin || this.scores[1] >= MATCH_RULES.roundsToWin || this.roundNo >= MATCH_RULES.maxRounds;
    this.deadline = now + this.cfg.roundEndPauseMs;
    this._decided = over;
    return ev;
  }

  _finish(winner, reason) {
    this.phase = 'match_over';
    this.winner = winner;
    this.endReason = reason;
    this.deadline = 0;
    return [{ to: 'all', msg: { t: 'match_end', winner, scores: [...this.scores], rounds: this.history.length, reason } }];
  }

  // Moves the clock forward. Call it whenever nextDeadline() has passed.
  tick(now) {
    const ev = [];
    if (this.paused) return ev;
    for (let guard = 0; guard < 8; guard++) {
      if (this.phase === 'match_over' || !this.deadline || now < this.deadline) break;
      if (this.phase === 'weapon') {
        for (let i = 0; i < 2; i++) if (!this.s[i].chosen) { this.s[i].weapon = DEFAULT_WEAPON; this.s[i].chosen = true; }
        ev.push(...this._startCountdown(this.deadline));
      } else if (this.phase === 'countdown') {
        ev.push(...this._startFight(this.deadline));
      } else if (this.phase === 'fight') {
        const [a, b] = [this.s[0].health, this.s[1].health];
        ev.push(...this._endRound(a === b ? null : (a > b ? 0 : 1), a === b ? 'draw' : 'timeout', this.deadline));
      } else if (this.phase === 'round_end') {
        if (this._decided) {
          const [a, b] = this.scores;
          ev.push(...this._finish(a === b ? null : (a > b ? 0 : 1), a === b ? 'draw' : 'complete'));
        } else {
          ev.push(...this.startRound(this.deadline));
        }
      }
    }
    return ev;
  }

  nextDeadline() { return this.phase === 'match_over' || this.paused ? null : this.deadline; }

  // ---- connection pause (a player's connection dropped) -----------------------------------------------------------------
  // While paused the clocks stand still (the deadline is pushed back by the pause length when play resumes) and nobody can shoot,
  // move or be hurt. The player who dropped keeps health, ammo, weapon, position and score.
  pause(now) { if (!this.paused && this.phase !== 'match_over') { this.paused = true; this.pausedAt = now; } }
  resume(now) {
    if (!this.paused) return;
    if (this.deadline && this.phase !== 'match_over') this.deadline += Math.max(0, now - this.pausedAt);
    this.paused = false; this.pausedAt = 0;
    for (const p of this.s) { p.lastStateAt = now; }
  }
  markResync(slot) { if (this.s[slot]) this.s[slot].resync = true; }   // the returning player's next position / shot is accepted as the new reference

  // ---- rematch: a completely fresh best-of-3 (scores, round number, health, ammo, weapons and history all reset) -----------------
  rematch(now) {
    this.scores = [0, 0]; this.roundNo = 0; this.winner = null; this.endReason = null; this.history = []; this._decided = false;
    this.paused = false; this.pausedAt = 0;
    return this.startRound(now);
  }

  forfeit(slot) {
    if (this.phase === 'match_over') return [];
    const other = 1 - slot;
    const ev = [{ to: other, msg: { t: 'left' } }];
    ev.push(...this._finish(other, 'opponent_left'));
    return ev;
  }

  expire() {   // safety net: the match used up its maximum lifetime
    if (this.phase === 'match_over') return [];
    const [a, b] = this.scores;
    return this._finish(a === b ? null : (a > b ? 0 : 1), 'expired');
  }

  // ---- player input ------------------------------------------------------------------------------------------------------
  _refresh(i, now) {
    const p = this.s[i];
    if (p.reloadEnd && now >= p.reloadEnd) { p.mag = WEAPONS[p.weapon].mag; p.reloadEnd = 0; }
  }

  submitWeapon(slot, k, how, now) {
    if (this.paused) return { ev: [], err: 'paused', benign: true };
    if (this.phase !== 'weapon') return { ev: [], err: 'not_weapon_phase', benign: true };
    if (typeof k !== 'string' || !SELECTABLE_WEAPONS.includes(k)) return { ev: [], err: 'bad_weapon' };
    if (how !== undefined && how !== 'confirm' && how !== 'timeout') return { ev: [], err: 'bad_message' };
    const p = this.s[slot];
    if (p.chosen) return { ev: [], err: 'already_chosen', benign: true };
    p.weapon = k; p.chosen = true;
    const ev = [{ to: slot, msg: { t: 'weapon_ok', weapon: k } }];
    if (this.s[0].chosen && this.s[1].chosen) ev.push(...this._startCountdown(now));
    return { ev, err: null };
  }

  onState(slot, m, now) {
    if (this.paused) return { ev: [], err: 'paused', benign: true };
    if (this.phase !== 'fight') return { ev: [], err: 'not_fight', benign: true };
    const p = this.s[slot];
    if (!p.alive) return { ev: [], err: 'dead', benign: true };
    if (!isNum(m.x) || !isNum(m.y) || !isNum(m.vx) || !isNum(m.vy)) return { ev: [], err: 'bad_state' };
    const a = m.a === undefined ? p.a : m.a;
    if (!isNum(a) || Math.abs(a) > 20) return { ev: [], err: 'bad_state' };
    const mg = CHEAT.worldMargin;
    if (m.x < -mg || m.x > ARENA.width + mg || m.y < -mg - ARENA.height || m.y > ARENA.height + mg) return { ev: [], err: 'out_of_world' };
    const maxVx = PLAYER.maxSpeed * CHEAT.speedFactor;
    if (Math.abs(m.vx) > maxVx * 1.5 || Math.abs(m.vy) > CHEAT.maxVerticalSpeed) return { ev: [], err: 'bad_speed' };
    const dt = Math.min(1, Math.max(0, (now - p.lastStateAt) / 1000));
    if (!p.resync && (Math.abs(m.x - p.x) > maxVx * dt + CHEAT.positionSlack || Math.abs(m.y - p.y) > CHEAT.maxVerticalSpeed * dt + CHEAT.positionSlack)) {
      p.tpFails = (p.tpFails || 0) + 1;                    // a long lag spike can look like a teleport: after 5 in a row the client's position is accepted again
      if (p.tpFails < 5) return { ev: [], err: 'teleport', benign: true };
    }
    p.resync = false; p.tpFails = 0;
    p.x = m.x; p.y = m.y; p.vx = m.vx; p.vy = m.vy; p.a = a; p.lastStateAt = now; p.hasState = true;
    return { ev: [{ to: 1 - slot, msg: { t: 'opp', x: p.x, y: p.y, vx: p.vx, vy: p.vy, a: p.a, g: m.g === true } }], err: null };
  }

  onFire(slot, m, now) {
    if (this.paused) return { ev: [], err: 'paused', benign: true };
    if (this.phase !== 'fight') return { ev: [], err: 'not_fight', benign: true };
    const p = this.s[slot];
    if (!p.alive) return { ev: [], err: 'dead', benign: true };
    this._refresh(slot, now);
    if (!Number.isInteger(m.seq) || m.seq <= p.lastSeq || m.seq > 1e9) return { ev: [], err: 'bad_seq' };
    if (!isNum(m.x) || !isNum(m.y) || !isNum(m.a) || Math.abs(m.a) > 20) return { ev: [], err: 'bad_fire' };
    if (!p.resync && (Math.abs(m.x - p.x) > CHEAT.firePositionSlack || Math.abs(m.y - p.y) > CHEAT.firePositionSlack)) return { ev: [], err: 'fire_position', benign: true };
    const w = WEAPONS[p.weapon];
    if (p.reloadEnd) return { ev: [], err: 'reloading', benign: true };
    if (p.mag <= 0) return { ev: [], err: 'no_ammo', benign: true };
    if (now - p.lastFireAt < w.interval * CHEAT.fireIntervalFactor) return { ev: [], err: 'fire_rate', benign: true };
    p.lastSeq = m.seq; p.lastFireAt = now; p.mag -= 1;
    p.fires.set(m.seq, { at: now, x: m.x, y: m.y, a: m.a, w: p.weapon, left: w.pellets });
    for (const [k, f] of p.fires) if (now - f.at > 4000) p.fires.delete(k);
    const ev = [{ to: 1 - slot, msg: { t: 'fire', slot, seq: m.seq, x: m.x, y: m.y, a: m.a, w: p.weapon } }];
    if (p.mag === 0) { p.reloadEnd = now + w.reload; ev.push({ to: 'all', msg: { t: 'reload', slot, ms: w.reload } }); }
    ev.push({ to: slot, msg: { t: 'ammo', mag: p.mag } });
    return { ev, err: null };
  }

  onReload(slot, now) {
    if (this.paused) return { ev: [], err: 'paused', benign: true };
    if (this.phase !== 'fight') return { ev: [], err: 'not_fight', benign: true };
    const p = this.s[slot];
    if (!p.alive) return { ev: [], err: 'dead', benign: true };
    this._refresh(slot, now);
    const w = WEAPONS[p.weapon];
    if (p.reloadEnd || p.mag >= w.mag) return { ev: [], err: 'cannot_reload', benign: true };
    p.reloadEnd = now + w.reload;
    return { ev: [{ to: 'all', msg: { t: 'reload', slot, ms: w.reload } }], err: null };
  }

  // The shooter claims that fire number `seq` hit the opponent with `n` pellets. The server decides if that is believable.
  onHit(slot, m, now) {
    if (this.paused) return { ev: [], err: 'paused', benign: true };
    if (this.phase !== 'fight') return { ev: [], err: 'not_fight', benign: true };
    const me = this.s[slot], foe = this.s[1 - slot];
    if (!me.alive) return { ev: [], err: 'dead', benign: true };
    if (!foe.alive) return { ev: [], err: 'target_dead', benign: true };
    if (!Number.isInteger(m.seq)) return { ev: [], err: 'bad_hit' };
    const f = me.fires.get(m.seq);
    if (!f) return { ev: [], err: 'unknown_shot', benign: true };
    const w = WEAPONS[f.w];
    const n = m.n === undefined ? 1 : m.n;
    if (!Number.isInteger(n) || n < 1 || n > CHEAT.maxPelletsPerShot || n > f.left) return { ev: [], err: 'bad_pellets' };
    if (now - f.at > (w.range / w.speed) * 1000 + CHEAT.hitWindowExtraMs) return { ev: [], err: 'hit_too_late', benign: true };
    const dx = foe.x - f.x, dy = foe.y - f.y, dist = Math.hypot(dx, dy);
    if (dist > w.range + CHEAT.rangeSlack) return { ev: [], err: 'out_of_range', benign: true };
    const allowed = Math.atan2(CHEAT.hitRadius, Math.max(dist, 1)) + w.spread + 0.05;
    if (angleDiff(f.a, Math.atan2(dy, dx)) > allowed) return { ev: [], err: 'bad_aim', benign: true };
    // Accepted. The damage number comes from the weapon table, never from the client.
    f.left -= n;
    const amount = Math.min(foe.health, w.dmg * n);
    foe.health -= amount;
    me.dealt += amount;
    const ev = [{ to: 'all', msg: { t: 'damage', target: 1 - slot, by: slot, amount, seq: m.seq, health: [this.s[0].health, this.s[1].health] } }];
    if (foe.health <= 0) { foe.alive = false; ev.push(...this._endRound(slot, 'kill', now)); }
    return { ev, err: null };
  }

  snapshot() {
    return { phase: this.phase, round: this.roundNo, scores: [...this.scores], health: this.s.map((p) => p.health), weapons: this.s.map((p) => p.weapon), winner: this.winner, reason: this.endReason };
  }
}
