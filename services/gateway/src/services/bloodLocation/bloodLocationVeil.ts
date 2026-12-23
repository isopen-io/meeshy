/**
 * CE QUI MASQUE LA POSITION D'UN SANG, ET CE QUI NE LA MASQUE PLUS (#20361, directive porteur du
 * 2026-11-22) : le fantôme GLOBAL (`User.locationGhostAt`) et le fantôme CIBLÉ
 * (`RelationFeatureSetting.ghostAt`, sur la ligne de l'ÉMETTEUR) ne masquent plus rien à un Sang
 * pour qui l'émetteur a donné l'accord au palier, à la version courante (`bloodBundleAcceptedOf`) :
 * entre Sangs, on ne se cache plus, on redescend. Avant cet accord, le fantôme reste appliqué
 * (décision par défaut B, #20367 : un refus déjà donné n'est pas lu comme un accord).
 *
 * Le juge UNIQUE de ce verdict (#25222, décision porteur du 2026-12-20) : le fantôme global coupe
 * toute émission de position pour tous, SAUF pour le Sang qui tient le verrou et que la protection
 * C7 n'écarte pas. La position continue, la carte, l'historique, le signal et la proximité le lisent
 * ici, et le partage temporaire, « Tu es où ? », « dispo pour un appel » et la batterie ouverte par
 * un partage le lisent par {@link globalGhostSparedAmong}.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isProgrammingError } from '../messaging/programmingError';
import { bloodBundleAcceptedOf } from '../relations/relationConsent';
import { bloodLocksAmong, type BloodLockDb } from '../relations/bloodLock';

export type VeilDb = BloodLockDb;

const BUNDLE_SELECT = { bloodBundleAcceptedAt: true, bloodBundleVersion: true } as const;

const NOBODY: ReadonlySet<string> = new Set();

export async function inGlobalGhost(prisma: Pick<PrismaClient, 'user'>, ownerId: string): Promise<boolean> {
  const row = await prisma.user.findUnique({ where: { id: ownerId }, select: { locationGhostAt: true } });
  return row?.locationGhostAt != null;
}

type LockSide = 'owner' | 'reader';

/**
 * Parmi `claimed` (ceux dont l'appelant vient de lire l'accord de l'émetteur), ceux pour qui le verrou
 * TIENT maintenant (Sang réel, aucun blocage, version courante, en lecture groupée) et que la protection
 * d'un mineur n'écarte pas (C7 : son accord n'épargne personne). Une ligne d'accord ne suffit jamais.
 */
async function sparedAmong(prisma: VeilDb, params: { readonly subjectId: string; readonly subjectIs: LockSide; readonly claimed: readonly string[] }): Promise<ReadonlySet<string>> {
  const locks = await bloodLocksAmong(prisma, { subjectId: params.subjectId, otherIds: params.claimed, subjectIs: params.subjectIs, acceptanceReadByCaller: true });
  return new Set(params.claimed.filter((other) => locks.locked.has(other) && !locks.minorProtected.has(other)));
}

/** Les émetteurs parmi `ownerIds` qui masquent aujourd'hui leur position à `viewerId`. */
export async function ownersHidingFrom(prisma: VeilDb, viewerId: string, ownerIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (ownerIds.length === 0) return new Set();
  const [owners, rows] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...ownerIds] } }, select: { id: true, locationGhostAt: true } }),
    prisma.relationFeatureSetting.findMany({ where: { ownerId: { in: [...ownerIds] }, otherId: viewerId }, select: { ownerId: true, ghostAt: true, ...BUNDLE_SELECT } }),
  ]);
  const global = owners.filter((row) => row.locationGhostAt != null);
  const accepted = await sparedAmong(prisma, { subjectId: viewerId, subjectIs: 'reader', claimed: rows.filter(bloodBundleAcceptedOf).map((row) => row.ownerId) });
  const targeted = rows.filter((row) => row.ghostAt != null).map((row) => row.ownerId);
  return new Set([...global.map((row) => row.id), ...targeted].filter((id) => !accepted.has(id)));
}

/**
 * Le voile du point que `ownerId` enregistre : ses fantômes ciblés (`hidden`) et, en fantôme
 * GLOBAL, une liste d'AUTORISATION (`onlyTo`) — les seuls Sangs pour qui il a donné l'accord au
 * palier. Jamais une liste d'exclusion tirée d'un instantané des lecteurs : un lecteur absent de
 * l'instantané (tronqué, hors drapeau, devenu Sang après coup) serait servi (fail-open).
 * `everyone` : en fantôme global, personne n'est autorisé (rien ne doit être rangé).
 */
