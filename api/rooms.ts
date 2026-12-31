import { randomBytes } from 'node:crypto';
import {
  isTrustedMutationRequest,
  resolveSessionFromHeaders,
  validateTeamName,
} from '../server/auth.ts';
import {
  deleteOnlineRoom,
  isTursoConfigured,
  listDbOnlineRooms,
  upsertOnlineRoom,
  type DbOnlineRoom,
} from '../server/db.ts';
import { listActivePublicRtcRooms } from '../server/rtcRooms.ts';
import { readJsonBody, sendJson, type ServerlessRequest, type ServerlessResponse } from './_http.ts';

const VALID_MAPS = new Set<DbOnlineRoom['mapId']>(['highway', 'refinery', 'harbor', 'arctic']);
const VALID_MODES = new Set<DbOnlineRoom['mode']>(['elimination', 'tdm', 'domination']);

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  if (req.method === 'GET') {
    if (!isTursoConfigured()) {
      sendJson(res, 200, { rooms: [] });
      return;
    }
    try {
      const rooms = await listActivePublicRtcRooms();
      sendJson(res, 200, { rooms });
    } catch {
      const rooms = await listDbOnlineRooms();
      sendJson(res, 200, { rooms });
    }
    return;
  }

  if (!isTrustedMutationRequest(req)) {
    sendJson(res, 403, { error: 'Forbidden origin' });
    return;
  }

  const resolved = await resolveSessionFromHeaders(req.headers);
  if (!resolved) {
    sendJson(res, 401, { error: 'Authentication required' });
    return;
  }
  const session = resolved.session;

  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    const mapId = VALID_MAPS.has(body.mapId as DbOnlineRoom['mapId'])
      ? (body.mapId as DbOnlineRoom['mapId'])
      : 'highway';
    const mode = VALID_MODES.has(body.mode as DbOnlineRoom['mode'])
      ? (body.mode as DbOnlineRoom['mode'])
      : 'tdm';
    const alphaName = validateTeamName(body.alphaName, 'Alpha');
    const bravoName = validateTeamName(body.bravoName, 'Bravo');
    const rawSize = typeof body.teamSize === 'number' ? body.teamSize : Number(body.teamSize ?? 4);
    const teamSize = Number.isFinite(rawSize) ? Math.max(1, Math.min(6, Math.round(rawSize))) : 4;
    const code =
      typeof body.code === 'string' && /^[A-Z0-9]{4,8}$/i.test(body.code.trim())
        ? body.code.trim().toUpperCase()
        : makeRoomCode();

    const room: DbOnlineRoom = {
      code,
      hostUserId: session.userId,
      hostUsername: session.username,
      mapId,
      mode,
      alphaName,
      bravoName,
      status: 'lobby',
      playerCount: 1,
      alphaCount: 1,
      bravoCount: 0,
      teamSize,
      maxPlayers: teamSize * 2,
    };
    await upsertOnlineRoom(room);
    sendJson(res, 201, { room });
    return;
  }

  if (req.method === 'DELETE') {
    const body = await readJsonBody(req);
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (code) {
      const existing = (await listDbOnlineRooms()).find((r) => r.code === code);
      if (existing && existing.hostUserId === session.userId) {
        await deleteOnlineRoom(code);
      }
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 405, { error: 'Method not allowed' });
}
