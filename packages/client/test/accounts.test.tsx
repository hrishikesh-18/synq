// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';

MotionGlobalConfig.skipAnimations = true;

vi.mock('socket.io-client', () => {
  const make = () => {
    const s: Record<string, unknown> = { connected: false, on: () => s, emit: () => s, connect: () => s, disconnect: () => s, timeout: () => s };
    return s;
  };
  return { io: () => make() };
});

const calls: { method: string; url: string; body?: any; auth?: string }[] = [];
const user = { id: 'u1', name: 'Ann', email: 'ann@example.com' };
vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  const headers = (init.headers ?? {}) as Record<string, string>;
  calls.push({ method: init.method ?? 'GET', url: path, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: headers.authorization });
  const ok = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data });
  if (path === '/api/auth/login') {
    const b = JSON.parse(String(init.body));
    return b.password === 'password123' ? ok({ token: 'tok', user }) : ok({ error: 'wrong email or password' }, 401);
  }
  if (path === '/api/documents' && (init.method ?? 'GET') === 'GET') {
    return ok({ documents: [{ id: 'd1', title: 'Roadmap', role: 'owner', ownerName: 'Ann', updatedAt: Date.now(), online: 2, edits: 5, members: 3 }, { id: 'd2', title: 'Budget', role: 'viewer', ownerName: 'Bob', updatedAt: Date.now(), online: 0, edits: 1, members: 2 }] });
  }
  return ok({});
});
vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });

import App from '../src/App';
import { reloadSession } from '../src/lib/auth';

beforeEach(() => { localStorage.clear(); reloadSession(); calls.length = 0; window.location.hash = '#/'; });
afterEach(cleanup);

describe('accounts in the web app', () => {
  it('shows the sign-in page when signed out, and rejects a wrong password with the server message', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Sign in to Synq' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'ann@example.com' } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe('wrong email or password');
  });

  it('signs in, stores the session, lists documents with roles, and sends the token', async () => {
    render(<App />);
    fireEvent.change(await screen.findByLabelText(/Email/), { target: { value: 'ann@example.com' } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Your documents' })).toBeTruthy();
    expect(await screen.findByText('Roadmap')).toBeTruthy();
    expect(screen.getByText('Budget')).toBeTruthy();
    expect(screen.getByText('2 online')).toBeTruthy();
    expect(screen.getByText('owner')).toBeTruthy();
    expect(screen.getByText('viewer')).toBeTruthy();
    // owners can rename and delete, viewers cannot
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('synq-session')!).token).toBe('tok');
    await waitFor(() => expect(calls.find((c) => c.url === '/api/documents')?.auth).toBe('Bearer tok'));
  });

  it('signing out returns to the sign-in page', async () => {
    localStorage.setItem('synq-session', JSON.stringify({ token: 'tok', user }));
    reloadSession();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Your documents' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Synq' })).toBeTruthy();
    expect(localStorage.getItem('synq-session')).toBeNull();
  });

  it('a share link opens the join flow after sign-in', async () => {
    localStorage.setItem('synq-session', JSON.stringify({ token: 'tok', user }));
    reloadSession();
    window.location.hash = '#/join/d9/tokenabc';
    render(<App />);
    await waitFor(() => expect(calls.some((c) => c.url === '/api/documents/d9/join' && c.body?.token === 'tokenabc')).toBe(true));
  });
});
