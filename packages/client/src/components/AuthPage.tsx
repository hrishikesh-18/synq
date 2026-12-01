import { useState } from 'react';
import { signIn } from '../lib/auth';
import { Card } from './ui';

export function AuthPage({ after }: { after?: string }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(mode, { name, email, password });
      window.location.hash = after ?? '#/';
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'h-9 w-full rounded border border-slate-300 bg-white px-2.5 text-sm focus:border-brand focus:outline-none';
  return (
    <div className="mx-auto mt-10 max-w-sm">
      <h1 className="mb-1 text-xl font-semibold text-slate-900">{mode === 'login' ? 'Sign in to Synq' : 'Create your Synq account'}</h1>
      <p className="mb-4 text-sm text-slate-500">Real-time collaborative lists and tables. Your documents are private to the people you share them with.</p>
      <Card>
        <form onSubmit={submit} className="space-y-3">
          {mode === 'register' && (
            <label className="block text-xs font-medium text-slate-600">Name
              <input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={40} />
            </label>
          )}
          <label className="block text-xs font-medium text-slate-600">Email
            <input className={`${input} mt-1`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </label>
          <label className="block text-xs font-medium text-slate-600">Password {mode === 'register' && <span className="font-normal text-slate-400">(at least 8 characters)</span>}
            <input className={`${input} mt-1`} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 8 : 1} />
          </label>
          {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className="h-9 w-full rounded border border-brand bg-brand text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50">
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>
      </Card>
      <p className="mt-3 text-center text-sm text-slate-600">
        {mode === 'login' ? 'New to Synq?' : 'Already have an account?'}{' '}
        <button className="font-medium text-brand hover:underline" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'Create an account' : 'Sign in'}
        </button>
      </p>
      <p className="mt-6 text-center text-xs text-slate-400">Studying the CRDT? <a className="text-brand hover:underline" href="#/demo">Open the research demos</a> (no account needed).</p>
    </div>
  );
}
