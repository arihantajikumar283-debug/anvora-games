// Recovery tests: what happens when the Durable Objects lose their memory.
// They use the REAL Worker running locally (`wrangler dev`) and real WebSockets. Nothing is mocked.
//
//   HARD RESTART  The whole local server process is killed with SIGKILL (like a crash or a forced code update) and started again on
//                 the SAME storage folder. All sockets die; only what was written to Durable Object storage can survive.
//   HIBERNATION   The server keeps running and the players stay connected, but nobody sends anything for ~12 seconds, so the
//                 runtime removes the Durable Object from memory ("evicts" it). The next event rebuilds it from scratch.
//                 The tests prove an eviction really happened by comparing a random "boot id" that is created every time a
//                 Durable Object is rebuilt in memory (debug pages only).
//
// Run with:  npm run test:recovery      (about 2 minutes: the server is started several times and the tests wait for idle eviction)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT_RECOVERY || 8798);
const BASE = `127.0.0.1:${PORT}`;
const IDLE_MS = 22000;                                    // the local runtime evicts a silent Durable Object after roughly 10-20 s

const BASE_VARS = {
  DEBUG_STATS: 'true', ROOM_TTL_MS: '300000', QUICK_MATCH_WAIT_MS: '300000', MATCH_JOIN_TIMEOUT_MS: '300000', MATCH_MAX_MS: '900000',
  WEAPON_SELECT_MS: '24000', WEAPON_GRACE_MS: '0', COUNTDOWN_MS: '300', ROUND_END_PAUSE_MS: '300', ROUND_TIME_MS: '240000',
  RECONNECT_GRACE_MS: '90000', CONNECTS_PER_MIN_PER_IP: '5000', WRONG_CODES_PER_MIN: '100'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alice = { name: 'Alice', gender: 'female', skin: 'default' };
const bob = { name: 'Bob', gender: 'male', skin: 'inferno' };

let server = null, stateDir, serverLog = '';
const openClients = new Set();

// ---- server control ----------------------------------------------------------------------------------------------------------
function startServer(extraVars = {}) {
  const args = [path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', stateDir];
  for (const [k, v] of Object.entries({ ...BASE_VARS, ...extraVars })) args.push('--var', `${k}:${v}`);
  serverLog = '';
  const proc = spawn(process.execPath, args, { cwd: ROOT, detached: process.platform !== 'win32', env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' } });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('wrangler dev did not start in 90 s. Log:\n' + serverLog)), 90000);
    const onData = (d) => { serverLog += d.toString(); if (serverLog.includes('Ready on')) { clearTimeout(t); server = proc; resolve(); } };
    proc.stdout.on('data', onData); proc.stderr.on('data', onData);
    proc.on('exit', (c) => { if (server === proc) return; clearTimeout(t); reject(new Error('wrangler dev exited early (' + c + '). Log:\n' + serverLog)); });
  });
}

// SIGKILL on the whole process group: no goodbye, no flushing - the closest thing to a crash that a test can do.
async function killHard() {
  const proc = server; server = null;
  if (!proc) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F']);
  else { try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* already gone */ } }
  await sleep(1500);                                        // let the operating system release the port and the files
}

async function restart(extraVars = {}) { await killHard(); await startServer(extraVars); }

before(async () => { stateDir = mkdtempSync(path.join(tmpdir(), 'deadlock-recovery-')); await startServer(); });
after(async () => {
  for (const c of openClients) { try { c.ws.terminate(); } catch { /* ignore */ } }
  await killHard();
  try { rmSync(stateDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

// ---- small WebSocket client ----------------------------------------------------------------------------------------------------
class Client {
  constructor(p) {
    this.queue = []; this.waiters = []; this.closed = null; openClients.add(this);
    this.ws = new WebSocket(`ws://${BASE}${p}`);
    this.opened = new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    this.closedP = new Promise((res) => { this.onClosed = res; });
    this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); const w = this.waiters.findIndex((x) => x.pred(m)); if (w >= 0) { const [x] = this.waiters.splice(w, 1); x.res(m); } else this.queue.push(m); });
    this.ws.on('close', (code) => { this.closed = code; this.onClosed(code); });
    this.ws.on('error', () => { /* ends in 'close' */ });
  }
  send(o) { this.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); }
  next(pred = () => true, ms = 8000, label = 'message') {
    const i = this.queue.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0]);
    return new Promise((res, rej) => {
      const w = { pred, res: (m) => { clearTimeout(t); res(m); } };
      const t = setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); rej(new Error(`timed out waiting for ${label}`)); }, ms);
      this.waiters.push(w);
    });
  }
  type(t, ms) { return this.next((m) => m.t === t, ms, `"${t}"`); }
  phase(name, ms) { return this.next((m) => m.t === 'phase' && m.phase === name, ms, `phase ${name}`); }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function lobby(first) { const c = new Client('/ws'); await c.opened; if (first) c.send(first); return c; }
