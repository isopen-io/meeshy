/**
 * « Mes liens » sert la portée de chaque lien (#19497) : la courbe des 7
 * derniers jours UTC et le nombre de pays distincts — agrégats seuls.
 *
 * Le témoin monte la VRAIE route `GET /tracking-links/user/me` avec les VRAIS
 * schémas de réponse (aucun double de `api-schemas` en `additionalProperties:
 * true`, qui laisserait passer les deux champs sans les prouver au fil).
 * Seuls l'authentification et Prisma sont doublés.
 *
 * Le double de `trackingLinkClick.aggregateRaw` ÉVALUE le pipeline reçu
 * (`$match`, `$facet`, `$group`, `$project`, `$sort`, `$count`, `$limit`)
 * sur des lignes de clic en mémoire : un faux qui rendrait des comptes posés
 * verdirait sur une fenêtre, un filtre d'appelant ou un pays vide oubliés.
 * `trackingLinkClick.findMany` n'est jamais appelé : aucune ligne brute ne
 * doit être rapatriée pour fabriquer des agrégats (#4391).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn().mockImplementation(() => ({
    recordActivity: jest.fn(() => Promise.resolve()),
  })),
}));

const registeredContext = (id: string) => ({
  type: 'registered' as const,
  isAuthenticated: true,
  userId: id,
  hasFullAccess: true,
  registeredUser: { id, username: id, role: 'USER' },
});

const anonymousContext = {
  type: 'anonymous' as const,
  isAuthenticated: false,
  userId: 'anon-session',
  hasFullAccess: false,
  anonymousUser: null,
  registeredUser: null,
};

jest.mock('../../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn().mockReturnValue(async (req: { headers: Record<string, string | undefined>; authContext: unknown }) => {
    const userId = req.headers['x-test-user'];
    req.authContext = userId ? registeredContext(userId) : anonymousContext;
  }),
  isRegisteredUser: jest.fn().mockImplementation((ctx: { type?: string }) => ctx?.type === 'registered'),
  UnifiedAuthRequest: {},
}));

import { registerCreationRoutes } from '../../../../routes/tracking-links/creation';

const CALLER = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439022';
const LINK_A = '507f1f77bcf86cd7994390a1';
const LINK_B = '507f1f77bcf86cd7994390b2';
const LINK_C = '507f1f77bcf86cd7994390c3';

type Doc = Record<string, unknown>;

type ClickRow = {
  readonly trackingLinkId: string;
  readonly clickedAt: Date;
  readonly country: string | null;
  readonly redirectStatus: string;
  readonly ipAddress: string;
  readonly userAgent: string;
};

/** Minuit UTC du jour courant, et le jour `offset` (négatif = passé) à `hour` UTC. */
const utcMidnight = (): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

const day = (offset: number, hour = 12, minute = 0): Date =>
  new Date(utcMidnight().getTime() + offset * 86_400_000 + hour * 3_600_000 + minute * 60_000);

const click = (trackingLinkId: string, clickedAt: Date, country: string | null, redirectStatus = 'confirmed'): ClickRow => ({
  trackingLinkId,
  clickedAt,
  country,
  redirectStatus,
  ipAddress: '203.0.113.99',
  userAgent: 'Mozilla/5.0 (secret fingerprint)',
});

const makeLink = (id: string, createdBy: string, createdAt: Date, extra: Doc = {}): Doc => ({
  id,
  token: `tok-${id.slice(-4)}`,
  name: `Lien ${id.slice(-4)}`,
  campaign: null,
  source: null,
  medium: null,
  originalUrl: `https://example.com/${id.slice(-4)}`,
  shortUrl: `https://meeshy.me/l/tok-${id.slice(-4)}`,
  createdBy,
  conversationId: null,
  messageId: null,
  targetType: 'EXTERNAL',
  targetId: null,
  totalClicks: 0,
  uniqueClicks: 0,
  countUnique: true,
  isActive: true,
  expiresAt: null,
  lastClickedAt: null,
  createdAt,
  updatedAt: createdAt,
  ...extra,
});

// ─── Le double `aggregateRaw` : il évalue le pipeline, il ne le devine pas ───

