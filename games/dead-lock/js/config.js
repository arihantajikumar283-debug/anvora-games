// DEAD LOCK online multiplayer configuration (the ONLY file you edit after deploying the Cloudflare Worker).
// Put the address of your deployed Worker here. Use wss:// (not ws://) because your game page is served over https.
//   example:  window.BULLETRIFT_MATCH_URL = 'wss://dead-lock-server.YOUR-NAME.workers.dev';
// Leave '' to keep Play vs Robot only (online buttons then say "not connected yet").
// (When the game is opened from localhost it automatically tries ws://localhost:8787 = `npx wrangler dev`, for local testing.)
window.BULLETRIFT_MATCH_URL = 'wss://dead-lock-multiplayer.arihantajikumar283.workers.dev';
