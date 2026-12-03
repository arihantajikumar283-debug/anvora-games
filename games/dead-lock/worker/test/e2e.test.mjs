// End-to-end tests. They start the REAL Worker on your own computer (`wrangler dev`, local mode, no Cloudflare account needed)
// and connect to it with real WebSockets, exactly like the game will later. Nothing is mocked and nothing goes online.
// Run with:  npm run test:e2e        (the first run may take a little longer while Wrangler starts)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT || 8799);
const BASE = `127.0.0.1:${PORT}`;

// Shortened timings so the tests are quick. The real defaults are in shared/gamedata.js.
const VARS = {
  DEBUG_STATS: 'true', ROOM_TTL_MS: '2500', QUICK_MATCH_WAIT_MS: '60000', MATCH_JOIN_TIMEOUT_MS: '4000',
  WEAPON_SELECT_MS: '5000', COUNTDOWN_MS: '300', ROUND_END_PAUSE_MS: '300', ROUND_TIME_MS: '30000', RECONNECT_GRACE_MS: '2500', REMATCH_MS: '3500', WRONG_CODES_PER_MIN: '12', CONNECTS_PER_MIN_PER_IP: '1000'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alice = { name: 'Alice', gender: 'female', skin: 'default', look: { helm: 'cap', upper: 'jacket', pants: 'cargo', boots: 'combat', acc: 'scarf' } };
const bob = { name: 'Bob', gender: 'male', skin: 'inferno' };
const cara = { name: 'Cara', gender: 'female', skin: 'toxic' };
const dave = { name: 'Dave', gender: 'male' };

let server, stateDir, serverLog = '';
const openClients = new Set();

before(async () => {
  stateDir = mkdtempSync(path.join(tmpdir(), 'deadlock-e2e-'));
  const args = [path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', stateDir];
  for (const [k, v] of Object.entries(VARS)) args.push('--var', `${k}:${v}`);
  server = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' } });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('wrangler dev did not start in 90 s. Log:\n' + serverLog)), 90000);
    const onData = (d) => { serverLog += d.toString(); if (serverLog.includes('Ready on')) { clearTimeout(t); resolve(); } };
    server.stdout.on('data', onData); server.stderr.on('data', onData);
    server.on('exit', (c) => { clearTimeout(t); reject(new Error('wrangler dev exited early (' + c + '). Log:\n' + serverLog)); });
  });
});

after(() => {
  for (const c of openClients) { try { c.ws.terminate(); } catch { /* ignore */ } }   // never leave sockets behind (keeps the test process from hanging)
  if (server) { server.removeAllListeners('exit'); server.kill(); }
  setTimeout(() => { try { rmSync(stateDir, { recursive: true, force: true }); } catch { /* ignore */ } }, 500).unref();
});

// ---- small WebSocket client for tests --------------------------------------------------------------------------------------
class Client {
  constructor(pathAndQuery) {
    this.queue = []; this.waiters = []; this.closed = null;
    openClients.add(this);
    this.ws = new WebSocket(`ws://${BASE}${pathAndQuery}`);
    this.opened = new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    this.closedP = new Promise((res) => { this.onClosed = res; });
    this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); const w = this.waiters.findIndex((x) => x.pred(m)); if (w >= 0) { const [x] = this.waiters.splice(w, 1); x.res(m); } else this.queue.push(m); });
    this.ws.on('close', (code) => { this.closed = code; this.onClosed(code); });
    this.ws.on('error', () => { /* a refused or reset connection ends in 'close' */ });
  }
  send(o) { this.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); }
  next(pred = () => true, ms = 6000, label = 'message') {
    const i = this.queue.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0]);
    return new Promise((res, rej) => {
      const w = { pred, res: (m) => { clearTimeout(t); res(m); } };
      const t = setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); rej(new Error(`timed out waiting for ${label}`)); }, ms);
      this.waiters.push(w);
    });
  }
  type(t, ms) { return this.next((m) => m.t === t, ms, `"${t}"`); }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function lobby(first) {
  const c = new Client('/ws');
  await c.opened;
  if (first) c.send(first);
  return c;
}
const stats = async () => (await fetch(`http://${BASE}/debug/stats`)).json();

