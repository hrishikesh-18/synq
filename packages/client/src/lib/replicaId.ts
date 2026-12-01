/**
 * A replica id must be unique per open editor: two tabs of the same account must never share one (their Lamport
 * counters would clash). We hand out "slots" with the Web Locks API: a tab holds its slot until it closes, then the
 * next tab gets the same replica id back, so its saved offline edits are found again. The id starts with the user id,
 * which is what the server checks.
 */
export async function acquireReplicaId(userId: string): Promise<string> {
  const locks = (typeof navigator !== 'undefined' ? navigator.locks : undefined) as LockManager | undefined;
  if (locks) {
    for (let slot = 0; slot < 16; slot++) {
      const got = await new Promise<boolean>((resolve) => {
        void locks.request(`synq-replica-${userId}-${slot}`, { ifAvailable: true }, (lock) => {
          if (!lock) { resolve(false); return undefined; }
          resolve(true);
          return new Promise<void>(() => {}); // hold the slot for the life of the tab
        });
      });
      if (got) return `${userId}-s${slot}`;
    }
  }
  return `${userId}-r${Math.random().toString(36).slice(2, 7)}`;
}