const getJson = async (p) => (await fetch(`http://${BASE}${p}`)).json();
const stats = () => getJson('/debug/stats');
const matchInfo = (id) => getJson(`/debug/match/${id}`);

async function privatePair() {
  const h = await lobby({ t: 'create', ...alice });
  const room = await h.type('room');
  const g = await lobby({ t: 'join', code: room.code, ...bob });
  const [hm, gm] = await Promise.all([h.type('match'), g.type('match')]);
  return { hm, gm, code: room.code };
}

// Connects to a match. A real game client sends messages straight away (the local runtime closes silent hibernating sockets late), so ping once.
async function joinMatch(match, { resume = false } = {}) {
  const c = new Client(`${match.path}?token=${match.token}`);
  await c.opened;
  c.ready = await c.type('ready');
  c.send({ t: 'ping' }); await c.type('pong');
  if (resume) c.resume = await c.type('resume');
  return c;
}

async function expectJoinError(code) {
  const c = await lobby({ t: 'join', code, ...bob });
  const err = await c.type('error'); await c.closedP; return err;
}

// Both players choose weapons (seat 0 sniper, seat 1 pistol) and the round starts. Returns the "fight" message.
async function startRound(a, b, ms = 8000) {
  await a.phase('weapon', ms); await b.phase('weapon', ms);
  a.send({ t: 'weapon', k: 'sniper', how: 'confirm' }); b.send({ t: 'weapon', k: 'pistol', how: 'confirm' });
  const fight = await a.phase('fight', ms); await b.phase('fight', ms);
  return fight;
}

// Seat 0 fires one real sniper shot at seat 1 and claims the hit. Returns the server's "damage" message.
async function shoot(a, spawn, seq) {
  a.send({ t: 'fire', seq, x: spawn.x, y: spawn.y, a: 0 });
  a.send({ t: 'hit', seq, n: 1 });
  return a.type('damage');
}

// ---- tests -----------------------------------------------------------------------------------------------------------------------
test('R1. HARD RESTART in the middle of a match: round, scores, health, weapons and ammo survive; both players reconnect and finish', async () => {
  const { hm, gm, code } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);

  const f1 = await startRound(a, b);                                       // round 1: seat 0 wins with three sniper hits
  for (let i = 1; i <= 3; i++) { await shoot(a, f1.spawns[0], i); if (i < 3) await sleep(1200); }
  const end1 = await a.type('round_end'); await b.type('round_end');
  assert.deepEqual(end1.scores, [1, 0]);

  const f2 = await startRound(a, b);                                       // round 2: one hit, then the server dies
  const d = await shoot(a, f2.spawns[0], 1);
  assert.deepEqual(d.health, [100, 55]);                                   // the player saw this, so it must already be saved
  assert.equal((await stats()).activeMatches, 1);

  await restart();                                                         // ---- crash ----
  await a.closedP; await b.closedP;                                        // the sockets are gone

  const st = await stats();                                                // the Lobby remembers the running match and the room code
  assert.equal(st.activeMatches, 1); assert.equal(st.fullRooms, 1);
  assert.equal((await expectJoinError(code)).code, 'full');

  const info = await matchInfo(hm.matchId);                                // the Match rebuilt itself from storage
  assert.equal(info.exists, true); assert.equal(info.started, true); assert.equal(info.finished, false);
  assert.equal(info.phase, 'fight'); assert.equal(info.round, 2);
  assert.deepEqual(info.scores, [1, 0]); assert.deepEqual(info.health, [100, 55]);
  assert.deepEqual(info.live, [false, false]);
  assert.ok(info.absent[0] && info.absent[1], 'both players are marked as absent until they reconnect');

  const wrong = new Client(`${hm.path}?token=${'f'.repeat(32)}`); await wrong.opened;   // strangers are still refused
  assert.equal((await wrong.type('error')).code, 'badtoken');

  const a2 = await joinMatch(hm, { resume: true }), b2 = await joinMatch(gm, { resume: true });   // reconnect with the same tokens
  for (const [c, slot] of [[a2, 0], [b2, 1]]) {
    assert.equal(c.ready.slot, slot); assert.equal(c.resume.slot, slot);
    assert.equal(c.resume.phase, 'fight'); assert.equal(c.resume.round, 2);
    assert.deepEqual(c.resume.scores, [1, 0]); assert.deepEqual(c.resume.health, [100, 55]);
    assert.deepEqual(c.resume.weapons, ['sniper', 'pistol']); assert.deepEqual(c.resume.mag, [3, 12]);   // sniper fired once, pistol never
    assert.ok(c.resume.ms > 0);
  }
  assert.deepEqual((await matchInfo(hm.matchId)).absent, [null, null]);

  // The match carries on from exactly where it was: two more sniper hits finish round 2 and the match.
  await sleep(1200);
  const d2 = await shoot(a2, f2.spawns[0], 2);
  assert.deepEqual(d2.health, [100, 10]);
  await sleep(1200);
  const d3 = await shoot(a2, f2.spawns[0], 3);
  assert.deepEqual(d3.health, [100, 0]);
  const end2 = await a2.type('round_end'); assert.deepEqual(end2.scores, [2, 0]);
  const fin = await a2.type('match_end'), finB = await b2.type('match_end');
  assert.deepEqual(fin, finB); assert.equal(fin.winner, 0); assert.deepEqual(fin.scores, [2, 0]); assert.equal(fin.reason, 'complete');
  await a2.type('rematch_open'); await b2.type('rematch_open');           // the rematch window opens; declining closes the match and erases everything
  b2.send({ t: 'rematch', accept: false });
  assert.equal((await a2.type('rematch_end')).reason, 'declined');
  assert.equal(await a2.closedP, 1000); assert.equal(await b2.closedP, 1000);
  await sleep(500);
  const after = await stats();
  assert.equal(after.activeMatches, 0); assert.equal(after.fullRooms, 0);
  assert.equal((await matchInfo(hm.matchId)).exists, false);               // everything erased
});