// Host creates a private room, guest joins with the code. Returns both lobby clients with their "match" messages.
async function privatePair(host = alice, guest = bob) {
  const h = await lobby({ t: 'create', ...host });
  const room = await h.type('room');
  const g = await lobby({ t: 'join', code: room.code, ...guest });
  const [hm, gm] = await Promise.all([h.type('match'), g.type('match')]);
  return { h, g, hm, gm, code: room.code };
}

async function joinMatch(match) {
  const c = new Client(`${match.path}?token=${match.token}`);
  await c.opened;
  c.ready = await c.type('ready');
  // A real game client sends messages straight away. Local `wrangler dev` closes a hibernating socket that has never sent anything
  // about 30 s late (reproduced with a minimal scratch Durable Object), so the test client sends one ping first, like the game will.
  c.send({ t: 'ping' }); await c.type('pong');
  return c;
}

async function expectJoinError(code, payload) {
  const c = await lobby({ t: 'join', code, ...bob, ...payload });
  const err = await c.type('error');
  await c.closedP;
  return err;
}

// ---- tests --------------------------------------------------------------------------------------------------------------------
test('the local Worker is running and has no leftover state', async () => {
  const r = await fetch(`http://${BASE}/health`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
  assert.deepEqual(await stats(), { queued: 0, openRooms: 0, fullRooms: 0, activeMatches: 0, ips: 0 });
  assert.equal((await fetch(`http://${BASE}/nothing-here`)).status, 404);
  assert.equal((await fetch(`http://${BASE}/ws`)).status, 426);              // plain HTTP, not a WebSocket
});

test('1. create a private room: a unique 4-digit code is returned', async () => {
  const a = await lobby({ t: 'create', ...alice });
  const b = await lobby({ t: 'create', ...bob });
  const ra = await a.type('room'), rb = await b.type('room');
  assert.match(ra.code, /^\d{4}$/); assert.match(rb.code, /^\d{4}$/);
  assert.notEqual(ra.code, rb.code);
  assert.equal(ra.ttlMs, 2500);
  assert.equal((await stats()).openRooms, 2);
  a.close(); b.close();
  await sleep(300);
});

test('2. join with a valid code: both players get the same match, opposite seats, same map, each other as opponent', async () => {
  const { h, g, hm, gm, code } = await privatePair();
  assert.equal(hm.matchId, gm.matchId);
  assert.equal(hm.map, gm.map);
  assert.ok(['neon', 'nature', 'desert', 'bunker'].includes(hm.map));
  assert.equal(hm.slot, 0); assert.equal(gm.slot, 1);
  assert.equal(hm.host, true); assert.equal(gm.host, false);
  assert.equal(hm.room, code);
  assert.deepEqual(hm.opponent, { name: 'Bob', gender: 'male', skin: 'inferno', look: { helm: 'default', upper: 'default', pants: 'default', boots: 'default', acc: 'none' } });
  assert.equal(gm.opponent.name, 'Alice'); assert.equal(gm.opponent.look.helm, 'cap');
  assert.notEqual(hm.token, gm.token);
  assert.match(hm.token, /^[a-f0-9]{32}$/);
  // the lobby sockets are closed after the hand-off
  assert.equal(await h.closedP, 1000); assert.equal(await g.closedP, 1000);
  // both players connect to the match
  const a = await joinMatch(hm), b = await joinMatch(gm);
  assert.equal(a.ready.slot, 0); assert.equal(b.ready.slot, 1); assert.equal(a.ready.opponent.name, 'Bob');
  assert.equal((await a.type('phase')).phase, 'weapon');
  a.close(); b.close(); await Promise.all([a.closedP, b.closedP]);
});

test('3. invalid codes are rejected', async () => {
  for (const code of ['abcd', '123', '12345', '', '12 4', 1234, null]) {
    const err = await expectJoinError(code);
    assert.equal(err.code, 'invalid', `code ${JSON.stringify(code)}`);
  }
  const err = await expectJoinError('0000');                                  // well-formed but no such room
  assert.equal(err.code, 'noroom');
});

test('4. expired codes are rejected (room expires when nobody joins)', async () => {
  const host = await lobby({ t: 'create', ...alice });
  const { code } = await host.type('room');
  const err = await host.type('error', 6000);                                 // ROOM_TTL_MS is 2.5 s in these tests
  assert.equal(err.code, 'expired');
  assert.equal(await host.closedP, 4010);
  assert.equal((await stats()).openRooms, 0);
  assert.equal((await expectJoinError(code)).code, 'noroom');                // the code no longer works
});

test('5. Quick Match pairs two players; a third player keeps waiting and is paired with a fourth', async () => {
  const q1 = await lobby({ t: 'find', ...alice });
  await sleep(200);
  assert.equal((await stats()).queued, 1);
  const q2 = await lobby({ t: 'find', ...bob });
  const [m1, m2] = await Promise.all([q1.type('match'), q2.type('match')]);
  assert.equal(m1.matchId, m2.matchId); assert.equal(m1.map, m2.map);
  assert.equal(m1.opponent.name, 'Bob'); assert.equal(m2.opponent.name, 'Alice');
  assert.equal(m1.room, undefined);
  assert.equal((await stats()).queued, 0);

  const q3 = await lobby({ t: 'find', ...cara });
  await sleep(1200);
  assert.equal(q3.queue.length, 0, 'a lone third player must not receive a match');
  assert.equal((await stats()).queued, 1);
  const q4 = await lobby({ t: 'find', ...dave });
  const [m3, m4] = await Promise.all([q3.type('match'), q4.type('match')]);
  assert.equal(m3.matchId, m4.matchId); assert.notEqual(m3.matchId, m1.matchId);

  // cancelling a search removes the player from the queue
  const q5 = await lobby({ t: 'find', ...alice });
  await sleep(200); assert.equal((await stats()).queued, 1);
  q5.send({ t: 'leave' }); await q5.closedP; await sleep(100);
  assert.equal((await stats()).queued, 0);
});

test('6. a third player is rejected (full private room, and extra sockets on a running match)', async () => {
  const { gm, hm, code } = await privatePair();
  assert.equal((await expectJoinError(code, cara)).code, 'full');            // third player tries the same room code

  const a = await joinMatch(hm);
  // (the same token connecting a second time is the SAME player, so it replaces the first connection: see test 15)

  const wrong = new Client(`${hm.path}?token=${'0'.repeat(32)}`);            // wrong token
  await wrong.opened;
  assert.equal((await wrong.type('error')).code, 'badtoken');
  assert.equal(await wrong.closedP, 4001);

  const noMatch = new Client(`/match/${'a'.repeat(32)}?token=${gm.token}`);  // a match that does not exist
  await noMatch.opened;
  assert.equal((await noMatch.type('error')).code, 'nomatch');
  assert.equal(await noMatch.closedP, 4002);

  const b = await joinMatch(gm);                                             // the real second player is still accepted
  assert.equal(b.ready.slot, 1);
  a.close(); b.close();
  await Promise.all([a.closedP, b.closedP]); await sleep(300);
});

test('7. disconnecting cleans everything up (waiting room, running match, never-joined match)', async () => {
  // 7a: the host leaves a waiting room -> the code stops working at once
  const host = await lobby({ t: 'create', ...alice });
  const { code } = await host.type('room');
  assert.equal((await stats()).openRooms, 1);
  host.close(); await host.closedP; await sleep(300);
  assert.equal((await stats()).openRooms, 0);
  assert.equal((await expectJoinError(code)).code, 'noroom');

  // 7b: a player drops out of a running match -> the other one is told, wins by forfeit, and the match is removed
  const base = (await stats()).activeMatches;                                // earlier tests may still have unjoined matches waiting to expire
  const { gm, hm, code: code2 } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  assert.equal((await stats()).activeMatches, base + 1);
  a.send({ t: 'leave' });                                                    // leaving on purpose counts immediately (no grace period)
  assert.equal((await b.type('left')).t, 'left');
  const end = await b.type('match_end');
  assert.equal(end.winner, 1); assert.equal(end.reason, 'opponent_left');
  assert.equal(await b.closedP, 1000);
  await sleep(400);
  assert.equal((await stats()).activeMatches, base);                         // this match is gone again
  assert.equal((await expectJoinError(code2)).code, 'noroom');

  // 7c: two players are paired but never connect to the match -> it is removed after MATCH_JOIN_TIMEOUT_MS (4 s here)
  const p = await privatePair();
  assert.ok((await stats()).activeMatches >= 1);
  await sleep(5200);
  const s = await stats();
  assert.equal(s.activeMatches, 0); assert.equal(s.fullRooms, 0);
  const late = new Client(`${p.hm.path}?token=${p.hm.token}`);
  await late.opened;
  assert.equal((await late.type('error')).code, 'nomatch');
});

test('8. a simulated best-of-3 match is played and completed, and the server alone decides health and score', async () => {
  const { hm, gm, code } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);                    // a = seat 0 (sniper), b = seat 1 (pistol)
  const seen = [];

  // clients cannot make up results: these are all refused and counted as violations
  a.send({ t: 'damage', amount: 100 });
  assert.equal((await a.type('error')).code, 'unknown_type');
  a.send({ t: 'weapon', k: 'rocket', how: 'confirm' });
  assert.equal((await a.type('error')).code, 'bad_weapon');

  for (let round = 1; round <= 2; round++) {
    assert.equal((await a.next((m) => m.t === 'phase' && m.phase === 'weapon')).round, round);
    await b.next((m) => m.t === 'phase' && m.phase === 'weapon');
    a.send({ t: 'weapon', k: 'sniper', how: 'confirm' });
    b.send({ t: 'weapon', k: 'pistol', how: 'timeout' });
    const cd = await a.next((m) => m.t === 'phase' && m.phase === 'countdown');
    assert.deepEqual(cd.weapons, ['sniper', 'pistol']);
    const fight = await a.next((m) => m.t === 'phase' && m.phase === 'fight');
    assert.deepEqual(fight.health, [100, 100]);
    await b.next((m) => m.t === 'phase' && m.phase === 'fight');

    // a cheating attempt by the loser: claim a hit that never happened
    b.send({ t: 'hit', seq: 77, n: 1 });
    assert.equal((await b.type('error')).code, 'unknown_shot');

    // the winner fires three real shots (the sniper does 45 damage, the server knows that - the client never sends it)
    for (let i = 1; i <= 3; i++) {
      a.send({ t: 'fire', seq: i, x: fight.spawns[0].x, y: fight.spawns[0].y, a: 0 });
      a.send({ t: 'hit', seq: i, n: 1, dmg: 999 });                          // the "dmg" field is ignored
      const d = await a.type('damage');
      assert.equal(d.amount, Math.min(45, 100 - 45 * (i - 1)));            // 45, 45, then the last 10 health points
      assert.equal(d.by, 0); assert.equal(d.target, 1);
      assert.deepEqual(d.health, [100, Math.max(0, 100 - 45 * i)]);
      if (i < 3) await sleep(1200);                                          // sniper interval is 1150 ms
    }
    const re = await a.type('round_end');
    const reB = await b.type('round_end');
    assert.deepEqual(re, reB);
    assert.equal(re.winner, 0); assert.equal(re.reason, 'kill'); assert.deepEqual(re.scores, [round, 0]);
    seen.push(re.scores.join('-'));
  }
  const endA = await a.type('match_end'), endB = await b.type('match_end');
  assert.deepEqual(endA, endB);
  assert.equal(endA.winner, 0); assert.deepEqual(endA.scores, [2, 0]); assert.equal(endA.reason, 'complete'); assert.equal(endA.rounds, 2);
  assert.deepEqual(seen, ['1-0', '2-0']);
  // the match is over but both players stay connected for the rematch window; declining closes the match properly
  const open = await a.type('rematch_open'); await b.type('rematch_open');
  assert.equal(open.ms, 3500);
  b.send({ t: 'rematch', accept: false });
  assert.equal((await a.type('rematch_end')).reason, 'declined');
  assert.equal(await a.closedP, 1000); assert.equal(await b.closedP, 1000);

  await sleep(400);                                                          // the finished match is removed and its room code is free again
  const s = await stats();
  assert.equal(s.activeMatches, 0); assert.equal(s.fullRooms, 0);
  assert.equal((await expectJoinError(code)).code, 'noroom');
});

