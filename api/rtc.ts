import { isTrustedMutationRequest, resolveSessionFromHeaders } from '../server/auth.ts';
import { isTursoConfigured } from '../server/db.ts';
import {
  configRtcRoom,
  createRtcRoom,
  joinRtcRoom,
  leaveRtcRoom,
  pushRtcSignal,
  quickMatchRtcRoom,
  recordEndRtcRoom,
  startMatchRtcRoom,
  switchTeamRtcRoom,
  syncPlayerAndPollRoom,
} from '../server/rtcRooms.ts';
import { readJsonBody, sendJson, type ServerlessRequest, type ServerlessResponse } from './_http.ts';

function getQueryParams(req: ServerlessRequest): URLSearchParams {
  const url = req.url || '';
  const qIndex = url.indexOf('?');
  return new URLSearchParams(qIndex >= 0 ? url.slice(qIndex + 1) : '');
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  if (!isTursoConfigured()) {
    sendJson(res, 503, { error: 'Turso database is not configured.' });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (req.method === 'POST' && !isTrustedMutationRequest(req)) {
    sendJson(res, 403, { error: 'Forbidden origin' });
    return;
  }

  const resolved = await resolveSessionFromHeaders(req.headers);
  if (!resolved) {
    sendJson(res, 401, { error: 'Authentication required' });
    return;
  }
  const session = resolved.session;

  try {
    if (req.method === 'GET') {
      const qs = getQueryParams(req);
      const code = qs.get('code') || '';
      const afterRaw = Number(qs.get('after') || '0');
      const result = await syncPlayerAndPollRoom(session, {
        code,
        afterSignalId: Number.isFinite(afterRaw) ? afterRaw : 0,
      });
      sendJson(res, 200, result);
      return;
    }

    const body = await readJsonBody(req);
    const op = typeof body.op === 'string' ? body.op : '';

    if (op === 'room:create') {
      const room = await createRtcRoom(session, {
        mapId: body.mapId,
        mode: body.mode,
        alphaName: body.alphaName,
        bravoName: body.bravoName,
        teamSize: body.teamSize,
      });
      sendJson(res, 201, { selfUserId: session.userId, room });
      return;
    }

    if (op === 'room:join') {
      const room = await joinRtcRoom(session, body.code);
      sendJson(res, 200, { selfUserId: session.userId, room });
      return;
    }

    if (op === 'room:quick') {
      const room = await quickMatchRtcRoom(session, {
        mapId: body.mapId,
        mode: body.mode,
        teamSize: body.teamSize,
      });
      sendJson(res, 200, { selfUserId: session.userId, room });
      return;
    }

    if (op === 'room:leave') {
      await leaveRtcRoom(session, body.code);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (op === 'room:switchTeam') {
      const room = await switchTeamRtcRoom(session, body.code, body.team);
      sendJson(res, 200, { room });
      return;
    }

    if (op === 'room:config') {
      const room = await configRtcRoom(session, body.code, {
        mapId: body.mapId,
        mode: body.mode,
        alphaName: body.alphaName,
        bravoName: body.bravoName,
        teamSize: body.teamSize,
      });
      sendJson(res, 200, { room });
      return;
    }

    if (op === 'match:start') {
      const room = await startMatchRtcRoom(session, body.code);
      sendJson(res, 200, { room });
      return;
    }

    if (op === 'rtc:signal') {
      const out = await pushRtcSignal(session, {
        code: body.code,
        toUserId: body.toUserId,
        kind: body.kind,
        payload: body.payload,
      });
      sendJson(res, 200, out);
      return;
    }

    if (op === 'player:sync') {
      const result = await syncPlayerAndPollRoom(session, {
        code: body.code,
        afterSignalId: body.afterSignalId,
        selfState: body.selfState && typeof body.selfState === 'object' ? (body.selfState as Record<string, unknown>) : null,
        hostScores: body.hostScores && typeof body.hostScores === 'object' ? (body.hostScores as { alphaScore?: unknown; bravoScore?: unknown }) : null,
      });
      sendJson(res, 200, result);
      return;
    }

    if (op === 'match:record') {
      const room = await recordEndRtcRoom(session, {
        code: body.code,
        winnerTeam: body.winnerTeam,
        alphaScore: body.alphaScore,
        bravoScore: body.bravoScore,
        participants: body.participants,
      });
      sendJson(res, 200, { room });
      return;
    }

    sendJson(res, 400, { error: 'Unknown RTC operation.' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Server error.';
    const status =
      message.includes('not found')
        ? 404
        : message.includes('Only the') || message.includes('Not a member')
          ? 403
          : message.includes('full') || message.includes('Invalid') || message.includes('Enter a valid')
            ? 400
            : 500;
    sendJson(res, status, { error: message });
  }
}
