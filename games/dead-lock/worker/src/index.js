// DEAD LOCK - Worker entry point.
//
// Public routes:
//   GET /health                 plain JSON, handy for checking that the Worker is running
//   GET /debug/...              numbers-only test pages, only when DEBUG_STATS is "true" (never online)
//   GET /ws                     WebSocket -> Lobby (Quick Match and private rooms)
//   GET /match/<id>?token=...   WebSocket -> Match (the game itself; the id and token come from the Lobby's "match" message)
// Everything else is 404. Durable Object internals (/init, /match-ended, /stats) are never reachable from outside.

import { Lobby } from './Lobby.js';
import { Match } from './Match.js';
import { PROTOCOL_VERSION, readConfig } from '../../shared/gamedata.js';

export { Lobby, Match };

const MATCH_PATH = /^\/match\/([a-f0-9]{32})$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cfg = readConfig(env);

    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'dead-lock-multiplayer', protocol: PROTOCOL_VERSION });
    }

    // Numbers-only debug pages: off unless DEBUG_STATS = "true" (local testing only).
    if (url.pathname.startsWith('/debug/')) {
      if (!cfg.debugStats) return new Response('Not found', { status: 404 });
      const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
      if (url.pathname === '/debug/stats') return lobby.fetch('https://lobby/stats');
      if (url.pathname === '/debug/boot') return lobby.fetch('https://lobby/boot');
      const dm = /^\/debug\/match\/([a-f0-9]{32})$/.exec(url.pathname);
      if (dm) return env.MATCH.get(env.MATCH.idFromName(dm[1])).fetch('https://match/stats');
      return new Response('Not found', { status: 404 });
    }

    const isLobby = url.pathname === '/ws';
    const m = MATCH_PATH.exec(url.pathname);
    if (!isLobby && !m) return new Response('Not found', { status: 404 });

    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket connection', { status: 426 });

    // Origin check: browsers always send Origin on WebSocket connections. If ALLOWED_ORIGINS is set, only those sites may connect.
    // (This stops other websites from using your backend from a visitor's browser. It is not a login system.)
    if (cfg.allowedOrigins.length) {
      const origin = request.headers.get('Origin');
      if (origin && !cfg.allowedOrigins.includes(origin)) return new Response('Origin not allowed', { status: 403 });
    }

    // Rebuild the headers so a client can never fake the IP that the Lobby uses for rate limits.
    const headers = new Headers({ Upgrade: 'websocket' });
    headers.set('X-Client-IP', request.headers.get('CF-Connecting-IP') || 'unknown');

    if (isLobby) {
      const stub = env.LOBBY.get(env.LOBBY.idFromName('global'));
      return stub.fetch(new Request('https://lobby/ws', { headers }));
    }
    const stub = env.MATCH.get(env.MATCH.idFromName(m[1]));
    return stub.fetch(new Request(`https://match/ws?token=${encodeURIComponent(url.searchParams.get('token') || '')}`, { headers }));
  }
};
