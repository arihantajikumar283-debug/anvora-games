// Tests for saving and restoring the match engine (what the Match Durable Object stores in its storage).
// "Restore" here means: serialize -> JSON text -> JSON.parse -> MatchEngine.restore, exactly what a storage round trip does.
// No server, no network. Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchEngine } from '../src/engine.js';
import { readConfig, DEFAULT_LOOK, SPAWN_X, MAPS } from '../../shared/gamedata.js';

const P0 = { name: 'Alpha', gender: 'male', skin: 'default', look: { ...DEFAULT_LOOK } };
const P1 = { name: 'Bravo', gender: 'female', skin: 'toxic', look: { ...DEFAULT_LOOK } };
const cfg = readConfig({ COUNTDOWN_MS: 1000, WEAPON_SELECT_MS: 5000, WEAPON_GRACE_MS: 500, ROUND_TIME_MS: 20000, ROUND_END_PAUSE_MS: 500 });
const Y = MAPS.neon.spawnY;

const roundTrip = (e) => MatchEngine.restore(JSON.parse(JSON.stringify(e.serialize())), cfg);
const types = (ev) => ev.map((x) => x.msg.t);

// Runs a full best-of-3 (slot 0 wins 2-0) and returns every event. If `restart` is true the engine is saved and rebuilt from its
// JSON snapshot after EVERY single step, like a Durable Object that is evicted between every message.
function playMatch(restart) {
  let e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  let t = 0;
  const events = [];
  const step = (fn) => { const r = fn(); const ev = Array.isArray(r) ? r : r.ev; events.push(...ev.map((x) => JSON.stringify(x))); if (restart) e = roundTrip(e); return r; };
  for (let round = 1; round <= 2; round++) {
    step(() => e.submitWeapon(0, 'sniper', 'confirm', t));
    step(() => e.submitWeapon(1, 'pistol', 'confirm', t));
    t += cfg.countdownMs; step(() => e.tick(t));
    for (let i = 1; i <= 3; i++) {
      t += 1200;
      step(() => e.onState(0, { x: SPAWN_X[0] + i, y: Y, vx: 10, vy: 0, a: 0 }, t));
      step(() => e.onFire(0, { seq: i, x: SPAWN_X[0] + i, y: Y, a: 0 }, t));
      t += 50;
      step(() => e.onHit(0, { seq: i, n: 1 }, t));
    }
    t += cfg.roundEndPauseMs; step(() => e.tick(t));
  }
  return { events, snap: e.snapshot(), phase: e.phase };
}

test('a match played with a save/restore after every step is identical to one played without', () => {
  const normal = playMatch(false), restarted = playMatch(true);
  assert.deepEqual(restarted.events, normal.events);
  assert.deepEqual(restarted.snap, normal.snap);
  assert.equal(normal.phase, 'match_over');
  assert.deepEqual(normal.snap.scores, [2, 0]);
  assert.equal(normal.snap.winner, 0);
});

test('restoring in the middle of a round keeps health, scores, round number, phase, deadline, weapons and ammo', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'sniper', 'confirm', 10); e.submitWeapon(1, 'rifle', 'confirm', 10);
  e.tick(10 + cfg.countdownMs);
  e.onFire(0, { seq: 1, x: 80, y: Y, a: 0 }, 2000); e.onHit(0, { seq: 1, n: 1 }, 2050);     // health [100, 55]
  e.onFire(1, { seq: 1, x: 880, y: Y, a: Math.PI }, 2100);                                    // slot 1 spends a bullet
  const before = e.snapshot();
  const r = roundTrip(e);
  assert.deepEqual(r.snapshot(), before);
  assert.deepEqual(r.snapshot().health, [100, 55]);
  assert.equal(r.phase, 'fight'); assert.equal(r.roundNo, 1);
  assert.equal(r.deadline, e.deadline); assert.equal(r.nextDeadline(), e.nextDeadline());
  assert.equal(r.s[1].mag, e.s[1].mag); assert.equal(r.s[1].mag, 29);
  assert.deepEqual(r.history, e.history);
});

test('scores and round history survive a restore between rounds', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'sniper', 'confirm', 0); e.submitWeapon(1, 'pistol', 'confirm', 0);
  let t = cfg.countdownMs; e.tick(t);
  for (let i = 1; i <= 3; i++) { t += 1200; e.onFire(0, { seq: i, x: 80, y: Y, a: 0 }, t); t += 50; e.onHit(0, { seq: i, n: 1 }, t); }
  assert.equal(e.phase, 'round_end');
  const r = roundTrip(e);
  assert.deepEqual(r.scores, [1, 0]); assert.equal(r.phase, 'round_end'); assert.equal(r.history.length, 1);
  const ev = r.tick(t + cfg.roundEndPauseMs);                                                 // the restored engine continues into round 2
  assert.equal(ev[0].msg.phase, 'weapon'); assert.equal(ev[0].msg.round, 2);
  assert.deepEqual(r.snapshot().health, [100, 100]);
});

