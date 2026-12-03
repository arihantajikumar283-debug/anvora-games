# DEAD LOCK online — test report (what was actually run)

Environment: Linux sandbox, headless Chromium (Playwright), local `wrangler dev` (Cloudflare workerd runtime). Two separate browser contexts = two separate players.
NOT deployed to real Cloudflare. NOT tested on real phones/tablets. Real sound files not available in the sandbox. Browser tests used Phaser's CANVAS renderer
(software WebGL headless is too slow); the shipped game still uses AUTO (WebGL).

## Server (automated)
| Suite | Result |
|---|---|
| `npm test` (engine/persistence unit, incl. new pause + rematch reset + serialize) | 27 / 27 pass |
| `npm run test:e2e` (real Worker, incl. new: rematch accept, decline, timeout, leave, no-rematch refusal, grace reconnect, disconnect timeout, duplicate connection, third player) | 18 / 18 pass |
| `npm run test:recovery` (hard restart / hibernation) | 8 / 8 pass |

## Two-browser tests against the local Worker
| Test | Result |
|---|---|
| Quick Match (2 players) -> same map, weapon select, fight | PASS |
| Rocket Launcher hidden online (4 cards) | PASS |
| Private room: create (4-digit code) / join | PASS |
| Too-short code, unknown code rejected with message | PASS |
| Third player on a full room rejected ("ROOM IS ALREADY FULL") | PASS |
| Movement + jump synchronised | PASS (positions matched; jump seen mid-flight) |
| Shooting -> server hit -> damage 45/45/10 -> round end, health and scores equal on both screens | PASS (Bunker map; Neon/Desert have cover on the line of fire) |
| Best-of-3 (round 2 weapon screen automatic, scores 1:0, 2:0, final screen) | PASS |
| Rematch: A waits / B sees "wants a rematch"; both accept -> fresh 0:0, MATCH 1, health 100 | PASS |
| Rematch declined by leaving: other player sees "<name> LEFT", no rematch | PASS |
| 10 s reconnect: both overlays shown, same match resumes, health 55 kept, next shot damages | PASS (drop simulated inside the page) |
| Disconnect timeout: stayed player wins "YOU WIN BY FORFEIT" after ~10.3 s; dropped player sees "CONNECTION LOST" after ~11.9 s | PASS |
| Player vs Robot (desktop + phone-size viewport): map screen, 5 weapon cards incl. rocket, bot moves, no MP flags | PASS |
| Browser console errors in all runs | none |

## Not verified / remaining limitations
- Real Cloudflare deployment, real internet latency, hit tolerance under real lag (server tolerances may need tuning: `hitRadius`, `hitWindowExtraMs`).
- Real touch devices; mobile control code was not changed (verified by diff), only the Robot flow was run in a phone-size viewport.
- Intentional MENU press during a live fight, and a page refresh mid-match (token is memory-only, so a refresh forfeits after 10 s).
- A real network failure (tests simulate the drop by closing the socket and reporting code 1006).
- Rematch timeout/expiry shown in the browser (covered only by the server e2e test).
