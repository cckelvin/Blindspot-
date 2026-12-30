import { createSessionToken, extractTokenFromHeaders, verifySessionToken } from '../../server/auth.ts';
import {
  ensureDatabaseSchema,
  getTursoClient,
  isTursoConfigured,
  toPublicProfile,
} from '../../server/db.ts';
import { sendJson, type ServerlessRequest, type ServerlessResponse } from '../_http.ts';

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const token = extractTokenFromHeaders(req.headers);
  const session = verifySessionToken(token);
  if (!session) {
    sendJson(res, 401, { error: 'Authentication required' });
    return;
  }

  if (!isTursoConfigured()) {
    sendJson(res, 503, { error: 'Turso database not configured.' });
    return;
  }

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (!ready || !db) {
    sendJson(res, 503, { error: 'Database unavailable.' });
    return;
  }

  try {
    const userRes = await db.execute({
      sql: `SELECT user_id, username, rank_title, xp, kills, deaths, headshots, wins, losses, matches_played, created_at
            FROM users WHERE user_id = ? LIMIT 1`,
      args: [session.userId],
    });
    if (userRes.rows.length === 0) {
      sendJson(res, 404, { error: 'User not found.' });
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
      args: [session.userId],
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

    const freshToken = createSessionToken(user.user_id, user.username);
    sendJson(res, 200, { token: freshToken, user, recentMatches });
  } catch (err) {
    console.error('[api/auth/me] error:', err instanceof Error ? err.message : 'unknown');
    sendJson(res, 500, { error: 'Failed to load profile.' });
  }
}
