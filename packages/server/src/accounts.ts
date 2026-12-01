/** Accounts, documents (with members and share link) and metrics snapshots. Memory versions here; MongoDB versions in mongoStore.ts. */

export interface User { id: string; name: string; email: string; passwordHash: string; createdAt: number }
export type Role = 'owner' | 'editor' | 'viewer';
export type SharedRole = 'editor' | 'viewer';
export interface Member { userId: string; role: SharedRole }
export interface DocMeta {
  id: string;
  title: string;
  ownerId: string;
  members: Member[];
  /** Anyone signed in who opens the link gets this role. null = link sharing is off. */
  link: { token: string; role: SharedRole } | null;
  createdAt: number;
  updatedAt: number;
}
export interface MetricSnapshot { at: number; opsAccepted: number; opsDuplicate: number; opsRejected: number; connectedClients: number; joins: number }

export interface UserStore {
  create(user: User): Promise<boolean>; // false if the email is already registered
  byEmail(email: string): Promise<User | null>;
  byId(id: string): Promise<User | null>;
  byIds(ids: string[]): Promise<User[]>;
}
export interface DocStore {
  create(doc: DocMeta): Promise<void>;
  get(id: string): Promise<DocMeta | null>;
  listForUser(userId: string): Promise<DocMeta[]>;
  update(id: string, patch: Partial<Pick<DocMeta, 'title' | 'members' | 'link' | 'updatedAt'>>): Promise<void>;
  delete(id: string): Promise<void>;
  allIds(): Promise<string[]>;
}
export interface MetricStore {
  save(s: MetricSnapshot): Promise<void>;
  recent(limit: number): Promise<MetricSnapshot[]>;
}

export const roleOf = (doc: DocMeta, userId: string): Role | null =>
  doc.ownerId === userId ? 'owner' : (doc.members.find((m) => m.userId === userId)?.role ?? null);

export class MemoryUserStore implements UserStore {
  private users = new Map<string, User>();
  async create(u: User) {
    if ([...this.users.values()].some((x) => x.email === u.email)) return false;
    this.users.set(u.id, u);
    return true;
  }
  async byEmail(email: string) { return [...this.users.values()].find((u) => u.email === email) ?? null; }
  async byId(id: string) { return this.users.get(id) ?? null; }
  async byIds(ids: string[]) { return ids.map((i) => this.users.get(i)).filter((u): u is User => !!u); }
}

export class MemoryDocStore implements DocStore {
  private docs = new Map<string, DocMeta>();
  async create(d: DocMeta) { this.docs.set(d.id, structuredClone(d)); }
  async get(id: string) { const d = this.docs.get(id); return d ? structuredClone(d) : null; }
  async listForUser(userId: string) {
    return [...this.docs.values()].filter((d) => roleOf(d, userId)).map((d) => structuredClone(d)).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async update(id: string, patch: Partial<DocMeta>) { const d = this.docs.get(id); if (d) Object.assign(d, structuredClone(patch)); }
  async delete(id: string) { this.docs.delete(id); }
  async allIds() { return [...this.docs.keys()]; }
}

export class MemoryMetricStore implements MetricStore {
  private rows: MetricSnapshot[] = [];
  async save(s: MetricSnapshot) { this.rows.push(s); if (this.rows.length > 2000) this.rows.shift(); }
  async recent(limit: number) { return this.rows.slice(-limit); }
}