test('9. positions are relayed to the opponent only, and impossible movement is refused', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  await a.type('phase');
  a.send({ t: 'weapon', k: 'rifle' }); b.send({ t: 'weapon', k: 'rifle' });
  const fight = await a.next((m) => m.t === 'phase' && m.phase === 'fight');
  a.send({ t: 'state', x: fight.spawns[0].x + 5, y: fight.spawns[0].y, vx: 100, vy: 0, a: 0.2, g: true });
  const opp = await b.type('opp');
  assert.equal(opp.x, fight.spawns[0].x + 5); assert.equal(opp.a, 0.2);
  a.send({ t: 'state', x: 900, y: fight.spawns[0].y, vx: 100, vy: 0, a: 0 });   // teleport across the map
  assert.equal((await a.type('error')).code, 'teleport');
  assert.equal(a.queue.filter((m) => m.t === 'opp').length, 0);                // a does not get its own state back
  a.close(); b.close(); await Promise.all([a.closedP, b.closedP]);
});

test('10. profile and message validation in the lobby', async () => {
  const bad = [
    [{ t: 'find', name: 'ab', gender: 'male' }, 'name'],
    [{ t: 'find', name: 'Bad<Name>', gender: 'male' }, 'name'],
    [{ t: 'find', name: 'A'.repeat(13), gender: 'male' }, 'name'],
    [{ t: 'find', name: 'Alice', gender: 'alien' }, 'gender'],
    [{ t: 'find', name: 'Alice', gender: 'male', skin: 'gold' }, 'skin'],
    [{ t: 'find', name: 'Alice', gender: 'male', look: { helm: 'crown' } }, 'look'],
    [{ t: 'create', name: 'Alice', gender: 'male', look: { wings: 'angel' } }, 'look'],
    [{ t: 'create', name: 'Alice', gender: 'male', look: 'cap' }, 'look']
  ];
  for (const [payload, field] of bad) {
    const c = await lobby(payload);
    const err = await c.type('error');
    assert.equal(err.code, 'bad_profile', JSON.stringify(payload)); assert.equal(err.field, field);
    await c.closedP;
  }
  for (const raw of ['not json', '[]', '"find"', '{"t":5}', '{"t":"teleport"}']) {
    const c = await lobby(raw);
    const err = await c.type('error');
    assert.ok(['bad_message', 'unknown_type'].includes(err.code), raw);
    assert.equal(await c.closedP, 1008);
  }
  const big = await lobby(JSON.stringify({ t: 'find', name: 'Alice', gender: 'male', pad: 'x'.repeat(5000) }));
  assert.equal((await big.type('error')).code, 'bad_message');
  assert.equal(await big.closedP, 1008);
  const idle = await stats();
  assert.equal(idle.queued, 0); assert.equal(idle.openRooms, 0);
});

