import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import { ensureDatabaseSchema, getTursoClient } from './db.ts';

const scrypt = promisify(scryptCb);

// Optional fallback HMAC secret for stateless verification if Turso is offline in local dev
const FALLBACK_SECRET = randomBytes(32).toString('hex');

function getConfiguredHmacSecret(): string | null {
  const candidates = [process.env.SESSION_SECRET, process.env.AUTH_SECRET];
  for (const val of candidates) {
    if (val && val.trim().length >= 16) return val.trim();
  }
  return null;
}

// Keep user signed in for 1 year until they explicitly click Sign Out
export const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 365;
export const TOKEN_TTL_MS = TOKEN_TTL_SECONDS * 1000;
export const SESSION_COOKIE_NAME = 'strike6_session';

export interface SessionPayload {
  userId: string;
  username: string;
  exp: number;
  sessionId?: string;
}

export interface AuthedRequest extends Request {
  session?: SessionPayload;
  authToken?: string;
}

interface CachedSessionEntry {
  session: SessionPayload;
  cachedAt: number;
}

// Short per-isolate cache (15s) to speed up high-frequency polling while remaining consistent across serverless functions via Turso
const SESSION_CACHE_TTL_MS = 15_000;
const sessionCache = new Map<string, CachedSessionEntry>();

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const derived = (await scrypt(password, salt, expected.length)) as Buffer;
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(expected, derived);
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

function verifyStatelessSignedToken(token: string): SessionPayload | null {
  const secret = getConfiguredHmacSecret() ?? FALLBACK_SECRET;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded, secret);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const raw = Buffer.from(encoded, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as Partial<SessionPayload>;
    if (
      typeof parsed.userId !== 'string' ||
      typeof parsed.username !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return { userId: parsed.userId, username: parsed.username, exp: parsed.exp };
  } catch {
    return null;
  }
}

/**
 * Creates a persistent 1-year session stored in Turso (`user_sessions`) so every
 * Vercel serverless function and Express instance verifies the exact same session.
 */