const plain = (value: unknown): unknown => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object' && value !== null && '$oid' in value) return (value as Doc).$oid;
  if (typeof value === 'object' && value !== null && '$date' in value) return Date.parse(String((value as Doc).$date));
  return value;
};

const matchesCondition = (value: unknown, condition: unknown): boolean => {
  if (typeof condition !== 'object' || condition === null || '$oid' in (condition as Doc) || '$date' in (condition as Doc)) {
    return plain(value) === plain(condition);
  }
  return Object.entries(condition as Doc).every(([operator, operand]) => {
    switch (operator) {
      case '$in': return (operand as unknown[]).map(plain).includes(plain(value));
      case '$nin': return !(operand as unknown[]).map(plain).includes(plain(value));
      case '$eq': return plain(value) === plain(operand);
      case '$ne': return plain(value) !== plain(operand);
      case '$gte': return value != null && (plain(value) as number) >= (plain(operand) as number);
      case '$gt': return value != null && (plain(value) as number) > (plain(operand) as number);
      case '$lte': return value != null && (plain(value) as number) <= (plain(operand) as number);
      case '$lt': return value != null && (plain(value) as number) < (plain(operand) as number);
      case '$exists': return (value !== undefined) === operand;
      default: throw new Error(`opérateur non évalué : ${operator}`);
    }
  });
};

const matchesFilter = (doc: Doc, filter: Doc): boolean =>
  Object.entries(filter).every(([field, condition]) => {
    if (field === '$and') return (condition as Doc[]).every((branch) => matchesFilter(doc, branch));
    if (field === '$or') return (condition as Doc[]).some((branch) => matchesFilter(doc, branch));
    return matchesCondition(doc[field], condition);
  });

const evalExpression = (expr: unknown, doc: Doc): unknown => {
  if (typeof expr === 'string') return expr.startsWith('$') ? doc[expr.slice(1)] : expr;
  if (typeof expr !== 'object' || expr === null) return expr;
  const obj = expr as Doc;
  if ('$dateToString' in obj) {
    const spec = obj.$dateToString as Doc;
    const date = evalExpression(spec.date, doc) as Date;
    if (spec.format === '%Y-%m-%d') return date.toISOString().slice(0, 10);
    if (spec.format === '%H') return String(date.getUTCHours()).padStart(2, '0');
    throw new Error(`format $dateToString non évalué : ${String(spec.format)}`);
  }
  if ('$ifNull' in obj) {
    const [first, fallback] = obj.$ifNull as [unknown, unknown];
    return evalExpression(first, doc) ?? evalExpression(fallback, doc);
  }
  return Object.fromEntries(Object.entries(obj).map(([key, value]) => [key, evalExpression(value, doc)]));
};

const oidOf = (field: string, value: unknown): unknown =>
  field === 'trackingLinkId' && typeof value === 'string' ? { $oid: value } : value;

function groupRows(rows: readonly Doc[], spec: Doc): Doc[] {
  const idSpec = spec._id;
  const accumulators = Object.entries(spec).filter(([key]) => key !== '_id');
  const groups = new Map<string, { key: unknown; values: Map<string, unknown> }>();
  for (const row of rows) {
    const key: unknown =
      typeof idSpec === 'string' && idSpec.startsWith('$')
        ? oidOf(idSpec.slice(1), row[idSpec.slice(1)])
        : Object.fromEntries(
            Object.entries(idSpec as Doc).map(([field, expr]) => [field, oidOf(field, evalExpression(expr, row))]),
          );
    const label = JSON.stringify(key);
    const existing = groups.get(label) ?? { key, values: new Map<string, unknown>() };
    for (const [name, accumulator] of accumulators) {
      const acc = accumulator as Doc;
      if ('$sum' in acc) {
        const delta = acc.$sum === 1 ? 1 : (evalExpression(acc.$sum, row) as number);
        existing.values.set(name, ((existing.values.get(name) as number | undefined) ?? 0) + delta);
      } else if ('$addToSet' in acc) {
        const set = (existing.values.get(name) as unknown[] | undefined) ?? [];
        const value = evalExpression(acc.$addToSet, row);
        if (!set.some((seen) => JSON.stringify(seen) === JSON.stringify(value))) set.push(value);
        existing.values.set(name, set);
      } else if ('$push' in acc) {
        const list = (existing.values.get(name) as unknown[] | undefined) ?? [];
        list.push(evalExpression(acc.$push, row));
        existing.values.set(name, list);
      } else {
        throw new Error(`accumulateur non évalué : ${JSON.stringify(accumulator)}`);
      }
    }
    groups.set(label, existing);
  }
  return [...groups.values()].map(({ key, values }) => ({ _id: key, ...Object.fromEntries(values) }));
}