test('11. rate limits: message flooding is cut off (lobby and match)', async () => {
  const q = await lobby({ t: 'find', ...alice });
  await sleep(100);
  for (let i = 0; i < 60; i++) q.send({ t: 'ping' });
  assert.equal(await q.closedP, 1008);
  await sleep(200);
  assert.equal((await stats()).queued, 0);                                     // the flooder also left the queue

  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  for (let i = 0; i < 400; i++) a.send({ t: 'ping' });
  assert.equal(await a.closedP, 1008);                                         // flooder is removed
  const end = await b.type('match_end', 8000);
  assert.equal(end.winner, 1); assert.equal(end.reason, 'opponent_left');       // the honest player wins
  await b.closedP;
});



// ---- helper: play a complete best-of-3 where seat 0 (sniper) beats seat 1 (pistol) 2-0 ---------------------------------------
async function playToEnd(a, b) {
  for (let round = 1; round <= 2; round++) {
    await a.next((m) => m.t === 'phase' && m.phase === 'weapon'); await b.next((m) => m.t === 'phase' && m.phase === 'weapon');
    a.send({ t: 'weapon', k: 'sniper', how: 'confirm' }); b.send({ t: 'weapon', k: 'pistol', how: 'confirm' });
    const fight = await a.next((m) => m.t === 'phase' && m.phase === 'fight'); await b.next((m) => m.t === 'phase' && m.phase === 'fight');
    for (let i = 1; i <= 3; i++) {
      a.send({ t: 'fire', seq: i, x: fight.spawns[0].x, y: fight.spawns[0].y, a: 0 });
      a.send({ t: 'hit', seq: i, n: 1 });
      await a.type('damage');
      if (i < 3) await sleep(1200);
    }
    await a.type('round_end'); await b.type('round_end');
  }
  const end = await a.type('match_end'); await b.type('match_end');
  await a.type('rematch_open'); await b.type('rematch_open');
  return end;
}

