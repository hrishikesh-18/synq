/** In dev (vite, port 5173) the server runs on port 4000; when the server hosts the app, use the same origin. */
export function defaultServerUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SERVER_URL;
  if (env) return env.replace(/\/$/, '');
  if (typeof window === 'undefined') return 'http://localhost:4000';
  return window.location.port === '5173' ? `${window.location.protocol}//${window.location.hostname}:4000` : window.location.origin;
}