function projectRows(rows: readonly Doc[], spec: Doc): Doc[] {
  return rows.map((row) => {
    const out: Doc = {};
    if (spec._id !== 0 && '_id' in row) out._id = row._id;
    for (const [field, value] of Object.entries(spec)) {
      if (field === '_id') continue;
      if (value === 1 || value === true) out[field] = row[field];
      else if (value === 0 || value === false) continue;
      else if (typeof value === 'object' && value !== null && '$size' in (value as Doc)) {
        out[field] = ((row[String(((value as Doc).$size as string).slice(1))] as unknown[] | undefined) ?? []).length;
      } else throw new Error(`projection non évaluée : ${field} = ${JSON.stringify(value)}`);
    }
    return out;
  });
}

function runStages(rows: readonly Doc[], stages: readonly Doc[]): Doc[] {
  return stages.reduce<Doc[]>((docs, stage) => {
    const [name, operand] = Object.entries(stage)[0] as [string, unknown];
    switch (name) {
      case '$match': return docs.filter((doc) => matchesFilter(doc, operand as Doc));
      case '$group': return groupRows(docs, operand as Doc);
      case '$project': return projectRows(docs, operand as Doc);
      case '$sort':
        return [...docs].sort((a, b) =>
          Object.entries(operand as Doc).reduce<number>((verdict, [field, direction]) => {
            if (verdict !== 0) return verdict;
            const left = plain(a[field]) as number | string;
            const right = plain(b[field]) as number | string;
            return left < right ? -(direction as number) : left > right ? direction as number : 0;
          }, 0),
        );
      case '$count': return docs.length === 0 ? [] : [{ [String(operand)]: docs.length }];
      case '$limit': return docs.slice(0, operand as number);
      case '$facet':
        return [Object.fromEntries(Object.entries(operand as Record<string, Doc[]>).map(([branch, branchStages]) => [branch, runStages(docs, branchStages)]))];
      default: throw new Error(`étape non évaluée : ${name}`);
    }
  }, [...rows]);
}

const evaluateAggregate = (clicks: readonly ClickRow[], pipeline: readonly Doc[]): Doc[] =>
  runStages(clicks.map((clickRow) => ({ ...clickRow })), pipeline);

// ─── Fabrique ────────────────────────────────────────────────────────────────

const apps: FastifyInstance[] = [];

async function buildApp(links: readonly Doc[], clicks: readonly ClickRow[]) {
  const aggregateRaw = jest.fn(async (args: { pipeline: Doc[] }) => evaluateAggregate(clicks, args.pipeline));
  const trackingLinkClickFindMany = jest.fn().mockResolvedValue([]);
  const trackingLinkFindMany = jest.fn(async (args?: { where?: Doc; skip?: number; take?: number }) => {
    const filtered = links
      .filter((link) => args?.where?.createdBy === undefined || link.createdBy === args.where.createdBy)
      .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
    return filtered.slice(args?.skip ?? 0, args?.take === undefined ? undefined : (args.skip ?? 0) + args.take);
  });
  const trackingLinkCount = jest.fn(async (args?: { where?: Doc }) =>
    links.filter((link) => args?.where?.createdBy === undefined || link.createdBy === args.where.createdBy).length);

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    trackingLink: { findMany: trackingLinkFindMany, count: trackingLinkCount },
    trackingLinkClick: { aggregateRaw, findMany: trackingLinkClickFindMany },
  } as never);
  await registerCreationRoutes(app);
  await app.ready();
  apps.push(app);
  return { app, aggregateRaw, trackingLinkFindMany, trackingLinkClickFindMany };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const getMe = (app: FastifyInstance, user: string | undefined, query = '') =>
  app.inject({ method: 'GET', url: `/tracking-links/user/me${query}`, headers: user ? { 'x-test-user': user } : {} });

