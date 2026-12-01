import { useSyncExternalStore } from 'react';
import { defaultServerUrl } from './config';

export interface User { id: string; name: string; email: string }
interface Session { token: string; user: User }

const KEY = 'synq-session';
let session: Session | null = load();
const listeners = new Set<() => void>();

function load(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch { return null; }
}
function set(s: Session | null) {
  session = s;
  try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}

export const getSession = () => session;
/** Re-reads the saved session (used when another tab signs in or out, and by tests). */
export function reloadSession() { session = load(); listeners.forEach((l) => l()); }
export const logout = () => set(null);
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY) reloadSession(); });

export function useSession(): Session | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => session);
}

/** Calls the Synq API. Throws Error(message) with the server's message on failure; a 401 signs the user out. */
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(defaultServerUrl() + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(session ? { authorization: `Bearer ${session.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('cannot reach the server');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && session && !path.startsWith('/api/auth/login')) logout();
    throw new Error((data as { error?: string }).error ?? `request failed (${res.status})`);
  }
  return data as T;
}

export async function signIn(mode: 'login' | 'register', f: { name?: string; email: string; password: string }) {
  const r = await api<Session>('POST', mode === 'login' ? '/api/auth/login' : '/api/auth/register', f);
  set({ token: r.token, user: r.user });
}
