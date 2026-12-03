// Unit tests for the match rules. No server, no network: the engine takes the clock as an argument, so a whole best-of-3 runs instantly.
// Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchEngine } from '../src/engine.js';
import { readConfig, validateProfile, validateName, validateLook, WEAPONS, DEFAULT_LOOK, SPAWN_X, MAPS } from '../../shared/gamedata.js';

const P0 = { name: 'Alpha', gender: 'male', skin: 'default', look: { ...DEFAULT_LOOK } };
const P1 = { name: 'Bravo', gender: 'female', skin: 'toxic', look: { ...DEFAULT_LOOK } };
const cfg = readConfig({ COUNTDOWN_MS: 1000, WEAPON_SELECT_MS: 5000, WEAPON_GRACE_MS: 500, ROUND_TIME_MS: 20000, ROUND_END_PAUSE_MS: 500 });
const Y = MAPS.neon.spawnY;

// Helpers --------------------------------------------------------------------------------------------------------------------
function newEngine() { return { e: new MatchEngine([P0, P1], 'neon', cfg, 0), t: 0 }; }
const types = (ev) => ev.map((x) => x.msg.t);
const find = (ev, t) => ev.map((x) => x.msg).find((m) => m.t === t);

// Both players pick weapons, then the countdown runs, so the engine is in the 'fight' phase. Returns the new time.
function toFight(ctx, w0 = 'sniper', w1 = 'pistol') {
  const { e } = ctx;
  assert.equal(e.phase, 'weapon');
  assert.equal(e.submitWeapon(0, w0, 'confirm', ctx.t).err, null);
  assert.equal(e.submitWeapon(1, w1, 'confirm', ctx.t).err, null);
  assert.equal(e.phase, 'countdown');
  ctx.t += cfg.countdownMs;
  e.tick(ctx.t);
  assert.equal(e.phase, 'fight');
}

// Slot `shooter` fires once at the opponent from its spawn point and claims a hit. Returns the hit result.
function shootAndHit(ctx, shooter, seq) {
  const { e } = ctx;
  const a = shooter === 0 ? 0 : Math.PI;
  const f = e.onFire(shooter, { seq, x: SPAWN_X[shooter], y: Y, a }, ctx.t);
  assert.equal(f.err, null, 'fire accepted');
  ctx.t += 50;                                   // the bullet is in the air for a moment, then the hit is claimed
  return e.onHit(shooter, { seq, n: 1 }, ctx.t);
}

// Slot 0 (sniper, 45 damage) wins the current round with three accepted hits spaced by the weapon interval.
function winRound(ctx, seqStart = 1) {
  let last;
  for (let i = 0; i < 3; i++) {
    ctx.t += 1200;
    last = shootAndHit(ctx, 0, seqStart + i);
    assert.equal(last.err, null);
  }
  return last;
}

// Tests ----------------------------------------------------------------------------------------------------------------------
test('a full best-of-3 match: slot 0 wins 2-0, server decides health, rounds and scores', () => {
  const ctx = newEngine();
  const log = [];

  toFight(ctx);
  const r1 = winRound(ctx);
  assert.deepEqual(r1.ev.map((x) => x.msg.t), ['damage', 'round_end']);
  const end1 = find(r1.ev, 'round_end');
  assert.equal(end1.winner, 0); assert.equal(end1.reason, 'kill'); assert.deepEqual(end1.scores, [1, 0]);
  assert.deepEqual(end1.health, [100, 0]);
  assert.equal(ctx.e.phase, 'round_end');
  log.push(end1);

  // after the pause the next round starts with weapon selection and fresh health
  ctx.t += cfg.roundEndPauseMs;
  const next = ctx.e.tick(ctx.t);
  assert.equal(find(next, 'phase').phase, 'weapon');
  assert.equal(find(next, 'phase').round, 2);
  assert.deepEqual(ctx.e.snapshot().health, [100, 100]);

  toFight(ctx);
  const r2 = winRound(ctx, 1);
  const end2 = find(r2.ev, 'round_end');
  assert.deepEqual(end2.scores, [2, 0]);

  ctx.t += cfg.roundEndPauseMs;
  const fin = ctx.e.tick(ctx.t);
  const me = find(fin, 'match_end');
  assert.equal(me.winner, 0); assert.deepEqual(me.scores, [2, 0]); assert.equal(me.reason, 'complete'); assert.equal(me.rounds, 2);
  assert.equal(ctx.e.phase, 'match_over');
  assert.equal(ctx.e.nextDeadline(), null);
  // nothing is accepted after the match is over
  assert.equal(ctx.e.onFire(0, { seq: 99, x: 80, y: Y, a: 0 }, ctx.t).err, 'not_fight');
});