test('R2. HARD RESTART before anybody has connected to the match: tokens and the "room is full" record survive', async () => {
  const { hm, gm, code } = await privatePair();                            // paired, nobody has opened the match sockets yet
  await restart();
  const st = await stats();
  assert.equal(st.activeMatches, 1); assert.equal(st.fullRooms, 1);
  assert.equal((await expectJoinError(code)).code, 'full');                // a third player is still turned away
  const a = await joinMatch(hm), b = await joinMatch(gm);                  // the original tokens still work
  assert.equal(a.ready.slot, 0); assert.equal(b.ready.slot, 1);
  assert.equal((await a.phase('weapon')).round, 1);                        // the match starts normally (no "resume": nothing had started)
  assert.equal(a.queue.filter((m) => m.t === 'resume').length, 0);
  a.send({ t: 'leave' });                                                  // leaving on purpose forfeits at once
  assert.equal((await b.type('match_end')).reason, 'opponent_left');
  await b.closedP; await sleep(400);
  assert.equal((await stats()).activeMatches, 0);
});

test('R3. HARD RESTART: a player who never comes back loses by forfeit after the reconnect grace, and everything is cleaned up', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  await startRound(a, b);
  await restart({ RECONNECT_GRACE_MS: '4000' });                           // short grace period for this test
  const b2 = await joinMatch(gm, { resume: true });                        // only seat 1 comes back
  assert.equal(b2.resume.phase, 'fight');
  const t0 = Date.now();
  assert.equal((await b2.type('left', 15000)).t, 'left');
  const end = await b2.type('match_end', 5000);
  assert.equal(end.winner, 1); assert.equal(end.reason, 'opponent_left');
  assert.ok(Date.now() - t0 >= 2500, 'the forfeit must wait for the grace period, not happen at once');
  assert.equal(await b2.closedP, 1000);
  await sleep(500);
  assert.equal((await stats()).activeMatches, 0);
  assert.equal((await matchInfo(hm.matchId)).exists, false);
  const late = new Client(`${hm.path}?token=${hm.token}`); await late.opened;
  assert.equal((await late.type('error')).code, 'nomatch');
});

test('R4. HARD RESTART: when NOBODY returns, the match ends by itself (the stored alarm is still honoured)', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  await startRound(a, b);
  await restart({ RECONNECT_GRACE_MS: '3000' });
  await matchInfo(hm.matchId);                                             // wakes the Match so it notices that both players are missing
  await sleep(5500);
  const info = await matchInfo(hm.matchId);
  assert.equal(info.exists, false);                                        // abandoned match erased
  assert.equal((await stats()).activeMatches, 0);
});