export async function createPersistentSession(userId: string, username: string): Promise<string> {
  const sessionId = randomUUID();
  const secretPart = randomBytes(32).toString('base64url');
  const token = `${sessionId}.${secretPart}`;
  const tokenHash = hashSessionToken(token);
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (ready && db) {
    await db.execute({
      sql: `INSERT INTO user_sessions (session_id, user_id, token_hash, expires_at, created_at, last_seen_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [sessionId, userId, tokenHash, expiresAt, now, now],
    });
    // Prune long-expired sessions occasionally without blocking active users
    void db
      .execute({
        sql: `DELETE FROM user_sessions WHERE expires_at < ?`,
        args: [now],
      })
      .catch(() => {});
  }

  sessionCache.set(tokenHash, {
    session: { userId, username, exp: expiresAt, sessionId },
    cachedAt: now,
  });

  return token;
}

export async function verifySessionToken(
  token: string | undefined | null,
  options?: { bypassCache?: boolean; refreshExpiry?: boolean },
): Promise<SessionPayload | null> {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;

  const now = Date.now();
  const tokenHash = hashSessionToken(trimmed);

  if (!options?.bypassCache) {
    const cached = sessionCache.get(tokenHash);
    if (cached && now - cached.cachedAt < SESSION_CACHE_TTL_MS && now < cached.session.exp) {
      return cached.session;
    }
  }

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (ready && db) {
    try {
      const res = await db.execute({
        sql: `SELECT s.session_id, s.user_id, s.expires_at, u.username
              FROM user_sessions s
              JOIN users u ON u.user_id = s.user_id
              WHERE s.token_hash = ? AND s.expires_at > ?
              LIMIT 1`,
        args: [tokenHash, now],
      });

      if (res.rows.length > 0) {
        const row = res.rows[0] as unknown as Record<string, unknown>;
        const sessionId = String(row.session_id);
        let expiresAt = Number(row.expires_at ?? 0);

        if (options?.refreshExpiry) {
          expiresAt = now + TOKEN_TTL_MS;
          void db
            .execute({
              sql: `UPDATE user_sessions SET expires_at = ?, last_seen_at = ? WHERE session_id = ?`,
              args: [expiresAt, now, sessionId],
            })
            .catch(() => {});
        }

        const session: SessionPayload = {
          userId: String(row.user_id),
          username: String(row.username),
          exp: expiresAt,
          sessionId,
        };
        sessionCache.set(tokenHash, { session, cachedAt: now });
        return session;
      }
    } catch (err) {
      console.error('[auth] session lookup failed:', err instanceof Error ? err.message : 'unknown');
    }
  }

  // Fallback for signed tokens created with configured SESSION_SECRET/AUTH_SECRET
  if (getConfiguredHmacSecret()) {
    const signed = verifyStatelessSignedToken(trimmed);
    if (signed) {
      sessionCache.set(tokenHash, { session: signed, cachedAt: now });
      return signed;
    }
  }

  sessionCache.delete(tokenHash);
  return null;
}

export async function revokeSessionFromHeaders(headers: IncomingMessage['headers']): Promise<void> {
  const candidates = extractTokenCandidates(headers);
  if (candidates.length === 0) return;

  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();

  for (const token of candidates) {
    const tokenHash = hashSessionToken(token);
    sessionCache.delete(tokenHash);
    if (ready && db) {
      await db
        .execute({
          sql: `DELETE FROM user_sessions WHERE token_hash = ?`,
          args: [tokenHash],
        })
        .catch(() => {});
    }
  }
}

export async function resolveSessionFromHeaders(
  headers: IncomingMessage['headers'],
  options?: { bypassCache?: boolean; refreshExpiry?: boolean },
): Promise<{ session: SessionPayload; token: string } | null> {
  const candidates = extractTokenCandidates(headers);
  for (const token of candidates) {
    const session = await verifySessionToken(token, options);
    if (session) {
      return { session, token };
    }
  }
  return null;
}

// Legacy sync helper kept for compatibility if called with configured HMAC secret
export function createSessionToken(userId: string, username: string): string {
  const payload: SessionPayload = {
    userId,
    username,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayload(encoded, getConfiguredHmacSecret() ?? FALLBACK_SECRET);
  return `${encoded}.${sig}`;
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token || token === 'null' || token === 'undefined') return null;
  return token;
}

export function parseCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === SESSION_COOKIE_NAME) {
      try {
        const val = decodeURIComponent(part.slice(eq + 1).trim());
        return val && val !== 'null' && val !== 'undefined' ? val : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function extractTokenCandidates(headers: IncomingMessage['headers']): string[] {
  const out: string[] = [];
  const authHeader = typeof headers.authorization === 'string' ? headers.authorization : undefined;
  const bearer = extractBearerToken(authHeader);
  if (bearer) out.push(bearer);

  const cookieHeader = typeof headers.cookie === 'string' ? headers.cookie : undefined;
  const cookieToken = parseCookieToken(cookieHeader);
  if (cookieToken && cookieToken !== bearer) out.push(cookieToken);

  return out;
}

export function extractTokenFromHeaders(headers: IncomingMessage['headers']): string | null {
  return extractTokenCandidates(headers)[0] ?? null;
}

export function isLocalPlainHttp(req: IncomingMessage): boolean {
  const proto = typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'] : '';
  if (proto.toLowerCase().includes('https')) return false;
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (origin.startsWith('https://')) return false;
  if ((req.socket as { encrypted?: boolean } | undefined)?.encrypted) return false;
  return true;
}

export function buildSessionCookieHeader(token: string, req: IncomingMessage): string {
  const encoded = encodeURIComponent(token);
  const expiresUtc = new Date(Date.now() + TOKEN_TTL_MS).toUTCString();
  if (isLocalPlainHttp(req)) {
    return `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${TOKEN_TTL_SECONDS}; Expires=${expiresUtc}; HttpOnly; SameSite=Lax`;
  }
  return `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${TOKEN_TTL_SECONDS}; Expires=${expiresUtc}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function buildClearSessionCookieHeader(req: IncomingMessage): string {
  const epochUtc = 'Thu, 01 Jan 1970 00:00:00 GMT';
  if (isLocalPlainHttp(req)) {
    return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=${epochUtc}; HttpOnly; SameSite=Lax`;
  }
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=${epochUtc}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function isTrustedMutationRequest(req: IncomingMessage): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (origin) {
    const hostHeader =
      (typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : '') ||
      (typeof req.headers.host === 'string' ? req.headers.host : '');
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = hostHeader.split(',')[0].trim().toLowerCase();
      if (!expectedHost || originHost !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }

  // Custom header or Bearer header blocks cross-site simple form/CSRF requests
  if (req.headers['x-requested-with'] === 'strike6') return true;
  if (typeof req.headers.authorization === 'string' && /^Bearer\s+/i.test(req.headers.authorization)) {
    return true;
  }
  return Boolean(origin);
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const resolved = await resolveSessionFromHeaders(req.headers);
  if (!resolved) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.session = resolved.session;
  req.authToken = resolved.token;
  next();
}

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return USERNAME_RE.test(trimmed) ? trimmed : null;
}

export function validateEmailOptional(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (trimmed.length > 160 || !EMAIL_RE.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

export function validatePassword(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length < 8 || value.length > 128) return null;
  return value;
}

export function validateTeamName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

// Lightweight per-IP sliding window rate limiter for auth endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkAuthRateLimit(ip: string, maxRequests = 25, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}
