import {
  ensureDatabaseSchema,
  getTursoClient,
  isTursoConfigured,
  toPublicProfile,
} from '../server/db.ts';
import { sendJson, type ServerlessRequest, type ServerlessResponse } from './_http.ts';

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (!isTursoConfigured()) {
    sendJson(res, 200, { tursoConfigured: false, players: [] });
    return;
  }

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (!ready || !db) {
    sendJson(res, 200, { tursoConfigured: true, players: [] });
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
    sendJson(res, 200, {
      tursoConfigured: true,
      players: result.rows.map((r) => toPublicProfile(r as unknown as Record<string, unknown>)),
    });
  } catch (err) {
    console.error('[api/leaderboard] error:', err instanceof Error ? err.message : 'unknown');
    sendJson(res, 500, { error: 'Could not load leaderboard.' });
  }
}