test('13. rematch: both agree within the window -> a completely fresh best-of-3 starts', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  const end = await playToEnd(a, b);
  assert.deepEqual(end.scores, [2, 0]);
  a.send({ t: 'rematch', accept: true });
  assert.equal((await b.type('rematch_vote')).accepted, true);                  // the opponent is told, the match is not restarted yet
  assert.equal(b.queue.filter((m) => m.t === 'rematch_go').length, 0);
  b.send({ t: 'rematch', accept: true });
  await a.type('rematch_go'); await b.type('rematch_go');
  const ph = await a.next((m) => m.t === 'phase' && m.phase === 'weapon'); await b.next((m) => m.t === 'phase' && m.phase === 'weapon');
  assert.equal(ph.phase, 'weapon'); assert.equal(ph.round, 1); assert.deepEqual(ph.scores, [0, 0]);   // round number and scores are reset
  a.send({ t: 'weapon', k: 'rifle' }); b.send({ t: 'weapon', k: 'rifle' });
  const fight = await a.next((m) => m.t === 'phase' && m.phase === 'fight');
  assert.deepEqual(fight.health, [100, 100]);                                    // health is reset
  a.close(); b.close(); await Promise.all([a.closedP, b.closedP]); await sleep(400);
});

test('14. rematch: a decline, a timeout, or a player leaving closes the match; a late vote is refused', async () => {
  // timeout (REMATCH_MS is 3.5 s here) - only one player voted
  let p = await privatePair();
  let a = await joinMatch(p.hm), b = await joinMatch(p.gm);
  await playToEnd(a, b);
  a.send({ t: 'rematch', accept: true });
  assert.equal((await a.type('rematch_end', 6000)).reason, 'timeout'); assert.equal((await b.type('rematch_end')).reason, 'timeout');
  assert.equal(await a.closedP, 1000); assert.equal(await b.closedP, 1000);
  await sleep(400);

  // the other player leaves during the window
  p = await privatePair();
  a = await joinMatch(p.hm); b = await joinMatch(p.gm);
  await playToEnd(a, b);
  b.send({ t: 'leave' });
  assert.equal((await a.type('rematch_end')).reason, 'left');
  assert.equal(await a.closedP, 1000);
  await sleep(400);

  // a rematch vote while no rematch is open is refused
  p = await privatePair();
  a = await joinMatch(p.hm); b = await joinMatch(p.gm);
  a.send({ t: 'rematch', accept: true });
  assert.equal((await a.type('error')).code, 'no_rematch');
  a.close(); b.close(); await Promise.all([a.closedP, b.closedP]); await sleep(300);
});

