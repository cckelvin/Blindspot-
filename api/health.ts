import { resolveTursoConfig } from '../server/db.ts';
import { sendJson, type ServerlessRequest, type ServerlessResponse } from './_http.ts';

export default function handler(req: ServerlessRequest, res: ServerlessResponse): void {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  const cfg = resolveTursoConfig();
  sendJson(res, 200, {
    ok: true,
    tursoConfigured: cfg !== null,
    onlineRooms: 0,
  });
}
