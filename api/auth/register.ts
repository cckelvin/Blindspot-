import { randomUUID } from 'node:crypto';
import {
  buildSessionCookieHeader,
  checkAuthRateLimit,
  createPersistentSession,
  hashPassword,
  validateEmailOptional,
  validatePassword,
  validateUsername,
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
    sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
    return;
  }

  if (!isTursoConfigured()) {
    sendJson(res, 503, {
      error: 'Turso database is not configured yet. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel Environment Variables.',
    });
    return;
  }

  const body = await readJsonBody(req);
  const username = validateUsername(body.username);
  if (!username) {
    sendJson(res, 400, { error: 'Username must be 3–20 letters, numbers, or underscores.' });
    return;
  }

  const emailCheck = validateEmailOptional(body.email);
  if (!emailCheck.ok) {
    sendJson(res, 400, { error: 'Please enter a valid email address.' });
    return;
  }

  const password = validatePassword(body.password);
  if (!password) {
    sendJson(res, 400, { error: 'Password must be between 8 and 128 characters.' });
    return;
  }

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (!ready || !db) {
    sendJson(res, 503, { error: 'Database connection failed. Check your Turso URL and token.' });
    return;
  }

  try {
    const existing = await db.execute({
      sql: `SELECT user_id FROM users WHERE username = ? COLLATE NOCASE`,
      args: [username],
    });
    if (existing.rows.length > 0) {
      sendJson(res, 409, { error: 'That username is already taken.' });
      return;
    }

    if (emailCheck.value) {
      const emailExists = await db.execute({
        sql: `SELECT user_id FROM users WHERE email = ? COLLATE NOCASE`,
        args: [emailCheck.value],
      });
      if (emailExists.rows.length > 0) {
        sendJson(res, 409, { error: 'That email is already registered.' });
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
    sendJson(res, 201, { token, user });
  } catch (err) {
    console.error('[api/auth/register] error:', err instanceof Error ? err.message : 'unknown');
    sendJson(res, 500, { error: 'Could not register account. Please try again.' });
  }
}
