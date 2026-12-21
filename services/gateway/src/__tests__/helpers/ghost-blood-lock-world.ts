/**
 * Le monde des témoins du fantôme global face au verrou du Sang (#25222) : un émetteur et un lecteur
 * par cas que le juge doit trancher. Les liens, les comptes et les réglages par personne sont des
 * tables qui ÉVALUENT la clause reçue (`messagingWorld`, `table`) : un `where` faux rend un verdict faux.
 *
 * - `VERROU` : Sang réel, accord au palier à la version courante, aucun blocage — le seul que le fantôme n'atteint pas ;
 * - `SANS_ACCORD` : Sang réel sans accord ;
 * - `AMI` : un accord rangé, mais le lien n'est qu'Ami ;
 * - `BLOQUE` : Sang avec accord, qui a bloqué l'émetteur ;
 * - `MINEUR` : Sang avec accord, mineur déclaré à plus de 5 ans d'écart (protection C7).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { ADULT_BIRTH, MINOR_BIRTH, messagingWorld, table, type CircleLink, type Row } from './messaging-circle-world';

export const EMETTEUR = '6700000000000000000000e1';
export const VERROU = '6700000000000000000000b1';
export const SANS_ACCORD = '6700000000000000000000b2';
export const AMI = '6700000000000000000000f1';
export const BLOQUE = '6700000000000000000000b3';
export const MINEUR = '6700000000000000000000b4';

export const LECTEURS: readonly string[] = [VERROU, SANS_ACCORD, AMI, BLOQUE, MINEUR];

export const T0 = Date.parse('2026-12-20T12:00:00.000Z');

export const ACCORD: Row = { bloodBundleAcceptedAt: new Date('2026-12-01T00:00:00.000Z'), bloodBundleVersion: BLOOD_BUNDLE_VERSION };

const LIENS: readonly CircleLink[] = [
  [EMETTEUR, VERROU, 'BLOOD'],
  [EMETTEUR, SANS_ACCORD, 'BLOOD'],
  [EMETTEUR, AMI, 'FRIEND'],
  [EMETTEUR, BLOQUE, 'BLOOD'],
  [EMETTEUR, MINEUR, 'BLOOD'],
];

export type GhostLockWorldOptions = {
  /** L'émetteur est en fantôme global. Défaut : oui. */
  readonly ghost?: boolean;
  /** Des lignes `RelationFeatureSetting` de plus (un consentement, une exclusion). */
  readonly settings?: readonly Row[];
  /** Des colonnes de plus sur un compte. */
  readonly users?: Readonly<Record<string, Row>>;
};

/** Une seule ligne par paire orientée, comme l'index unique `ownerId_otherId` : une ligne de plus COMPLÈTE celle de l'accord. */
function mergedSettings(rows: readonly Row[]): Row[] {
  const byPair = rows.reduce((pairs, row) => {
    const key = `${String(row.ownerId)}|${String(row.otherId)}`;
    return new Map(pairs).set(key, { ...(pairs.get(key) ?? {}), ...row });
  }, new Map<string, Row>());
  return [...byPair.values()];
}

export function ghostLockWorld(options: GhostLockWorldOptions = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [EMETTEUR, ...LECTEURS].map((id) => ({
      id,
      role: 'USER',
      birthDate: id === MINEUR ? MINOR_BIRTH : ADULT_BIRTH,
      locationGhostAt: id === EMETTEUR && options.ghost !== false ? new Date(T0 - 3_600_000) : null,
      ...(id === BLOQUE ? { blockedUserIds: [EMETTEUR] } : {}),
      ...(options.users?.[id] ?? {}),
    })),
  });
  const rows = table(mergedSettings([...[VERROU, AMI, BLOQUE, MINEUR].map((otherId) => ({ ownerId: EMETTEUR, otherId, ...ACCORD })), ...(options.settings ?? [])]));
  const settings = {
    ...rows,
    findUnique: (args: { where: Row; select?: Record<string, unknown> }) =>
      rows.findUnique({ ...args, where: (args.where.ownerId_otherId as Row | undefined) ?? args.where }),
  };
  const notification = { findRaw: async () => [], deleteMany: async () => ({ count: 0 }) };
  const prisma = { ...world.prisma, relationFeatureSetting: settings, notification } as unknown as PrismaClient;
  return { prisma, world, settings: rows };
}

/** Le même monde, dont la lecture des réglages par personne lève `error` : le juge ne peut pas conclure. */
export function withFailingSettings(prisma: PrismaClient, error: Error): PrismaClient {
  const failing = { findMany: async () => Promise.reject(error), findUnique: async () => Promise.reject(error) };
  return { ...prisma, relationFeatureSetting: { ...prisma.relationFeatureSetting, ...failing } } as unknown as PrismaClient;
}
