import {
  buildClearSessionCookieHeader,
  isTrustedMutationRequest,
  revokeSessionFromHeaders,
} from '../../server/auth.ts';
import { sendJson, type ServerlessRequest, type ServerlessResponse } from '../_http.ts';

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  if (!isTrustedMutationRequest(req)) {
    sendJson(res, 403, { error: 'Forbidden origin' });
    return;
  }
  await revokeSessionFromHeaders(req.headers);
  res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
  sendJson(res, 200, { ok: true });
}