const servedLinks = (res: { json: () => { data: { trackingLinks: Doc[] } } }): Doc[] => res.json().data.trackingLinks;

function walk(value: unknown, visit: (node: Doc) => void): void {
  if (Array.isArray(value)) value.forEach((entry) => walk(entry, visit));
  else if (typeof value === 'object' && value !== null) {
    visit(value as Doc);
    Object.values(value as Doc).forEach((entry) => walk(entry, visit));
  }
}

const dateToStringTimezones = (pipeline: unknown): unknown[] => {
  const zones: unknown[] = [];
  walk(pipeline, (node) => { if ('$dateToString' in node) zones.push((node.$dateToString as Doc).timezone); });
  return zones;
};

const clickedAtGteBounds = (pipeline: unknown): string[] => {
  const bounds: string[] = [];
  walk(pipeline, (node) => {
    const condition = node.clickedAt as Doc | undefined;
    if (condition && '$gte' in condition) {
      const bound = condition.$gte as Doc | Date;
      bounds.push(bound instanceof Date ? bound.toISOString() : String((bound as Doc).$date));
    }
  });
  return bounds;
};

const inLinkIds = (pipeline: unknown): string[] => {
  const ids: string[] = [];
  walk(pipeline, (node) => {
    const condition = node.trackingLinkId as Doc | undefined;
    if (condition && typeof condition === 'object' && '$in' in condition) {
      ids.push(...(condition.$in as Doc[]).map((entry) => String(entry.$oid)));
    }
  });
  return ids;
};

