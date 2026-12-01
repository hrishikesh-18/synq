import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { ValidationError } from './validate';

/** Password hashing: scrypt with a random 16-byte salt. Stored as "scrypt$<salt hex>$<hash hex>". */
export function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(`scrypt$${salt.toString('hex')}$${key.toString('hex')}`))),
  );
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, saltHex, hashHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return Promise.resolve(false);
  return new Promise((resolve) =>
    scrypt(password, Buffer.from(saltHex, 'hex'), 64, (err, key) => {
      const want = Buffer.from(hashHex, 'hex');
      resolve(!err && key.length === want.length && timingSafeEqual(key, want));
    }),
  );
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export interface TokenPayload { sub: string; name: string; iat: number; exp: number }

/** Minimal HS256 JSON Web Token (header.payload.signature, HMAC-SHA256). */
export function signToken(secret: string, user: { id: string; name: string }, ttlSec = 7 * 24 * 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const body = b64(JSON.stringify({ sub: user.id, name: user.name, iat: now, exp: now + ttlSec } satisfies TokenPayload));
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

export function verifyToken(secret: string, token: unknown): TokenPayload | null {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts;
  const want = createHmac('sha256', secret).update(`${head}.${body}`).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const h = JSON.parse(Buffer.from(head, 'base64url').toString());
    if (h.alg !== 'HS256') return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload;
    if (typeof p.sub !== 'string' || typeof p.exp !== 'number' || p.exp < Date.now() / 1000) return null;
    return p;
  } catch {
    return null;
  }
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export function validateEmail(x: unknown): string {
  if (typeof x !== 'string' || x.length > 254 || !EMAIL_RE.test(x.trim())) throw new ValidationError('enter a valid email address');
  return x.trim().toLowerCase();
}
export function validatePassword(x: unknown): string {
  if (typeof x !== 'string' || x.length < 8 || x.length > 200) throw new ValidationError('password must be 8 to 200 characters');
  return x;
}
export function validateName(x: unknown): string {
  if (typeof x !== 'string' || x.trim().length < 1 || x.trim().length > 40) throw new ValidationError('name must be 1 to 40 characters');
  return x.trim();
}
export function validateTitle(x: unknown): string {
  if (typeof x !== 'string' || x.trim().length < 1 || x.trim().length > 120) throw new ValidationError('title must be 1 to 120 characters');
  return x.trim();
}

/** Random id such as "u8k2m4x9qa". Never reveals anything about the user. */
export const newId = (prefix: string) => prefix + randomBytes(8).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 10).toLowerCase().padEnd(10, '0');
export const newToken = () => randomBytes(18).toString('base64url');