export type PointVeil = {
  readonly hidden: ReadonlySet<string>;
  readonly onlyTo: ReadonlySet<string> | null;
  readonly everyone: boolean;
};

export const veilAllows = (veil: PointVeil, readerId: string): boolean =>
  !veil.hidden.has(readerId) && (veil.onlyTo === null || veil.onlyTo.has(readerId));

export async function pointVeilOf(prisma: VeilDb, ownerId: string): Promise<PointVeil> {
  const [owner, rows] = await Promise.all([
    prisma.user.findUnique({ where: { id: ownerId }, select: { locationGhostAt: true } }),
    prisma.relationFeatureSetting.findMany({ where: { ownerId, OR: [{ ghostAt: { not: null } }, { bloodBundleAcceptedAt: { not: null } }] }, select: { otherId: true, ghostAt: true, ...BUNDLE_SELECT } }),
  ]);
  const global = owner?.locationGhostAt != null;
  const accepted = await sparedAmong(prisma, { subjectId: ownerId, subjectIs: 'owner', claimed: rows.filter(bloodBundleAcceptedOf).map((row) => row.otherId) });
  const targeted = rows.filter((row) => row.ghostAt != null && !accepted.has(row.otherId)).map((row) => row.otherId);
  if (!global) return { hidden: new Set(targeted), onlyTo: null, everyone: false };
  return { hidden: new Set(targeted), onlyTo: accepted, everyone: accepted.size === 0 };
}

/** Un juge qui ne conclut pas n'épargne personne : le fantôme coupe. Une erreur de CODE remonte. */
async function failClosed(judge: () => Promise<ReadonlySet<string>>): Promise<ReadonlySet<string>> {
  try {
    return await judge();
  } catch (error) {
    if (isProgrammingError(error)) throw error;
    return NOBODY;
  }
}

export type GlobalGhostSpareParams = {
  /** La personne commune ; `subjectIs` dit si elle ÉMET la position (`owner`) ou si elle la LIT (`reader`). */
  readonly subjectId: string;
  readonly subjectIs: LockSide;
  readonly otherIds: readonly string[];
};

/**
 * Parmi `otherIds`, ceux que le fantôme GLOBAL de l'émetteur n'atteint pas, que l'émetteur soit en
 * fantôme ou non : l'appelant croise avec `User.locationGhostAt`. Les lectures partent SANS condition
 * sur le fantôme, donc pour un lecteur hors verrou « en fantôme » et « m'exclut » coûtent le même nombre
 * de lectures (la seule ligne d'accord lue ici est celle de l'ÉMETTEUR, indépendante des deux).
 */
export function globalGhostSparedAmong(prisma: VeilDb, params: GlobalGhostSpareParams): Promise<ReadonlySet<string>> {
  const otherIds = [...new Set(params.otherIds)].filter((id) => id && id !== params.subjectId);
  if (!params.subjectId || otherIds.length === 0) return Promise.resolve(NOBODY);
  const asOwner = params.subjectIs === 'owner';
  return failClosed(async () => {
    const rows = await prisma.relationFeatureSetting.findMany({
      where: asOwner
        ? { ownerId: params.subjectId, otherId: { in: otherIds }, bloodBundleAcceptedAt: { not: null } }
        : { ownerId: { in: otherIds }, otherId: params.subjectId, bloodBundleAcceptedAt: { not: null } },
      select: { ownerId: true, otherId: true, ...BUNDLE_SELECT },
    });
    const claimed = rows.filter(bloodBundleAcceptedOf).map((row) => (asOwner ? row.otherId : row.ownerId));
    return sparedAmong(prisma, { subjectId: params.subjectId, subjectIs: params.subjectIs, claimed });
  });
}

/** Tous les lecteurs que le fantôme global de `ownerId` n'atteint pas : ce que son ENTRÉE ne leur retire pas. */
export function readersSparedByGlobalGhost(prisma: VeilDb, ownerId: string): Promise<ReadonlySet<string>> {
  if (!ownerId) return Promise.resolve(NOBODY);
  return failClosed(async () => {
    const rows = await prisma.relationFeatureSetting.findMany({ where: { ownerId, bloodBundleAcceptedAt: { not: null } }, select: { otherId: true, ...BUNDLE_SELECT } });
    return sparedAmong(prisma, { subjectId: ownerId, subjectIs: 'owner', claimed: rows.filter(bloodBundleAcceptedOf).map((row) => row.otherId) });
  });
}
