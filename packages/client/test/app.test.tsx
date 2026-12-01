// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';

MotionGlobalConfig.skipAnimations = true;

vi.mock('socket.io-client', () => {
  const make = () => {
    const s: Record<string, unknown> = { connected: false, on: () => s, emit: () => s, connect: () => s, disconnect: () => s, timeout: () => s };
    return s;
  };
  return { io: () => make() };
});
vi.stubGlobal('fetch', async () => ({ ok: false, json: async () => ({}) }));
vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });

import App from '../src/App';

beforeEach(() => { window.location.hash = '#/demo'; });
afterEach(cleanup);
const tab = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); };

describe('Synq web app (smoke tests)', () => {
  it('opens on the Live Editor (there is no overview page) with all seven tabs', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Live Editor' })).toBeTruthy();
    expect(screen.queryByText('How to use this page')).toBeNull();
    expect(screen.queryByText(/FR\d+/)).toBeNull(); // no requirement badges on any page
    expect(screen.queryByPlaceholderText(/server/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(screen.queryByText(/structured and nested data/)).toBeNull();
    for (const name of ['Live Editor', 'Conflict Lab', 'Operation Journey', 'Server Inspector', 'Dashboard', 'Adversarial Tests', 'Benchmark vs Yjs']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Overview' })).toBeNull();
  });

  it('opens every tab without crashing', async () => {
    render(<App />);
    await tab('Conflict Lab'); expect(await screen.findByRole('heading', { name: 'Conflict Lab' })).toBeTruthy();
    await tab('Operation Journey'); expect(await screen.findByRole('heading', { name: 'Operation Journey' })).toBeTruthy();
    await tab('Server Inspector'); expect(await screen.findByRole('heading', { name: 'Server Inspector' })).toBeTruthy();
    await tab('Dashboard'); await waitFor(() => expect(screen.queryByText('Convergence Dashboard') ?? screen.queryByText('Server not reachable')).toBeTruthy());
    await tab('Adversarial Tests'); expect(await screen.findByRole('heading', { name: 'Adversarial Tests' })).toBeTruthy();
    await tab('Benchmark vs Yjs'); expect(await screen.findByRole('heading', { name: 'Benchmark vs Yjs' })).toBeTruthy();
    await tab('Live Editor'); expect(await screen.findByRole('heading', { name: 'Live Editor' })).toBeTruthy();
  });

  it('Conflict Lab: every scenario can be played and both copies converge', async () => {
    render(<App />);
    await tab('Conflict Lab');
    await screen.findByRole('heading', { name: 'Conflict Lab' });
    expect(screen.getByText('Converged: both copies are identical ✓')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run all steps' }));
    expect(screen.getByText(/operation\(s\) still in the network/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Deliver all (reverse order)' }));
    expect(screen.getByText('Converged: both copies are identical ✓')).toBeTruthy();
    expect(await screen.findByText(/Why this result/)).toBeTruthy();

    const scenarios = screen.getAllByTestId('scenario');
    expect(scenarios.length).toBeGreaterThanOrEqual(10);
    for (const s of scenarios) {
      fireEvent.click(s);
      const all = screen.queryByRole('button', { name: 'Run all steps' });
      if (all) fireEvent.click(all);
      else fireEvent.click(screen.getAllByRole('button').find((b) => /^Alice adds/.test(b.textContent ?? ''))!);
      fireEvent.click(screen.getByRole('button', { name: 'Deliver all' }));
      expect(screen.getByText('Converged: both copies are identical ✓')).toBeTruthy();
    }
  });

  it('Operation Journey: steps through the whole journey and ends converged', async () => {
    render(<App />);
    await tab('Operation Journey');
    await screen.findByRole('heading', { name: 'Operation Journey' });
    expect(screen.getByText('1 · You edit')).toBeTruthy();
    const next = () => fireEvent.click(screen.getByRole('button', { name: /Next step/ }));
    next(); expect(await screen.findByText('2 · Give it a unique ID')).toBeTruthy();
    expect(screen.getByText(/new operation ID = 2@alice/)).toBeTruthy();
    next(); next(); next();
    expect(await screen.findByText('5 · The server checks it and logs it')).toBeTruthy();
    for (let i = 0; i < 4; i++) next();
    expect(await screen.findByText('9 · Both copies are identical')).toBeTruthy();
    expect(screen.getByText(/identical → converged/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(await screen.findByText('8 · Bob merges it')).toBeTruthy();
  });

  it('Operation Journey: out-of-order mode shows the pending buffer', async () => {
    render(<App />);
    await tab('Operation Journey');
    await screen.findByRole('heading', { name: 'Operation Journey' });
    fireEvent.click(screen.getByRole('switch', { name: /Out-of-order delivery/ }));
    const next = () => fireEvent.click(screen.getByRole('button', { name: /Next step/ }));
    for (let i = 0; i < 6; i++) next();
    expect(await screen.findByText('7 · Bob checks the dependencies')).toBeTruthy();
    expect(screen.getByText(/held in the pending buffer \(1 pending\)/)).toBeTruthy();
    next();
    expect(await screen.findByText(/buffered .* applied automatically/)).toBeTruthy();
    expect(screen.getByText(/pending on Bob: 0/)).toBeTruthy();
  });

  it('Adversarial Tests: runs randomized shuffled deliveries and reports convergence', async () => {
    render(<App />);
    await tab('Adversarial Tests');
    fireEvent.click(await screen.findByRole('button', { name: /Run 60 randomized runs/ }));
    await waitFor(() => expect(screen.getByText(/All 60 runs converged/)).toBeTruthy(), { timeout: 20000 });
  });

  it('Benchmark: runs the four workloads', async () => {
    render(<App />);
    await tab('Benchmark vs Yjs');
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'Small' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run benchmark' }));
    await waitFor(() => expect(screen.getByText('Grid: fill a table')).toBeTruthy(), { timeout: 20000 });
    expect(within(document.body).getAllByText(/× (faster|slower)/).length).toBe(4);
  });
});