test('a hit claimed for a shot fired before the restore is still judged correctly', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'sniper', 'confirm', 0); e.submitWeapon(1, 'pistol', 'confirm', 0);
  e.tick(cfg.countdownMs);
  e.onFire(0, { seq: 5, x: 80, y: Y, a: 0 }, 2000);
  const r = roundTrip(e);
  assert.equal(r.onHit(0, { seq: 5, n: 1 }, 2100).err, null);
  assert.equal(r.onHit(0, { seq: 5, n: 1 }, 2110).err, 'bad_pellets');                       // still no double counting
  assert.equal(r.onFire(0, { seq: 5, x: 80, y: Y, a: 0 }, 3500).err, 'bad_seq');              // still no reused sequence numbers
});

test('after a restore the first position and shot are re-synchronised, later cheating is still caught', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'rifle', 'confirm', 0); e.submitWeapon(1, 'rifle', 'confirm', 0);
  e.tick(cfg.countdownMs);
  const r = roundTrip(e);                                                                      // saved position is the spawn point
  // the player has moved 300 px since the (old) saved position: accepted once, because the saved position is stale
  assert.equal(r.onState(0, { x: 380, y: Y, vx: 200, vy: 0, a: 0 }, cfg.countdownMs + 100).err, null);
  assert.equal(r.onState(0, { x: 900, y: Y, vx: 200, vy: 0, a: 0 }, cfg.countdownMs + 200).err, 'teleport');   // then normal rules again
  // a first shot from a far-away spot is also accepted once after a restore ...
  const r2 = roundTrip(e);
  assert.equal(r2.onFire(1, { seq: 1, x: 600, y: Y, a: Math.PI }, cfg.countdownMs + 100).err, null);
  // ... and is rejected without a restore
  assert.equal(e.onFire(1, { seq: 1, x: 600, y: Y, a: Math.PI }, cfg.countdownMs + 100).err, 'fire_position');
  // resync never lets a position outside the world through
  const r3 = roundTrip(e);
  assert.equal(r3.onState(0, { x: 5000, y: Y, vx: 0, vy: 0, a: 0 }, cfg.countdownMs + 100).err, 'out_of_world');
});

test('timers continue after a restore: weapon timeout, round timeout and the finished match', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'rifle', 'confirm', 100);
  const r = roundTrip(e);                                                                      // player 1 still has to choose
  const ev = r.tick(cfg.weaponSelectMs + cfg.weaponGraceMs);
  assert.deepEqual(r.snapshot().weapons, ['rifle', 'pistol']);                                 // missing choice becomes the pistol
  assert.equal(ev[0].msg.phase, 'countdown');
  const f = roundTrip(r); f.tick(cfg.weaponSelectMs + cfg.weaponGraceMs + cfg.countdownMs);
  const g = roundTrip(f);
  const out = g.tick(g.deadline);                                                              // nobody shoots: drawn round
  assert.equal(out[0].msg.reason, 'draw');
  const done = roundTrip(g);
  assert.equal(done.expire()[0].msg.reason, 'expired');
  assert.equal(roundTrip(done).phase, 'match_over');
  assert.equal(roundTrip(done).nextDeadline(), null);
});

test('forfeit and expiry work on a restored engine', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'rifle', 'confirm', 0); e.submitWeapon(1, 'rifle', 'confirm', 0); e.tick(cfg.countdownMs);
  const ev = roundTrip(e).forfeit(1);
  assert.deepEqual(types(ev), ['left', 'match_end']);
  assert.equal(ev[1].msg.winner, 0); assert.equal(ev[1].msg.reason, 'opponent_left');
});

test('bad or foreign snapshots are rejected instead of silently creating a fresh match', () => {
  assert.throws(() => MatchEngine.restore(null, cfg));
  assert.throws(() => MatchEngine.restore({ v: 2 }, cfg));
  assert.throws(() => MatchEngine.restore({ v: 1, s: [] }, cfg));
});

test('the saved snapshot is small and contains no functions or odd values', () => {
  const e = new MatchEngine([P0, P1], 'neon', cfg, 0);
  e.submitWeapon(0, 'sniper', 'confirm', 0); e.submitWeapon(1, 'pistol', 'confirm', 0); e.tick(cfg.countdownMs);
  const json = JSON.stringify(e.serialize());
  assert.ok(json.length < 4000, `snapshot is ${json.length} bytes`);
  assert.equal(JSON.stringify(JSON.parse(json)), json);
  assert.ok(!/NaN|Infinity|null,null/.test(json.replace(/"winner":null|"endReason":null/g, '')));
});
