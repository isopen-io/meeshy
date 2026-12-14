/**
 * Audit #14110 — la file servie par la VRAIE route met-elle la priorité en tête ?
 *
 * Repris de l'auditeur (B1) et resserré par m4 : la route et le service sont
 * réels, seul Prisma est doublé, par une table qui ÉVALUE `where`, `orderBy`,
 * `skip` et `take`. Le palier prioritaire passe en tête quel que soit `sortBy`,
 * du plus ancien au plus récent ; le reste suit le tri demandé.
 *
 * @jest-environment node
 */
import Fastify from 'fastify';
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

import { reportRoutes } from '../../../../routes/admin/reports';
import { priorityFirst } from '../../../../services/reports/priorityQueue';
import { matchesNegation } from '../../../helpers/mongo-where';
import { reportTable, type ReportRow } from '../../../helpers/report-table';

const VIEWER = '507f1f77bcf86cd799439011';

const at = (hour: number) => new Date(Date.UTC(2026, 10, 2, hour));
const row = (id: string, hour: number, priority?: number, status = 'pending'): ReportRow => ({
  id, createdAt: at(hour), status, reportType: 'spam', reportedType: 'user', reportedEntityId: VIEWER,
  ...(priority === undefined ? {} : { priority }),
});

const ROWS: readonly ReportRow[] = [
  row('507f1f77bcf86cd7994390a2', 11, 1),
  row('507f1f77bcf86cd7994390b1', 12, 0),
  row('507f1f77bcf86cd7994390a1', 10, 1, 'under_review'),
  // La clé est POSÉE ici : ces témoins portent sur l'ORDRE de la file. Le
  // document d'AVANT la colonne a son propre describe en bas de fichier (#23683).
  row('507f1f77bcf86cd7994390b2', 13, 0),
  row('507f1f77bcf86cd7994390b3', 9, 0),
];
const [P2, O1, P1, O2, O3] = ROWS.map((r) => r.id);

async function served(url: string): Promise<string[]> {
  const prisma = { report: reportTable(ROWS), user: { findMany: jest.fn<any>().mockResolvedValue([]) } } as any;
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: any) => {
    req.authContext = { isAuthenticated: true, userId: VIEWER, registeredUser: { id: VIEWER, role: 'MODERATOR' } };
  });
  app.decorate('prisma', prisma);
  await app.register(reportRoutes);
  await app.ready();
  const res = await app.inject({ method: 'GET', url });
  await app.close();
  expect(res.statusCode).toBe(200);
  return res.json().data.reports.map((r: { id: string }) => r.id);
}

describe('GET /admin/reports — ordre réel de la file (#14110, MIN-04)', () => {
  it('sans ?sortBy, le palier prioritaire passe en tête, du plus ancien au plus récent', async () => {
    await expect(served('/')).resolves.toEqual([P1, P2, O2, O1, O3]);
  });

  it('avec ?sortBy=createdAt (ce que le web envoie toujours), la priorité reste la première clé', async () => {
    await expect(served('/?sortBy=createdAt&sortOrder=desc')).resolves.toEqual([P1, P2, O2, O1, O3]);
    await expect(served('/?sortBy=createdAt&sortOrder=asc')).resolves.toEqual([P1, P2, O3, O1, O2]);
  });

  it('une page qui chevauche les deux paliers ne perd ni ne double personne', async () => {
    await expect(served('/?offset=1&limit=2')).resolves.toEqual([P2, O2]);
    await expect(served('/?offset=3&limit=2')).resolves.toEqual([O1, O3]);
  });
});

/**
 * ET UN SIGNALEMENT D'AVANT LA COLONNE `priority` N'EST DANS AUCUN PALIER (#23683).
 *
 * Les deux paliers se ferment ENSEMBLE sur une ligne sans la clé : le palier
 * prioritaire demande `priority: { gte: 1 }` (une comparaison n'apparie pas une
 * clé absente) et le palier ordinaire demande `NOT: OPEN_URGENT` (une négation
 * non plus, #8309). Jusqu'à #23682, le double partagé réécrivait cette seconde
 * polarité à la main et APPARIAIT la ligne : le défaut était invisible, et le
 * jeu de ce fichier le portait sans le savoir. Le doc-comment de `priorityQueue.ts` affirmait l'inverse
 * (« un document antérieur se range parmi les ordinaires ») ; il est corrigé.
 *
 * Aucune clause ne peut rattraper la ligne : `priority` est un `Int` NON
 * optionnel (`@default(0)`), donc Prisma n'offre pas `isSet` dessus. Le remède
 * est la REPRISE des lignes, et la migration qui la porte ne s'exécute pas —
 * #23683. Ces témoins s'adressent donc à `priorityFirst`, par un double qui
 * évalue le `where` sans rien réparer.
 */
describe('la file de modération et le document d’avant la colonne `priority` (#23683)', () => {
  const evalue = (row: Record<string, unknown>, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([key, condition]) => {
      if (key === 'AND') return (condition as Record<string, unknown>[]).every((part) => evalue(row, part));
      if (key === 'NOT') return matchesNegation(row, condition, evalue);
      const value = row[key];
      if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
        const op = condition as Record<string, unknown>;
        if ('in' in op) return (op.in as unknown[]).includes(value);
        if ('gte' in op) return value !== undefined && (value as number) >= (op.gte as number);
        return false;
      }
      return value === condition;
    });

  const base = (rows: readonly Record<string, unknown>[]) => ({
    findMany: async (args: { where?: Record<string, unknown>; skip?: number; take?: number }) => {
      const kept = rows.filter((row) => evalue(row, args.where));
      const skip = args.skip ?? 0;
      return kept.slice(skip, skip + (args.take ?? kept.length));
    },
    count: async (args: { where?: Record<string, unknown> }) => rows.filter((row) => evalue(row, args.where)).length,
  });

  const SANS_CLE = [
    { id: P1, status: 'under_review', priority: 1 },
    { id: O1, status: 'pending', priority: 0 },
    { id: O2, status: 'pending' },
  ];

  const servis = async (rows: readonly Record<string, unknown>[]): Promise<string[]> => {
    const { rows: page } = await priorityFirst<{ id: string }>(base(rows) as never, {
      where: {},
      orderBy: { createdAt: 'desc' },
    });
    return page.map((r) => r.id);
  };

  it('la clé ABSENTE le fait disparaître des DEUX paliers', async () => {
    await expect(servis(SANS_CLE)).resolves.toEqual([P1, O1]);
  });

  it('la clé POSÉE à 0 le range parmi les ordinaires — la reprise est bien le remède', async () => {
    const reprise = SANS_CLE.map((r) => (r.id === O2 ? { ...r, priority: 0 } : r));
    await expect(servis(reprise)).resolves.toEqual([P1, O1, O2]);
  });

  it('le TOTAL le compte quand même : la pagination promet une ligne qui ne vient jamais', async () => {
    const { total, rows } = await priorityFirst<{ id: string }>(base(SANS_CLE) as never, {
      where: {},
      orderBy: { createdAt: 'desc' },
    });
    expect(total).toBe(3);
    expect(rows).toHaveLength(2);
  });
});
