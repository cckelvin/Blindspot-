import {
  buildSessionCookieHeader,
  checkAuthRateLimit,
  createPersistentSession,
  verifyPassword,
} from '../../server/auth.ts';
import {
  ensureDatabaseSchema,
  getTursoClient,
  isTursoConfigured,
  toPublicProfile,
} from '../../server/db.ts';
import { getClientIp, readJsonBody, sendJson, type ServerlessRequest, type ServerlessResponse } from '../_http.ts';

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const ip = getClientIp(req);
  if (!checkAuthRateLimit(ip)) {
    sendJson(res, 429, { error: 'Too many attempts. Please wait a minute.' });
    return;
  }

  if (!isTursoConfigured()) {
    sendJson(res, 503, {
      error: 'Turso database is not configured yet. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel Environment Variables.',
    });
    return;
  }

  const body = await readJsonBody(req);
  const identifier = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!identifier || !password) {
    sendJson(res, 400, { error: 'Enter your username and password.' });
    return;
  }

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (!ready || !db) {
    sendJson(res, 503, { error: 'Database connection failed. Check your Turso URL and token.' });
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
      sendJson(res, 401, { error: 'Invalid username or password.' });
      return;
    }

    const row = result.rows[0] as unknown as Record<string, unknown>;
    const valid = await verifyPassword(password, String(row.password_hash ?? ''));
    if (!valid) {
      sendJson(res, 401, { error: 'Invalid username or password.' });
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
    sendJson(res, 200, { token, user });
  } catch (err) {
    console.error('[api/auth/login] error:', err instanceof Error ? err.message : 'unknown');
    sendJson(res, 500, { error: 'Could not sign in. Please try again.' });
  }
}