test('15. 10-second reconnect grace (2.5 s here): the match is paused, the player returns with the same token and everything is restored', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  await a.type('phase'); await b.type('phase');
  a.send({ t: 'weapon', k: 'sniper' }); b.send({ t: 'weapon', k: 'rifle' });
  const fight = await a.next((m) => m.t === 'phase' && m.phase === 'fight'); await b.next((m) => m.t === 'phase' && m.phase === 'fight');
  a.send({ t: 'state', x: fight.spawns[0].x + 20, y: fight.spawns[0].y, vx: 0, vy: 0, a: 0 });
  a.send({ t: 'fire', seq: 1, x: fight.spawns[0].x + 20, y: fight.spawns[0].y, a: 0 });
  a.send({ t: 'hit', seq: 1, n: 1 });
  const dmg = await a.type('damage');
  assert.equal(dmg.health[1], 55);

  b.ws.terminate();                                                              // network drop (not a "leave")
  const away = await a.type('peer'); assert.equal(away.state, 'away'); assert.equal(away.ms, 2500);
  assert.equal((await stats()).activeMatches >= 1, true);
  await sleep(800);
  // while paused nobody can be hurt
  a.send({ t: 'fire', seq: 2, x: fight.spawns[0].x + 20, y: fight.spawns[0].y, a: 0 });
  assert.equal((await a.type('error')).code, 'paused');

  const b2 = new Client(`${gm.path}?token=${gm.token}`); await b2.opened;           // same secret token comes back
  const ready = await b2.type('ready'); assert.equal(ready.slot, 1);
  const res = await b2.type('resume');
  assert.equal(res.phase, 'fight'); assert.deepEqual(res.health, [100, 55]); assert.deepEqual(res.weapons, ['sniper', 'rifle']); assert.deepEqual(res.scores, [0, 0]);
  assert.equal(res.pos[0].x, fight.spawns[0].x + 20);                                // the other player's position is known
  assert.equal((await a.type('peer')).state, 'back');
  b2.send({ t: 'ping' }); await b2.type('pong');
  await sleep(1200);
  assert.equal((await stats()).activeMatches >= 1, true);                            // still alive well past the original grace start
  a.send({ t: 'fire', seq: 3, x: fight.spawns[0].x + 20, y: fight.spawns[0].y, a: 0 });   // the match is live again
  await a.type('ammo');
  a.close(); b2.close(); await Promise.all([a.closedP, b2.closedP]); await sleep(300);
});

