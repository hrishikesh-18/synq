import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Kept for compatibility: content is rendered without entrance animation. */
export function Reveal({ children, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  return <div className={className}>{children}</div>;
}

export function Card({ title, subtitle, right, children, className = '', id }: { title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; id?: string; reveal?: boolean }) {
  return (
    <section id={id} className={`rounded-md border border-slate-200 bg-white ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
          <div>
            {title && <h3 className="text-[13px] font-semibold text-slate-900">{title}</h3>}
            {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

const TONES = {
  green: 'border-emerald-300 text-emerald-800 bg-white',
  red: 'border-red-300 text-red-700 bg-white',
  amber: 'border-amber-300 text-amber-800 bg-white',
  blue: 'border-blue-300 text-blue-700 bg-white',
  gray: 'border-slate-300 text-slate-600 bg-white',
  purple: 'border-slate-300 text-slate-600 bg-white',
};
export type Tone = keyof typeof TONES;
export function Badge({ tone = 'gray', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-px text-[11px] font-medium ${TONES[tone]}`}>{children}</span>;
}

const DOT = { green: 'bg-emerald-600', amber: 'bg-amber-500', red: 'bg-red-600', gray: 'bg-slate-400' };
export function Dot({ tone }: { tone: keyof typeof DOT; ping?: boolean }) {
  return <span className={`inline-block h-2 w-2 rounded-full ${DOT[tone]}`} />;
}

export function Btn({ children, onClick, tone = 'default', disabled, title, className = '' }: { children: ReactNode; onClick?: () => void; tone?: 'default' | 'primary' | 'danger' | 'ghost'; disabled?: boolean; title?: string; className?: string }) {
  const styles = {
    default: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
    primary: 'border border-brand bg-brand text-white hover:bg-brand-dark',
    danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
    ghost: 'border border-transparent text-slate-600 hover:bg-slate-100',
  }[tone];
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick} className={`h-7 rounded px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}>
      {children}
    </button>
  );
}

export function AnimatedNumber({ value, decimals = 0, suffix = '' }: { value: number; decimals?: number; suffix?: string }) {
  return <>{value.toFixed(decimals)}{suffix}</>;
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="rounded border border-slate-200 bg-white px-3 py-2">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mono text-base font-semibold ${tone === 'red' ? 'text-red-700' : tone === 'green' ? 'text-emerald-700' : 'text-slate-900'}`}>
        {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
      </div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex select-none items-center gap-2 text-xs text-slate-700">
      <span className={`flex h-4 w-7 items-center rounded-full p-0.5 ${checked ? 'justify-end bg-brand' : 'justify-start bg-slate-300'}`}>
        <span className="h-3 w-3 rounded-full bg-white" />
      </span>
      {label}
    </button>
  );
}

export function Callout({ tone = 'blue', title, children }: { tone?: 'blue' | 'amber' | 'green'; title?: string; children: ReactNode }) {
  const c = { blue: 'border-l-blue-600', amber: 'border-l-amber-500', green: 'border-l-emerald-600' }[tone];
  return (
    <div className={`rounded-r border border-l-4 border-slate-200 bg-white px-3 py-2 text-[13px] leading-5 text-slate-700 ${c}`}>
      {title && <div className="mb-0.5 text-xs font-semibold text-slate-900">{title}</div>}
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle }: { title: string; subtitle?: ReactNode; frs?: string[] }) {
  return (
    <div className="mb-4">
      <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
      {subtitle && <p className="mt-0.5 max-w-3xl text-[13px] text-slate-500">{subtitle}</p>}
    </div>
  );
}

/** Short hex fingerprint: equal states show equal text. */
export function HashSwatch({ hash, label }: { hash?: string; label?: string }) {
  if (!hash) return <span className="text-slate-300">-</span>;
  return <span className="mono text-[11px] text-slate-700" title={hash}>{label ?? hash.slice(0, 12)}</span>;
}

export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[]): { data: T | undefined; error: string | null } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let alive = true;
    const run = async () => {
      try { const d = await ref.current(); if (alive) { setData(d); setError(null); } }
      catch (e) { if (alive) setError((e as Error).message); }
    };
    void run();
    const t = setInterval(run, ms);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}
