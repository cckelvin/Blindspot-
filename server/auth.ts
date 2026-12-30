import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';

const scrypt = promisify(scryptCb);

// Read SESSION_SECRET (or AUTH_SECRET) from env; fall back to an ephemeral random secret in memory if unset
const FALLBACK_SECRET = randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const candidates = [process.env.SESSION_SECRET, process.env.AUTH_SECRET];
  for (const val of candidates) {
    if (val && val.trim().length >= 16) return val.trim();
  }
  return FALLBACK_SECRET;
}

// Keep user signed in for 1 year until they explicitly click Sign Out
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 365;
const TOKEN_TTL_MS = TOKEN_TTL_SECONDS * 1000;
export const SESSION_COOKIE_NAME = 'strike6_session';

export interface SessionPayload {
  userId: string;
  username: string;
  exp: number;
}

export interface AuthedRequest extends Request {
  session?: SessionPayload;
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

function signPayload(encodedPayload: string): string {
  return createHmac('sha256', getSessionSecret()).update(encodedPayload).digest('base64url');
}

export function createSessionToken(userId: string, username: string): string {
  const payload: SessionPayload = {
    userId,
    username,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayload(encoded);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded);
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

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function parseCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export function extractTokenFromHeaders(headers: IncomingMessage['headers']): string | null {
  const authHeader = typeof headers.authorization === 'string' ? headers.authorization : undefined;
  const bearer = extractBearerToken(authHeader);
  if (bearer) return bearer;
  const cookieHeader = typeof headers.cookie === 'string' ? headers.cookie : undefined;
  return parseCookieToken(cookieHeader);
}

export function isLocalPlainHttp(req: IncomingMessage): boolean {
  const proto = typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'] : '';
  if (proto.includes('https')) return false;
  const host = typeof req.headers.host === 'string' ? req.headers.host : '';
  return host.startsWith('localhost') || host.startsWith('127.0.0.1');
}

export function buildSessionCookieHeader(token: string, req: IncomingMessage): string {
  const encoded = encodeURIComponent(token);
  if (isLocalPlainHttp(req)) {
    return `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${TOKEN_TTL_SECONDS}; HttpOnly; SameSite=Lax`;
  }
  return `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${TOKEN_TTL_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function buildClearSessionCookieHeader(req: IncomingMessage): string {
  if (isLocalPlainHttp(req)) {
    return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
  }
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function isTrustedMutationRequest(req: IncomingMessage): boolean {
  // Custom header blocks cross-site simple form/CSRF requests
  if (req.headers['x-requested-with'] === 'strike6') return true;
  // Authorization Bearer header is never attached automatically by browsers cross-site
  if (typeof req.headers.authorization === 'string' && /^Bearer\s+/i.test(req.headers.authorization)) {
    return true;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (!origin) return true;
  const hostHeader =
    (typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : '') ||
    (typeof req.headers.host === 'string' ? req.headers.host : '');
  try {
    const originHost = new URL(origin).host;
    return hostHeader.length > 0 && originHost === hostHeader.split(',')[0].trim();
  } catch {
    return false;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractTokenFromHeaders(req.headers);
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.session = session;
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