test('16. disconnect timeout: if the player does not come back in time, the remaining player wins; the seat cannot be taken by anyone else', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  await a.type('phase');
  b.ws.terminate();
  assert.equal((await a.type('peer')).state, 'away');
  const stranger = new Client(`${gm.path}?token=${'f'.repeat(32)}`); await stranger.opened;      // somebody else tries to take the seat
  assert.equal((await stranger.type('error')).code, 'badtoken'); assert.equal(await stranger.closedP, 4001);
  const end = await a.type('match_end', 6000);
  assert.equal(end.winner, 0); assert.equal(end.reason, 'opponent_left');
  assert.equal(await a.closedP, 1000);
  await sleep(300);
  const late = new Client(`${gm.path}?token=${gm.token}`); await late.opened;                     // too late: the match is gone
  assert.equal((await late.type('error')).code, 'nomatch');
});

test('17. duplicate connection: the same token connecting twice replaces the older connection', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  await a.type('phase');
  const a2 = new Client(`${hm.path}?token=${hm.token}`); await a2.opened;
  await a2.type('ready'); await a2.type('resume');
  assert.equal(await a.closedP, 4005);                                           // the old connection is closed, nobody forfeits
  a2.send({ t: 'ping' }); await a2.type('pong');
  assert.equal(b.queue.filter((m) => m.t === 'match_end').length, 0);
  a2.send({ t: 'weapon', k: 'rifle' }); b.send({ t: 'weapon', k: 'rifle' });
  await a2.next((m) => m.t === 'phase' && m.phase === 'countdown');
  a2.close(); b.close(); await Promise.all([a2.closedP, b.closedP]); await sleep(300);
});

// (last on purpose: it uses up this address's wrong-code allowance)
test('12. rate limits: too many wrong room codes from one address are blocked', async () => {
  let blocked = null;
  for (let i = 0; i < 30 && !blocked; i++) {
    const err = await expectJoinError(String(1000 + i));
    if (err.code === 'rate') blocked = i;
    else assert.equal(err.code, 'noroom');
  }
  assert.notEqual(blocked, null, 'the guess limit should have been reached');
  assert.ok(blocked <= 12, 'blocked after at most 12 wrong guesses in this test setup');
});