describe('GET /tracking-links/user/me — la portée des 7 jours (#19497)', () => {
  it('7 entrées, plus ancien d’abord, zéros et borne UTC', async () => {
    const { app, aggregateRaw, trackingLinkClickFindMany } = await buildApp(
      [makeLink(LINK_A, CALLER, day(0, 18)), makeLink(LINK_B, CALLER, day(-1, 18))],
      [
        click(LINK_A, day(-7, 23, 59), 'FR'), // hors fenêtre : exclu de la courbe
        click(LINK_A, day(-6, 0), 'FR'),
        click(LINK_A, day(-6, 12), 'FR'),
        click(LINK_A, day(-4, 9), 'SN'),
        click(LINK_A, day(-2, 10), 'FR'),
        click(LINK_A, day(-2, 11), 'FR'),
        click(LINK_A, day(-2, 12), 'SN'),
        click(LINK_A, day(0, 0, 30), 'FR'),
        click(LINK_A, day(0, 23, 30), 'SN'),
        click(LINK_B, day(-6, 8), 'DE'),
        click(LINK_B, day(0, 8), 'DE'),
      ],
    );
    const res = await getMe(app, CALLER);
    expect(res.statusCode).toBe(200);
    expect(servedLinks(res).map((link) => [link.id, link.dailyClicks])).toEqual([
      [LINK_A, [2, 0, 1, 0, 3, 0, 2]],
      [LINK_B, [1, 0, 0, 0, 0, 0, 1]],
    ]);
    expect(aggregateRaw).toHaveBeenCalledTimes(1);
    expect(trackingLinkClickFindMany).not.toHaveBeenCalled();
  });

  it('pays distincts, tous clics, null et chaîne vide ignorés', async () => {
    const { app } = await buildApp(
      [makeLink(LINK_A, CALLER, day(0, 18))],
      [
        click(LINK_A, day(0, 10), 'FR', 'confirmed'),
        click(LINK_A, day(0, 11), 'FR', 'pending'), // tous statuts confondus
        click(LINK_A, day(-1, 10), 'SN', 'failed'),
        click(LINK_A, day(-3, 10), 'SN', 'confirmed'),
        click(LINK_A, day(-30, 10), 'DE', 'confirmed'), // hors fenêtre des 7 jours, compté en pays
        click(LINK_A, day(0, 12), '', 'confirmed'),
        click(LINK_A, day(0, 13), null, 'confirmed'),
      ],
    );
    const res = await getMe(app, CALLER);
    expect(res.statusCode).toBe(200);
    const [link] = servedLinks(res);
    expect(link.countryCount).toBe(3);
    expect(link.dailyClicks).toEqual([0, 0, 0, 1, 0, 1, 4]);
    expect(link).not.toHaveProperty('clicksByCountry');
    expect(link).not.toHaveProperty('countries');
    expect(link).not.toHaveProperty('country');
    expect(res.body).not.toContain('203.0.113.99');
  });

  it('lien sans clic → zéros/0', async () => {
    const { app } = await buildApp([makeLink(LINK_A, CALLER, day(0, 18))], []);
    const [link] = servedLinks(await getMe(app, CALLER));
    expect(link.dailyClicks).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(link.countryCount).toBe(0);
  });

  it('page vide → aucune agrégation', async () => {
    const { app, aggregateRaw } = await buildApp([], []);
    const res = await getMe(app, CALLER);
    expect(res.statusCode).toBe(200);
    expect(servedLinks(res)).toEqual([]);
    expect(aggregateRaw).not.toHaveBeenCalled();
  });

  it('seul l’appelant, seule la page', async () => {
    const { app, aggregateRaw, trackingLinkFindMany } = await buildApp(
      [
        makeLink(LINK_C, OTHER, day(0, 20)), // le plus récent, mais d’un tiers
        makeLink(LINK_A, CALLER, day(0, 18)),
        makeLink(LINK_B, CALLER, day(-1, 18)),
      ],
      [click(LINK_A, day(0, 10), 'FR'), click(LINK_B, day(0, 10), 'SN'), click(LINK_C, day(0, 10), 'DE')],
    );
    const res = await getMe(app, CALLER, '?limit=1&offset=0');
    expect(res.statusCode).toBe(200);
    expect(servedLinks(res).map((link) => link.id)).toEqual([LINK_A]);
    expect(trackingLinkFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { createdBy: CALLER } }));
    expect(aggregateRaw).toHaveBeenCalledTimes(1);
    const [[{ pipeline }]] = aggregateRaw.mock.calls as unknown as Array<[{ pipeline: Doc[] }]>;
    expect(inLinkIds(pipeline)).toEqual([LINK_A]);
  });

  it('un visiteur sans compte ne reçoit rien et n’agrège rien', async () => {
    const { app, aggregateRaw } = await buildApp([makeLink(LINK_A, CALLER, day(0, 18))], [click(LINK_A, day(0, 10), 'FR')]);
    const res = await getMe(app, undefined);
    expect(res.statusCode).toBe(403);
    expect(aggregateRaw).not.toHaveBeenCalled();
  });

  it('fil : deux champs ajoutés, aucune ligne brute', async () => {
    const { app, aggregateRaw } = await buildApp(
      [makeLink(LINK_A, CALLER, day(0, 18), { internalNote: 'ne-sort-pas' })],
      [click(LINK_A, day(0, 10), 'FR')],
    );
    const res = await getMe(app, CALLER);
    expect(res.statusCode).toBe(200);
    const [link] = servedLinks(res);
    expect(link.token).toBe('tok-90a1');
    expect(link.originalUrl).toBe('https://example.com/90a1');
    expect(link.dailyClicks).toHaveLength(7);
    expect(link.dailyClicks.every((count: unknown) => typeof count === 'number')).toBe(true);
    expect(typeof link.countryCount).toBe('number');
    expect(link).not.toHaveProperty('internalNote');
    expect(link).not.toHaveProperty('ipAddress');
    expect(link).not.toHaveProperty('clickedAt');
    expect(res.body).not.toContain('ne-sort-pas');
    expect(res.body).not.toContain('203.0.113.99');
    expect(res.body).not.toContain('secret fingerprint');

    const [[{ pipeline }]] = aggregateRaw.mock.calls as unknown as Array<[{ pipeline: Doc[] }]>;
    expect(dateToStringTimezones(pipeline)).toEqual(expect.arrayContaining(['UTC']));
    expect(dateToStringTimezones(pipeline).every((zone) => zone === 'UTC')).toBe(true);
    expect(clickedAtGteBounds(pipeline)).toContain(new Date(utcMidnight().getTime() - 6 * 86_400_000).toISOString());
  });
});
