# DEAD LOCK online — beginner deployment guide

Nothing is deployed by this package. You do each step yourself. There are TWO separate parts:

| Part | What it is | Where it lives |
|---|---|---|
| **Game (frontend)** | `index.html`, `css/`, `js/`, `assets/`, `shared/` | Cloudflare Pages (static site) — or any static host |
| **Server (backend)** | the `worker/` folder (Cloudflare Worker + Durable Objects) | Cloudflare Workers, deployed with `wrangler` |

GitHub only stores the code. Pushing to GitHub does **not** deploy the Worker; the Worker is deployed with `npx wrangler deploy`.

## A. Deploy the server (Worker)
1. Install Node.js 20+ from nodejs.org. Create a free Cloudflare account.
2. Open a terminal in the `worker` folder: `cd worker`
3. `npm install`
4. `npm test` and `npm run test:e2e` (optional, should all pass).
5. `npx wrangler login` (a browser window opens; allow access).
6. (Recommended after you know your game address) open `wrangler.toml` and set
   `ALLOWED_ORIGINS = "https://YOUR-GAME-ADDRESS"` (comma-separate several; no trailing slash). Empty means every website may connect.
7. `npx wrangler deploy`
8. Wrangler prints an address like `https://dead-lock-multiplayer.YOURNAME.workers.dev`. Open `<that address>/health` in a browser: you must see `{"ok":true,...}`.
9. Your WebSocket address is the same with `wss://` instead of `https://`:
   `wss://dead-lock-multiplayer.YOURNAME.workers.dev`

## B. Point the game at the server
Open `js/config.js` and set:
```js
window.BULLETRIFT_MATCH_URL = 'wss://dead-lock-multiplayer.YOURNAME.workers.dev';
```
That is the only edit. (No secrets are in the game files.) Keep `wss://` — a page on https cannot use `ws://`.

## C. Put the code on GitHub
1. Create an empty repository on github.com.
2. In the project folder: `git init`, `git add .`, `git commit -m "DEAD LOCK online"`,
   `git branch -M main`, `git remote add origin https://github.com/YOU/REPO.git`, `git push -u origin main`.
   (`worker/.gitignore` already excludes `node_modules`.)

## D. Host the game on Cloudflare Pages
1. Cloudflare dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git -> pick the repository.
2. Framework preset: **None**. Build command: *(empty)*. Build output directory: `/` (the repository root).
3. Deploy. Your game address is `https://YOUR-PROJECT.pages.dev`. Put it into `ALLOWED_ORIGINS` (step A6) and run `npx wrangler deploy` again.
4. Every `git push` updates the game; the Worker only changes when you run `npx wrangler deploy` again.

## E. Test with a friend
Open the game address on two devices -> MULTIPLAYER -> QUICK MATCH, or CREATE ROOM (4-digit code) and JOIN ROOM on the other device.

## Local test (no deploy)
Terminal 1: `cd worker && npx wrangler dev --port 8787`. Terminal 2: serve the game folder (`python3 -m http.server 8000`) and open `http://localhost:8000`.
On localhost the game automatically uses `ws://localhost:8787`.

## Rules of the online game
Server decides health, damage, hits, rounds, scores. Best of 3 (a drawn round is replayed, at most 5 rounds). Rocket Launcher is not available online.
Connection drop: 10 s to come back, then the other player wins. Leaving on purpose = immediate loss. After a match both can press REMATCH within 20 s.
