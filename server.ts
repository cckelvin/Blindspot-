import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  checkAuthRateLimit,
  createPersistentSession,
  hashPassword,
  isTrustedMutationRequest,
  requireAuth,
  revokeSessionFromHeaders,
  validateEmailOptional,
  validatePassword,
  validateUsername,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  ensureDatabaseSchema,
  getTursoClient,
  isTursoConfigured,
  listDbOnlineRooms,
  toPublicProfile,
} from './server/db.ts';
import { attachMultiplayerServer, listPublicRooms } from './server/multiplayer.ts';
import { listActivePublicRtcRooms } from './server/rtcRooms.ts';
import rtcHandler from './api/rtc.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  // Health & DB readiness status
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      tursoConfigured: isTursoConfigured(),
      onlineRooms: listPublicRooms().length,
    });
  });

  // Public list of active multiplayer rooms (merges live WS rooms + Turso RTC rooms)
  app.get('/api/rooms', async (_req, res) => {
    const live = listPublicRooms();
    const seen = new Set(live.map((r) => r.code));
    try {
      const dbRooms = await listActivePublicRtcRooms();
      for (const r of dbRooms) {
        if (!seen.has(r.code)) live.push(r);
      }
    } catch {
      const dbRooms = await listDbOnlineRooms();
      for (const r of dbRooms) {
        if (!seen.has(r.code)) live.push(r);
      }
    }
    res.json({ rooms: live });
  });

  // Unified WebRTC signaling & room state endpoint (mirrors Vercel serverless /api/rtc)
  app.all('/api/rtc', (req, res) => {
    void rtcHandler(req, res);
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (!isTrustedMutationRequest(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    await revokeSessionFromHeaders(req.headers);
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
    res.json({ ok: true });
  });

  // Register a new user in Turso
  app.post('/api/auth/register', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
      return;
    }

    if (!isTursoConfigured()) {
      res.status(503).json({
        error: 'Turso database is not configured yet. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Secrets.',
      });
      return;
    }

    const username = validateUsername(req.body?.username);
    if (!username) {
      res.status(400).json({ error: 'Username must be 3–20 letters, numbers, or underscores.' });
      return;
    }

    const emailCheck = validateEmailOptional(req.body?.email);
    if (!emailCheck.ok) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const password = validatePassword(req.body?.password);
    if (!password) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const ready = await ensureDatabaseSchema();
    const db = getTursoClient();
    if (!ready || !db) {
      res.status(503).json({ error: 'Database connection failed. Check your Turso URL and token.' });
      return;
    }

    try {
      const existing = await db.execute({
        sql: `SELECT user_id FROM users WHERE username = ? COLLATE NOCASE`,
        args: [username],
      });
      if (existing.rows.length > 0) {
        res.status(409).json({ error: 'That username is already taken.' });
        return;
      }

      if (emailCheck.value) {
        const emailExists = await db.execute({
          sql: `SELECT user_id FROM users WHERE email = ? COLLATE NOCASE`,
          args: [emailCheck.value],
        });
        if (emailExists.rows.length > 0) {
          res.status(409).json({ error: 'That email is already registered.' });
          return;
        }
      }

      const userId = randomUUID();
      const passwordHash = await hashPassword(password);
      const now = Date.now();

      await db.execute({
        sql: `INSERT INTO users (
          user_id, username, email, password_hash, rank_title, xp, kills, deaths, headshots, wins, losses, matches_played, created_at, last_login_at
        ) VALUES (?, ?, ?, ?, 'Recruit', 0, 0, 0, 0, 0, 0, 0, ?, ?)`,
        args: [userId, username, emailCheck.value, passwordHash, now, now],
      });

      const created = await db.execute({
        sql: `SELECT user_id, username, rank_title, xp, kills, deaths, headshots, wins, losses, matches_played, created_at
              FROM users WHERE user_id = ?`,
        args: [userId],
      });

      const user = toPublicProfile(created.rows[0] as unknown as Record<string, unknown>);
      const token = await createPersistentSession(user.user_id, user.username);
      res.setHeader('Set-Cookie', buildSessionCookieHeader(token, req));
      res.status(201).json({ token, user });
    } catch (err) {
      console.error('[auth/register] error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not register account. Please try again.' });
    }
  });

  // Sign in with username or email + password
  app.post('/api/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      return;
    }

    if (!isTursoConfigured()) {
      res.status(503).json({
        error: 'Turso database is not configured yet. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Secrets.',
      });
      return;
    }

    const identifier = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!identifier || !password) {
      res.status(400).json({ error: 'Enter your username and password.' });
      return;
    }

    const ready = await ensureDatabaseSchema();
    const db = getTursoClient();
    if (!ready || !db) {
      res.status(503).json({ error: 'Database connection failed. Check your Turso URL and token.' });
      return;
    }

    try {
      const result = await db.execute({
        sql: `SELECT user_id, username, password_hash, rank_title, xp, kills, deaths, headshots, wins, losses, matches_played, created_at
              FROM users
              WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE
              LIMIT 1`,
        args: [identifier, identifier.toLowerCase()],
      });

      if (result.rows.length === 0) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      const row = result.rows[0] as unknown as Record<string, unknown>;
      const valid = await verifyPassword(password, String(row.password_hash ?? ''));
      if (!valid) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      const userId = String(row.user_id);
      await db.execute({
        sql: `UPDATE users SET last_login_at = ? WHERE user_id = ?`,
        args: [Date.now(), userId],
      });

      const user = toPublicProfile(row);
      const token = await createPersistentSession(user.user_id, user.username);
      res.setHeader('Set-Cookie', buildSessionCookieHeader(token, req));
      res.json({ token, user });
    } catch (err) {
      console.error('[auth/login] error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not sign in. Please try again.' });
    }
  });

  // Get authenticated user's profile & recent match history
  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    if (!isTursoConfigured()) {
      res.status(503).json({ error: 'Turso database not configured.' });
      return;
    }
    const ready = await ensureDatabaseSchema();
    const db = getTursoClient();
    if (!ready || !db) {
      res.status(503).json({ error: 'Database unavailable.' });
      return;
    }

    try {
      const userRes = await db.execute({
        sql: `SELECT user_id, username, rank_title, xp, kills, deaths, headshots, wins, losses, matches_played, created_at
              FROM users WHERE user_id = ? LIMIT 1`,
        args: [req.session!.userId],
      });
      if (userRes.rows.length === 0) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const historyRes = await db.execute({
        sql: `SELECT m.match_id, m.room_code, m.map_id, m.mode, m.winner_team, m.alpha_score, m.bravo_score,
                     m.duration_seconds, m.created_at, mp.team, mp.kills, mp.deaths, mp.headshots, mp.damage_dealt, mp.won
              FROM match_players mp
              JOIN matches m ON m.match_id = mp.match_id
              WHERE mp.user_id = ?
              ORDER BY m.created_at DESC
              LIMIT 10`,
        args: [req.session!.userId],
      });

      const user = toPublicProfile(userRes.rows[0] as unknown as Record<string, unknown>);
      const recentMatches = historyRes.rows.map((r) => {
        const row = r as unknown as Record<string, unknown>;
        return {
          match_id: String(row.match_id),
          room_code: String(row.room_code),
          map_id: String(row.map_id),
          mode: String(row.mode),
          winner_team: String(row.winner_team),
          alpha_score: Number(row.alpha_score ?? 0),
          bravo_score: Number(row.bravo_score ?? 0),
          duration_seconds: Number(row.duration_seconds ?? 0),
          created_at: Number(row.created_at ?? 0),
          team: String(row.team),
          kills: Number(row.kills ?? 0),
          deaths: Number(row.deaths ?? 0),
          headshots: Number(row.headshots ?? 0),
          won: Number(row.won ?? 0) === 1,
        };
      });

      const activeToken = req.authToken ?? '';
      if (activeToken) {
        res.setHeader('Set-Cookie', buildSessionCookieHeader(activeToken, req));
      }
      res.json({ token: activeToken, user, recentMatches });
    } catch (err) {
      console.error('[auth/me] error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  });

  // Public leaderboard (no email or password hash returned)
  app.get('/api/leaderboard', async (_req, res) => {
    if (!isTursoConfigured()) {
      res.json({ tursoConfigured: false, players: [] });
      return;
    }
    const ready = await ensureDatabaseSchema();
    const db = getTursoClient();
    if (!ready || !db) {
      res.json({ tursoConfigured: true, players: [] });
      return;
    }
    try {
      const result = await db.execute({
        sql: `SELECT user_id, username, rank_title, xp, kills, deaths, headshots, wins, losses, matches_played, created_at
              FROM users
              ORDER BY wins DESC, kills DESC, xp DESC
              LIMIT 25`,
        args: [],
      });
      res.json({
        tursoConfigured: true,
        players: result.rows.map((r) => toPublicProfile(r as unknown as Record<string, unknown>)),
      });
    } catch (err) {
      console.error('[leaderboard] error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not load leaderboard.' });
    }
  });

  const httpServer = createServer(app);
  attachMultiplayerServer(httpServer);

  const distDir = path.resolve(__dirname, 'dist');
  const hasDist = fs.existsSync(path.join(distDir, 'index.html'));

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (hasDist) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Ensure schema in background if Turso env vars are already present
  if (isTursoConfigured()) {
    void ensureDatabaseSchema().then((ok) => {
      if (ok) console.log('[turso] schema ready');
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[strike6] listening on http://0.0.0.0:${PORT} (ws: /ws, turso: ${isTursoConfigured() ? 'connected' : 'awaiting secrets'})`);
  });
}

bootstrap().catch((err) => {
  console.error('[strike6] fatal startup error:', err);
  process.exit(1);
});