test('a match can go to a deciding third round (1-1, then 2-1)', () => {
  const ctx = newEngine();
  toFight(ctx); winRound(ctx);                       // slot 0 takes round 1
  ctx.t += cfg.roundEndPauseMs; ctx.e.tick(ctx.t);
  toFight(ctx, 'pistol', 'sniper');                  // round 2: slot 1 (sniper) wins
  for (let i = 0; i < 3; i++) { ctx.t += 1200; assert.equal(shootAndHit(ctx, 1, 1 + i).err, null); }
  assert.deepEqual(ctx.e.scores, [1, 1]);
  ctx.t += cfg.roundEndPauseMs; ctx.e.tick(ctx.t);
  assert.equal(ctx.e.roundNo, 3);
  toFight(ctx); winRound(ctx);
  ctx.t += cfg.roundEndPauseMs;
  const me = find(ctx.e.tick(ctx.t), 'match_end');
  assert.deepEqual(me.scores, [2, 1]); assert.equal(me.winner, 0);
});

test('weapon selection: timeout gives the pistol, locked/unknown weapons are refused', () => {
  const ctx = newEngine();
  assert.equal(ctx.e.submitWeapon(0, 'rocket', 'confirm', 1).err, 'bad_weapon');        // not available online
  assert.equal(ctx.e.submitWeapon(0, 'laser', 'confirm', 1).err, 'bad_weapon');
  assert.equal(ctx.e.submitWeapon(0, 'rifle', 'confirm', 1).err, null);
  assert.equal(ctx.e.submitWeapon(0, 'sniper', 'confirm', 2).err, 'already_chosen');    // cannot swap
  ctx.t = cfg.weaponSelectMs + cfg.weaponGraceMs;                                       // player 1 never answers
  const ev = ctx.e.tick(ctx.t);
  assert.deepEqual(ctx.e.snapshot().weapons, ['rifle', 'pistol']);
  assert.equal(find(ev, 'phase').phase, 'countdown');
});

test('damage always comes from the weapon table, never from the client', () => {
  const ctx = newEngine(); toFight(ctx);
  ctx.t += 1000;
  ctx.e.onFire(0, { seq: 1, x: 80, y: Y, a: 0, dmg: 9999 }, ctx.t);
  const r = ctx.e.onHit(0, { seq: 1, n: 1, dmg: 9999, damage: 9999, health: 0 }, ctx.t + 20);
  assert.equal(find(r.ev, 'damage').amount, WEAPONS.sniper.dmg);
  assert.deepEqual(ctx.e.snapshot().health, [100, 55]);
});

test('anti-cheat: hits need a real, recent shot; no double counting; pellets limited', () => {
  const ctx = newEngine(); toFight(ctx);
  ctx.t += 1000;
  assert.equal(ctx.e.onHit(0, { seq: 1, n: 1 }, ctx.t).err, 'unknown_shot');            // never fired
  ctx.e.onFire(0, { seq: 1, x: 80, y: Y, a: 0 }, ctx.t);
  assert.equal(ctx.e.onHit(0, { seq: 1, n: 1 }, ctx.t + 10).err, null);
  assert.equal(ctx.e.onHit(0, { seq: 1, n: 1 }, ctx.t + 20).err, 'bad_pellets');         // same bullet cannot hit twice
  ctx.t += 1200;
  ctx.e.onFire(0, { seq: 2, x: 80, y: Y, a: 0 }, ctx.t);
  assert.equal(ctx.e.onHit(0, { seq: 2, n: 1 }, ctx.t + 5000).err, 'hit_too_late');      // claimed far too late
  assert.equal(ctx.e.snapshot().health[1], 55);
});

test('anti-cheat: aiming away, being out of range and shooting too fast are rejected', () => {
  const aim = newEngine(); toFight(aim, 'sniper', 'pistol');
  aim.t += 1000;
  // aims straight up while the enemy is far to the right (the sniper reaches that far, so only the aim can be wrong)
  aim.e.onFire(0, { seq: 1, x: 80, y: Y, a: -Math.PI / 2 }, aim.t);
  assert.equal(aim.e.onHit(0, { seq: 1, n: 1 }, aim.t + 10).err, 'bad_aim');
  assert.equal(aim.e.snapshot().health[1], 100);

  const ctx = newEngine(); toFight(ctx, 'shotgun', 'pistol');
  // the shotgun reaches 340 px (plus a small lag allowance), the enemy is 800 px away at the spawn
  ctx.t += 1000;
  ctx.e.onFire(0, { seq: 2, x: 80, y: Y, a: 0 }, ctx.t);
  assert.equal(ctx.e.onHit(0, { seq: 2, n: 1 }, ctx.t + 10).err, 'out_of_range');
  // fire rate: the shotgun interval is 850 ms, a second shot 10 ms later is refused
  ctx.t += 1000;
  assert.equal(ctx.e.onFire(0, { seq: 3, x: 80, y: Y, a: 0 }, ctx.t).err, null);
  assert.equal(ctx.e.onFire(0, { seq: 4, x: 80, y: Y, a: 0 }, ctx.t + 10).err, 'fire_rate');
  assert.equal(ctx.e.snapshot().health[1], 100);
});

