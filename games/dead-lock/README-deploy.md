# DEAD LOCK - Multiplayer backend (Phase 2 + 2.1 reliability repair)

This folder adds a Cloudflare backend for online 1v1 matches. **Nothing here has been deployed.** It has only been run and tested
on a local computer (Wrangler's local mode). The game files (`index.html`, `css/`, `js/main.js`, assets) were not changed, so the
game does not talk to this backend yet (that is Phase 3). Whether it behaves the same on Cloudflare's real network has **not** been tested.

## What is in this folder

```
DEAD-LOCK/
├── README-deploy.md          this guide
├── shared/gamedata.js        weapon numbers, outfit ids, maps, validators, tunable settings
└── worker/
    ├── wrangler.toml         Cloudflare configuration (no secrets)
    ├── package.json          test and dev commands
    ├── src/index.js          Worker entry: /health, /ws, /match/<id> (and numbers-only /debug/* pages, off by default)
    ├── src/Lobby.js          Quick Match queue, private rooms (4-digit codes), expiry, rate limits   (Durable Object)
    ├── src/Match.js          one running match: sockets, saving, alarms, reconnect, cleanup          (Durable Object)
    ├── src/engine.js         the best-of-3 rules (MatchEngine); plain JavaScript, can be saved and restored
    └── test/                 engine.test.mjs, persistence.test.mjs, e2e.test.mjs, recovery.test.mjs
```

`engine.js` is new in Phase 2.1: the rules moved out of `Match.js` so that `Match.js` can use Cloudflare's `DurableObject` base class
while the rules stay testable in plain Node. The only change to the original engine tests was their import line (`../src/engine.js`).

## 1. Test it on your computer (no Cloudflare account needed)

You need **Node.js 20 or newer** (the "LTS" download from nodejs.org). Open a terminal in `DEAD-LOCK/worker`
(on Windows: open the folder, click the address bar, type `cmd`, press Enter).

1. Install the tools (once): `npm install`
2. Fast rules and save/restore tests (about 1 second): `npm test`
3. Server tests (about 20 seconds; starts the real Worker locally): `npm run test:e2e`
4. Recovery tests (about 2.5 minutes; kills and restarts the local server and waits for idle eviction): `npm run test:recovery`
5. Everything: `npm run test:all`

A good result shows `# fail 0` for each suite. Expected: **24** rules/persistence tests, **13** server tests, **8** recovery tests.

If a port is busy, use other ports: `E2E_PORT=8800 npm run test:e2e` and `E2E_PORT_RECOVERY=8801 npm run test:recovery`
(Windows `cmd`: `set E2E_PORT=8800 && npm run test:e2e`).

The recovery tests use `SIGKILL` on the whole local server process group (macOS / Linux) or `taskkill` (Windows). The Windows path was
not run here. No terminal available? GitHub Codespaces (a browser terminal on the GitHub website) can run the same commands; that was not tried either.

### What the tests cover

| Area | Tests |
|---|---|
| Private room, valid code, invalid and expired codes | server tests 1-4 |
| Quick Match pairing, third player, rejecting extras | server tests 5-6 |
| Disconnect and cleanup | server test 7 |
| Best-of-3 played over WebSockets | server test 8 + rules tests |
| Validation, rate limits, anti-cheat | server tests 9-12 + rules tests |
| Engine saved to JSON and restored after every single step gives identical results | `persistence.test.mjs` (9 tests) |
| Server killed mid-match, restarted, both players reconnect and finish with the right round, score, health, ammo | recovery R1 |
| Restart before anybody connected; "room full" record and tokens survive | recovery R2 |
| After a restart a missing player forfeits after the grace period; nobody returning ends the match | recovery R3, R4 |
| Idle eviction: queue and private room survive; expiry alarms still fire | recovery R5, R6 |
| Idle eviction mid-fight: health and score survive; weapon-select timer still fires | recovery R7, R8 |

## 2. How reliability works (Phase 2.1)

A Durable Object can disappear from memory at any time: when it is idle ("hibernation"), when Cloudflare moves it, when new code is
rolled out, or after a crash. Normal JavaScript variables and `setTimeout` timers do not survive that. Phase 2 kept everything in
memory, so an eviction would have reset a match or lost the queue. Phase 2.1 follows Cloudflare's current guidance
(Hibernation WebSocket API, Durable Object storage, alarms):

| Problem in Phase 2 | Repair |
|---|---|
| Sockets accepted with `server.accept()` (cannot hibernate, dropped on forced code updates) | `ctx.acceptWebSocket()` with handler methods `webSocketMessage / webSocketClose / webSocketError`; sockets stay connected while the object sleeps |
| Match state only in memory (health, scores, round, phase, tokens) | Saved in Durable Object storage after every accepted change except plain position updates (see "Writes" below); loaded in the constructor before any event is handled |
| Lobby queue and rooms only in memory | Each socket carries a small attachment (id, ip, state, profile, room code, deadline). The constructor rebuilds queue, rooms and per-IP socket counts from the still-connected sockets |
| "Room is full" and running-match records only in memory | Stored as `full:<code>` and `match:<id>` with an expiry; loaded on wake-up |
| `setTimeout` for room expiry, queue wait, first-message deadline, join timeout, phase timers | No timers at all. Deadlines are stored and **one alarm** per object is always set to the earliest; `alarm()` does whatever is due |
| Cleanup could be lost half way | `finished` flag is saved first; the alarm retries cleanup (including telling the Lobby) a few times; everything is erased at the end |
| Unread reply bodies of calls between the two objects kept the other object awake (found by the recovery tests) | Replies are always read |

What is stored where:

| Where | What | Lifetime |
|---|---|---|
| Match storage `init` | players' details, secret tokens, map, room code | until the match ends |
| Match storage `eng` | full engine snapshot: phase, round, scores, health, ammo, reload, weapons, deadlines, recent shots | until the match ends |
| Match storage `meta` | join / max-lifetime deadlines, which players are absent, finished flag | until the match ends |
| Socket attachment (Match) | `{ slot }` (seat 0 or 1) | while the socket is open |
| Socket attachment (Lobby) | id, ip, state, profile, room code, deadline | while the socket is open |
| Lobby storage `match:<id>`, `full:<code>` | running match, room code that became a match | until the match ends (or expiry as a safety net) |
| **Memory only** (lost on wake-up) | per-IP connection counters and wrong-code counters, message rate-limit buckets, violation counters | fine to lose: they restart from zero |

### What happens in each situation

* **Hibernation / eviction (sockets stay connected):** everything above is restored automatically. Players notice nothing.
* **Hard restart (crash, forced code update, local server killed):** all WebSockets are dropped by the platform; nothing can prevent that.
  * Running matches **are kept**. Each player can reconnect to `/match/<id>?token=<same token>` within `RECONNECT_GRACE_MS`
    (default **10 s**). They receive `ready`, then a new **`resume`** message with phase, round, scores, health, weapons, ammo and time left.
    Fight timers keep running in real time while players are away (no pausing).
  * After the grace period an absent player loses by forfeit; if both are absent the match ends by score and is erased.
  * Quick Match waiters and hosts of waiting rooms are **not** kept: their sockets are gone and a room has no owner any more, so those
    players must search / create again. Their codes disappear. This is by design.
* **Connection drop** (network loss, closed laptop): the match is **paused** (clocks stop, nobody can be hurt) and the other player is told `peer away`. The same player may reconnect with the same token within `RECONNECT_GRACE_MS` (default 10 s); health, weapon, ammo, position and score are restored (`resume`). If the time runs out the remaining player wins. A second connection with the same token replaces the first (close code 4005).
* **Leaving on purpose** (`leave` message / MENU button): the other player wins immediately.
* **Rematch**: after a normal finish both players stay connected for `REMATCH_MS` (default 20 s). Both send `{t:'rematch',accept:true}` -> a completely fresh best-of-3 starts. A decline, a timeout or a player leaving closes the match (`rematch_end`).
  Reconnection is only for server-side restarts, not for flaky networks.
* After a restore the first position and first shot of each player are accepted as the new reference (their saved position may be stale),
  then the normal anti-cheat checks apply again.

### Writes (cost note)

Every accepted shot, hit, reload, weapon choice and phase change saves the engine (one small JSON value, about 1-2 KB) so that a crash
cannot undo something a player already saw. Position updates (about 30 per second) are **not** saved. A busy match can therefore write
a few hundred to a thousand storage rows. Cloudflare plans, limits and prices change: check the current Durable Objects pricing before relying
on the free plan.

## 3. Protocol

The Phase 2 messages are unchanged. **One message was added:** `resume` (server to client, only after a reconnect to a match that was already running).

1. The game opens `wss://<your-worker>/ws` and sends ONE request: `{ "t": "find" | "create" | "join", "name", "gender", "skin", "look", "code"? }`.
2. Replies: `{ t:"room", code }`, then `{ t:"match", map, host, room, opponent, matchId, token, slot, path }` when two players are paired, or
   `{ t:"error", code }` (`invalid`, `noroom`, `full`, `rate`, `expired`, `busy`, `timeout`, `bad_profile`, `bad_message`...).
3. The lobby socket then closes. The game opens a second socket to `wss://<your-worker><path>?token=<token>` (this differs from the current
   single-socket `wsService`; Phase 3 will make that small change). Keep the `matchId`, `token` and `path` in memory: they are needed to reconnect after a server restart.
4. **Send a message right after connecting** (for example `{t:"ping"}` after `ready`). A real game sends weapon / position messages immediately anyway.
   In local `wrangler dev`, a hibernating socket that has never sent anything is closed about 30 seconds late by the server (reproduced with a minimal
   scratch Durable Object that uses only the documented API). It was not checked whether real Cloudflare behaves the same.
5. Client to match: `weapon {k, how}`, `state {x,y,vx,vy,a,g}`, `fire {seq,x,y,a}`, `hit {seq,n}`, `reload`, `ping`, `leave`.
   Server to client: `ready`, `resume`, `phase` (weapon / countdown / fight), `weapon_ok`, `opp`, `fire`, `ammo`, `reload`, `damage`,
   `round_end`, `match_end`, `left`, `error`, `pong`.

## 4. Match rules enforced by the server (unchanged)

- Exactly two players per match; a third connection is refused (private room: `full`; match seat: close code 4009).
- Best of 3, first to 2 round wins. Each round: weapon selection (15 s, pistol if nobody picks), 3 s countdown, fight (90 s limit), short pause.
  Round timeout: more health wins; equal health is a drawn round. At most 5 rounds, then the higher score wins.
- Health starts at 100 every round. Damage, ammo, reload, fire rate, health, scores and round results exist only on the server.
- Cleanup: a room nobody joins expires (default 5 min); a match nobody connects to is removed after 20 s; every match has a maximum lifetime
  (default 20 min); finished matches erase their storage and tell the Lobby.

## 5. Limits you should know about (honest list)

- **Not tested on Cloudflare itself.** Everything was run with Wrangler's local runtime. Eviction timing (about 10-20 s of silence locally) and
  close handling may differ online. The local runtime has the late-close behaviour described in section 3.
- **No wall check.** The server does not know the platform layout (it lives in `main.js`). It checks that a shot is legal (weapon, ammo, fire rate,
  range, aim direction, recency) but not whether a wall was in the way. Hits are claimed by the shooter and verified, not simulated.
- **Rocket launcher, skins and level unlocks** live in the player's browser and cannot be verified. Online matches allow pistol, rifle, shotgun, sniper only.
- **Weapon numbers are copied** into `shared/gamedata.js`; change both places if you rebalance in `main.js`.
- Rate limits count by IP address (Cloudflare's `CF-Connecting-IP`), and their counters reset when an object is rebuilt.
- Up to the last unsaved position update can be lost in a crash (positions are not saved); everything that changes health, ammo, score or phase is saved before the player is told.
- No accounts, no login, no profanity filter, no chat. Names: letters, numbers, space, `_`, `-` (3-12 characters).
- Not tested: real network lag, many simultaneous players, Windows `taskkill` path of the recovery tests, deployed behaviour.

## 6. Settings (`worker/wrangler.toml` -> `[vars]`)

No secrets exist. Important plain settings:

| Setting | Default | Meaning |
|---|---|---|
| `ALLOWED_ORIGINS` | empty (any site) | **Set this before going live**, e.g. `https://your-game.pages.dev` (comma separated) |
| `DEBUG_STATS` | `"false"` | keep `false` online; the tests switch it on locally to read numbers-only debug pages |
| `RECONNECT_GRACE_MS` | 10000 | how long a player whose connection dropped may take to come back |
| `REMATCH_MS` | 20000 | how long both players have to agree to a rematch |
| `ROOM_TTL_MS` | 300000 | how long a private room waits for a guest |
| `QUICK_MATCH_WAIT_MS` | 120000 | longest Quick Match wait |
| `WRONG_CODES_PER_MIN` | 8 | wrong room-code guesses per IP per minute |
| `STRIKE_LIMIT` | 25 | violations before a player is removed from a match |

All other timing and limit settings are listed in `readConfig` in `shared/gamedata.js`.

## 7. Deploying later (NOT done - only when you are ready)

1. Create a free Cloudflare account and run `npx wrangler login` in `worker/` (opens the browser to log in).
2. Set `ALLOWED_ORIGINS` in `wrangler.toml` to your game's address.
3. Run `npm run deploy`. Wrangler prints your Worker address (`https://dead-lock-multiplayer.<you>.workers.dev`).
4. Check `https://<that address>/health`. Only after that works, and after Phase 3 connects the game, is online play real.

Durable Objects use `[[migrations]]` with `new_sqlite_classes` (SQLite-backed storage, supported by current Wrangler 4). Cloudflare's docs also
describe a newer `[exports]` form; with Wrangler 4.169.0 it printed configuration warnings, so this delivery keeps the migrations form, which ran
without warnings. Moving the classes to `extends DurableObject` in Phase 2.1 needs **no** new migration. If you later add or rename Durable Object
classes, add a NEW `[[migrations]]` block with a new `tag`; never edit the `v1` block after deploying. `compatibility_date` is `2025-09-01`;
`close()` is called explicitly in the close handlers, which is correct with that date (newer dates can auto-reply).
