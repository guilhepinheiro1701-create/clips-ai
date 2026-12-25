/**
 * A small in-memory stand-in for the Prisma calls the social posting and
 * review services make. Only what they use is modelled: equality, in, not,
 * lte, gte, startsWith and OR in `where`; relation filters are ignored.
 */
export type Row = Record<string, unknown>;
export const db = { tables: {} as Record<string, Row[]>, seq: 0 };

const rowsOf = (name: string) => (db.tables[name] ??= []);

const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'userId_platform_externalId') return matches(row, cond as Row);
    const v = row[k];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as Row;
      if ('in' in c) return (c.in as unknown[]).includes(v);
      if ('not' in c) return v !== c.not;
      if ('lte' in c) return (v as Date) <= (c.lte as Date);
      if ('gte' in c) return (v as Date) >= (c.gte as Date);
      if ('startsWith' in c) return String(v).startsWith(String(c.startsWith));
      return true;
    }
    return v === cond;
  });

/** A clip row as the review service reads it: project and latest render. */
function clipView(id: unknown): Row | null {
  const clip = rowsOf('clip').find((c) => c.id === id);
  if (!clip) return null;
  const renders = rowsOf('renderJob').filter((r) => r.clipId === id);
  return { ...clip, project: { id: 'project-1', name: 'Project' }, renderJobs: renders.slice(-1) };
}

function withIncludes(r: Row, include?: Row): Row {
  const out: Row = { ...r };
  if (!include) return out;
  if (include.account) out.account = rowsOf('socialAccount').find((a) => a.id === r.accountId) ?? null;
  if (include.clip) out.clip = clipView(r.clipId);
  if (include.notes) out.notes = rowsOf('reviewNote').filter((n) => n.itemId === r.id);
  return out;
}

const DEFAULTS: Record<string, Row> = {
  socialPost: { status: 'scheduled' },
  reviewItem: { status: 'pending', message: null, texts: null },
  reviewNote: { status: 'open', resolution: null, resolvedAt: null, atSec: null },
};

function table(name: string) {
  const create = (data: Row) => {
    const now = new Date();
    const row: Row = { id: `${name}-${++db.seq}`, createdAt: now, updatedAt: now, ...DEFAULTS[name], ...data };
    rowsOf(name).push(row);
    return row;
  };
  return {
    findUnique: async ({ where, include }: { where: Row; include?: Row }) => {
      const r = rowsOf(name).find((x) => matches(x, where));
      return r ? withIncludes(r, include) : null;
    },
    findFirst: async ({ where, include, orderBy }: { where: Row; include?: Row; orderBy?: Row }) => {
      let list = rowsOf(name).filter((x) => matches(x, where));
      if (orderBy?.scheduledAt) list = [...list].sort((a, b) => +(a.scheduledAt as Date) - +(b.scheduledAt as Date));
      if (name === 'clip') return list[0] ? clipView(list[0].id) : null;
      return list[0] ? withIncludes(list[0], include) : null;
    },
    findMany: async ({ where, include }: { where?: Row; include?: Row } = {}) =>
      rowsOf(name)
        .filter((x) => matches(x, where))
        .map((r) => withIncludes(r, include)),
    create: async ({ data, include }: { data: Row; include?: Row }) => withIncludes(create(data), include),
    upsert: async ({ where, create: c, update }: { where: Row; create: Row; update: Row }) => {
      const r = rowsOf(name).find((x) => matches(x, where));
      if (r) return Object.assign(r, update, { updatedAt: new Date() });
      return create({ ...(where.key ? { key: where.key } : {}), ...c });
    },
    update: async ({ where, data }: { where: Row; data: Row }) =>
      Object.assign(rowsOf(name).find((x) => matches(x, where))!, data, { updatedAt: new Date() }),
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rowsOf(name).filter((x) => matches(x, where));
      hit.forEach((r) => Object.assign(r, data, { updatedAt: new Date() }));
      return { count: hit.length };
    },
    groupBy: async ({ by, where }: { by: string[]; where?: Row }) => {
      const n = new Map<unknown, number>();
      rowsOf(name).filter((x) => matches(x, where)).forEach((r) => n.set(r[by[0]!], (n.get(r[by[0]!]) ?? 0) + 1));
      return [...n].map(([v, all]) => ({ [by[0]!]: v, _count: { _all: all } }));
    },
    deleteMany: async ({ where }: { where: Row }) => {
      const keep = rowsOf(name).filter((x) => !matches(x, where));
      const count = rowsOf(name).length - keep.length;
      db.tables[name] = keep;
      return { count };
    },
  };
}

export const prisma = {
  appSetting: table('appSetting'),
  socialAccount: table('socialAccount'),
  socialPost: table('socialPost'),
  renderJob: table('renderJob'),
  clip: table('clip'),
  reviewItem: table('reviewItem'),
  reviewNote: table('reviewNote'),
  socialHandle: table('socialHandle'),
  notification: table('notification'),
  musicTrack: table('musicTrack'),
  $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
};