test('anti-cheat: ammo, reloading and sequence numbers are tracked by the server', () => {
  const ctx = newEngine(); toFight(ctx, 'sniper', 'pistol');   // sniper magazine = 4
  let seq = 0;
  for (let i = 0; i < 4; i++) { ctx.t += 1200; assert.equal(ctx.e.onFire(0, { seq: ++seq, x: 80, y: Y, a: 0 }, ctx.t).err, null); }
  ctx.t += 1200;
  assert.equal(ctx.e.onFire(0, { seq: ++seq, x: 80, y: Y, a: 0 }, ctx.t).err, 'reloading');   // empty magazine -> auto reload
  ctx.t += WEAPONS.sniper.reload;
  assert.equal(ctx.e.onFire(0, { seq: ++seq, x: 80, y: Y, a: 0 }, ctx.t).err, null);          // reload finished
  ctx.t += 1200;
  assert.equal(ctx.e.onFire(0, { seq: 1, x: 80, y: Y, a: 0 }, ctx.t).err, 'bad_seq');          // old sequence number reused
});

test('anti-cheat: teleporting, speed hacks and out-of-world positions are rejected', () => {
  const ctx = newEngine(); toFight(ctx);
  ctx.t += 100;
  assert.equal(ctx.e.onState(0, { x: 90, y: Y, vx: 100, vy: 0, a: 0 }, ctx.t).err, null);       // normal movement
  ctx.t += 100;
  assert.equal(ctx.e.onState(0, { x: 700, y: Y, vx: 100, vy: 0, a: 0 }, ctx.t).err, 'teleport');
  assert.equal(ctx.e.onState(0, { x: 100, y: Y, vx: 5000, vy: 0, a: 0 }, ctx.t).err, 'bad_speed');
  assert.equal(ctx.e.onState(0, { x: 5000, y: Y, vx: 0, vy: 0, a: 0 }, ctx.t).err, 'out_of_world');
  assert.equal(ctx.e.onState(0, { x: NaN, y: Y, vx: 0, vy: 0, a: 0 }, ctx.t).err, 'bad_state');
  assert.equal(ctx.e.onState(0, { x: '100', y: Y, vx: 0, vy: 0, a: 0 }, ctx.t).err, 'bad_state');
  const ok = ctx.e.onState(0, { x: 110, y: Y, vx: 100, vy: 0, a: 0.5, g: true }, ctx.t);
  assert.equal(ok.err, null);
  assert.equal(ok.ev[0].to, 1);                                                                   // relayed to the opponent only
});

test('inputs are ignored outside the fight phase and from dead players', () => {
  const ctx = newEngine();
  assert.equal(ctx.e.onFire(0, { seq: 1, x: 80, y: Y, a: 0 }, 1).err, 'not_fight');
  assert.equal(ctx.e.onState(0, { x: 80, y: Y, vx: 0, vy: 0, a: 0 }, 1).err, 'not_fight');
  toFight(ctx); winRound(ctx);                                                                    // round over, slot 1 is dead
  assert.equal(ctx.e.onFire(1, { seq: 1, x: 880, y: Y, a: Math.PI }, ctx.t + 100).err, 'not_fight');
});

test('round timer: more health wins on timeout, equal health is a draw and nobody scores', () => {
  const ctx = newEngine(); toFight(ctx);
  ctx.t += 1200; shootAndHit(ctx, 0, 1);                                                          // slot 1 down to 55
  ctx.t += cfg.roundTimeMs;
  const r = find(ctx.e.tick(ctx.t), 'round_end');
  assert.equal(r.winner, 0); assert.equal(r.reason, 'timeout'); assert.deepEqual(r.scores, [1, 0]);

  const d = newEngine(); toFight(d);
  d.t += cfg.roundTimeMs;
  const dr = find(d.e.tick(d.t), 'round_end');
  assert.equal(dr.winner, null); assert.equal(dr.reason, 'draw'); assert.deepEqual(dr.scores, [0, 0]);
});

test('five drawn rounds end the match as a draw (the match cannot run forever)', () => {
  const ctx = newEngine();
  let last;
  for (let i = 0; i < 5; i++) { toFight(ctx); ctx.t += cfg.roundTimeMs; ctx.e.tick(ctx.t); ctx.t += cfg.roundEndPauseMs; last = ctx.e.tick(ctx.t); }
  const me = find(last, 'match_end');
  assert.equal(me.winner, null); assert.equal(me.reason, 'draw'); assert.deepEqual(me.scores, [0, 0]);
});

