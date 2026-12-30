import { buildClearSessionCookieHeader, isTrustedMutationRequest } from '../../server/auth.ts';
import { sendJson, type ServerlessRequest, type ServerlessResponse } from '../_http.ts';

export default function handler(req: ServerlessRequest, res: ServerlessResponse): void {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  if (!isTrustedMutationRequest(req)) {
    sendJson(res, 403, { error: 'Forbidden origin' });
    return;
  }
  res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
  sendJson(res, 200, { ok: true });
}