test('R5. HIBERNATION: Quick Match queue and a private room survive the Lobby being evicted from memory', async () => {
  await restart();                                                         // clean server
  const q1 = await lobby({ t: 'find', ...alice });
  const host = await lobby({ t: 'create', ...bob });
  const room = await host.type('room');
  await sleep(300);
  const boot1 = (await getJson('/debug/boot')).boot;
  await sleep(IDLE_MS);                                                    // nobody sends anything: the Lobby is evicted
  const after = await getJson('/debug/boot');
  assert.notEqual(after.boot, boot1, 'the Lobby must have been rebuilt in memory (eviction observed)');
  assert.equal(after.queued, 1); assert.equal(after.openRooms, 1); assert.equal(after.sockets, 2);   // rebuilt from the sockets' attachments
  const q2 = await lobby({ t: 'find', name: 'Cara', gender: 'female' });   // pairs with the player who waited through the eviction
  const [m1, m2] = await Promise.all([q1.type('match'), q2.type('match')]);
  assert.equal(m1.matchId, m2.matchId); assert.equal(m1.opponent.name, 'Cara'); assert.equal(m2.opponent.name, 'Alice');
  const g = await lobby({ t: 'join', code: room.code, name: 'Dave', gender: 'male' });                // the room is still joinable
  const [hm, gm] = await Promise.all([host.type('match'), g.type('match')]);
  assert.equal(hm.matchId, gm.matchId); assert.equal(hm.room, room.code); assert.equal(gm.opponent.name, 'Bob');
});

test('R6. HIBERNATION: room expiry and the first-message deadline still fire after the Lobby was evicted (alarm-driven)', async () => {
  await restart({ ROOM_TTL_MS: '30000', HELLO_TIMEOUT_MS: '28000' });         // longer than the ~10-20 s the local runtime needs to evict a silent object
  const host = await lobby({ t: 'create', ...alice });
  const { code } = await host.type('room');
  const silent = await lobby();                                            // never sends its first message
  const boot1 = (await getJson('/debug/boot')).boot;
  const err = await host.type('error', 45000);                             // expiry arrives although the Lobby slept in between
  assert.equal(err.code, 'expired'); assert.equal(await host.closedP, 4010);
  assert.equal((await silent.type('error')).code, 'timeout');            // the silent connection was dropped at its own deadline
  const info = await getJson('/debug/boot');
  assert.notEqual(info.boot, boot1, 'the Lobby must have been evicted and woken by the alarm');
  assert.equal(info.openRooms, 0); assert.equal(info.sockets, 0);
  assert.equal((await expectJoinError(code)).code, 'noroom');
});

test('R7. HIBERNATION: a running match keeps its health and score through an eviction and finishes normally', async () => {
  await restart();
  const base = (await stats()).activeMatches;                              // earlier tests may have left unjoined matches in storage
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);
  const f1 = await startRound(a, b);
  assert.deepEqual((await shoot(a, f1.spawns[0], 1)).health, [100, 55]);
  const boot1 = (await matchInfo(hm.matchId)).boot;
  await sleep(IDLE_MS);                                                    // mid-fight silence: the Match is evicted
  const info = await matchInfo(hm.matchId);
  assert.notEqual(info.boot, boot1, 'the Match must have been rebuilt in memory (eviction observed)');
  assert.deepEqual(info.health, [100, 55]); assert.equal(info.phase, 'fight'); assert.deepEqual(info.live, [true, true]);   // sockets stayed connected
  await sleep(1200); assert.deepEqual((await shoot(a, f1.spawns[0], 2)).health, [100, 10]);
  await sleep(1200); await shoot(a, f1.spawns[0], 3);
  assert.deepEqual((await a.type('round_end')).scores, [1, 0]); await b.type('round_end');

  const f2 = await startRound(a, b);
  for (let i = 1; i <= 3; i++) { await shoot(a, f2.spawns[0], i); if (i < 3) await sleep(1200); }
  const fin = await a.type('match_end');
  assert.equal(fin.winner, 0); assert.deepEqual(fin.scores, [2, 0]);
  await a.type('rematch_open'); await b.type('rematch_open');
  a.send({ t: 'rematch', accept: false });
  assert.equal(await a.closedP, 1000); assert.equal(await b.closedP, 1000);
  await sleep(400);
  assert.equal((await stats()).activeMatches, base);                       // this match is gone again
});

test('R8. HIBERNATION: the weapon-selection timer is an alarm, so it fires even though the Match was evicted in between', async () => {
  const { hm, gm } = await privatePair();
  const a = await joinMatch(hm), b = await joinMatch(gm);                  // weapon selection lasts 24 s; nobody chooses anything
  const boot1 = (await matchInfo(hm.matchId)).boot;
  const cd = await a.phase('countdown', 40000);                            // arrives at ~24 s, after the eviction
  assert.deepEqual(cd.weapons, ['pistol', 'pistol']);                      // the default weapon was assigned
  await b.phase('countdown', 3000);
  const fight = await a.phase('fight', 5000);
  assert.equal(fight.round, 1);
  assert.notEqual((await matchInfo(hm.matchId)).boot, boot1, 'the Match must have been rebuilt by the alarm');
  a.send({ t: 'leave' });
  assert.equal((await b.type('match_end')).reason, 'opponent_left');
});