test('disconnect: the player who stays wins by forfeit and the match is over', () => {
  const ctx = newEngine(); toFight(ctx);
  const ev = ctx.e.forfeit(1);
  assert.deepEqual(types(ev), ['left', 'match_end']);
  assert.equal(ev[0].to, 0);
  assert.equal(find(ev, 'match_end').winner, 0); assert.equal(find(ev, 'match_end').reason, 'opponent_left');
  assert.deepEqual(ctx.e.forfeit(0), []);                                                         // already over
});

test('safety expiry ends a stuck match', () => {
  const ctx = newEngine();
  assert.equal(find(ctx.e.expire(), 'match_end').reason, 'expired');
  assert.equal(ctx.e.phase, 'match_over');
});

test('validation: player names', () => {
  assert.equal(validateName('  Alpha_1  '), 'Alpha_1');
  for (const bad of ['ab', 'abcdefghijklmn', 'bad<name>', '', '   ', 123, null, undefined, {}, 'emoji😀x']) assert.equal(validateName(bad), null, String(bad));
});

test('validation: outfits and profiles', () => {
  assert.deepEqual(validateLook(undefined), { ok: true, look: DEFAULT_LOOK });
  assert.equal(validateLook({ helm: 'cap', acc: 'scarf' }).ok, true);
  assert.equal(validateLook({ helm: 'crown' }).ok, false);          // unknown item
  assert.equal(validateLook({ hat: 'cap' }).ok, false);             // unknown category
  assert.equal(validateLook({ helm: 5 }).ok, false);
  assert.equal(validateLook('cap').ok, false);
  assert.equal(validateProfile({ name: 'Alpha', gender: 'male', skin: 'inferno', look: { boots: 'steel' } }).ok, true);
  assert.equal(validateProfile({ name: 'Alpha', gender: 'robot' }).field, 'gender');
  assert.equal(validateProfile({ name: 'Alpha', gender: 'male', skin: 'gold' }).field, 'skin');
  assert.equal(validateProfile({ name: 'x', gender: 'male' }).field, 'name');
  assert.equal(validateProfile(null).ok, false);
});

// ---- pause (connection lost) and rematch ------------------------------------------------------------------------------------
test('pause: clocks stop, nobody can act or be hurt, and the deadline moves back by the pause length on resume', () => {
  const ctx = newEngine(); toFight(ctx);
  const e = ctx.e;
  shootAndHit(ctx, 0, 1);                                  // 45 damage dealt
  const hp = e.s[1].health, dl = e.deadline;
  e.pause(ctx.t); const pausedAt = ctx.t;
  assert.equal(e.nextDeadline(), null);
  assert.deepEqual(e.tick(pausedAt + 999999), []);        // no timer fires while paused
  assert.equal(e.onFire(0, { seq: 9, x: SPAWN_X[0], y: Y, a: 0 }, pausedAt + 10).err, 'paused');
  assert.equal(e.onState(0, { x: SPAWN_X[0], y: Y, vx: 0, vy: 0 }, pausedAt + 10).err, 'paused');
  assert.equal(e.s[1].health, hp);
  e.resume(pausedAt + 7000);
  assert.equal(e.deadline, dl + 7000);                     // the round still has the same time left
  assert.equal(e.s[1].health, hp); assert.equal(e.s[0].weapon, 'sniper');
});

test('rematch: scores, round number, health, ammo, weapons and history are completely reset', () => {
  const ctx = newEngine(); toFight(ctx);
  const e = ctx.e;
  e.forfeit(1); // finish the match somehow (state is irrelevant, rematch() must wipe it)
  assert.equal(e.phase, 'match_over');
  const ev = e.rematch(ctx.t + 1000);
  assert.equal(e.phase, 'weapon'); assert.equal(e.roundNo, 1); assert.deepEqual(e.scores, [0, 0]);
  assert.equal(e.history.length, 0); assert.equal(e.winner, null); assert.equal(e._decided, false);
  assert.deepEqual(e.s.map((p) => p.health), [100, 100]); assert.deepEqual(e.s.map((p) => p.chosen), [false, false]);
  const ph = find(ev, 'phase'); assert.equal(ph.round, 1); assert.deepEqual(ph.scores, [0, 0]);
});

test('a paused engine survives serialize/restore', () => {
  const ctx = newEngine(); toFight(ctx);
  ctx.e.pause(ctx.t);
  const r = MatchEngine.restore(ctx.e.serialize(), cfg);
  assert.equal(r.paused, true); assert.equal(r.pausedAt, ctx.t);
});
