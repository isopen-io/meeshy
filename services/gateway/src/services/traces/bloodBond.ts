/**
 * LE SANG FACE AU MODE FANTÔME (#25217, directive porteur 2026-12-20) — le SEUL
 * site qui dit envers qui le fantôme ne vaut pas.
 *
 * « La configuration fantôme ne s'applique pas au Sang. Si on ne veut pas, on
 * ne rejoint pas de cercle de Sang. » La loi pure (`resolveTraceVisibility`)
 * reçoit `bloodBond` en ENTRÉE ; ce module la résout, pour un ancrage et des
 * autres, en une lecture groupée quel que soit leur nombre :
 *
 * - le niveau effectif RÉEL de la paire vaut `BLOOD` (`niveauxParmi`), jamais
 *   le privilège d'équipe : sans lien réel, il n'y a rien à quitter (même
 *   raison que le verrou du Sang, conformité #20364, C2) ;
 * - aucun blocage, dans un sens ou dans l'autre ;
 * - les deux comptes sont utilisables (`isUsableAccount`).
 *
 * Un mineur du Sang subit les règles du Sang (#25223) : l'âge n'entre pas ici.
 * Le bouclier des mineurs HORS du Sang vit ailleurs et n'est pas lu par ce
 * module. Le lien est symétrique : le même ensemble vaut quel que soit le sens
 * de la trace.
 *
 * FERMÉ : une lecture qui lève rend l'ensemble vide — le fantôme s'applique.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getBlockedUserIdsAmong } from '../../utils/blocking';
import { niveauxParmi, type RelationLevelDb } from '../friendship';
import { ACCOUNT_STATE_SELECT, isUsableAccount } from '../relations/usableAccount';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'bloodBond' });

export type BloodBondDb = RelationLevelDb & Pick<PrismaClient, 'user'>;

export type BloodBondQuery = {
  readonly anchorUserId: string | null | undefined;
  readonly otherUserIds: ReadonlyArray<string>;
};

const NONE: ReadonlySet<string> = new Set();

/**
 * Le même ensemble, dont la PANNE se propage : pour qui doit distinguer « aucun
 * lien » de « lien inconnu ». Tout autre appelant passe par
 * {@link bloodBondedAmong}, qui se ferme.
 */
export async function readBloodBondsAmong(prisma: BloodBondDb, query: BloodBondQuery): Promise<ReadonlySet<string>> {
  const anchor = query.anchorUserId;
  const others = [...new Set(query.otherUserIds)].filter((id) => id && id !== anchor);
  if (!anchor || others.length === 0) return NONE;
  const [levels, blocked, accounts] = await Promise.all([
    Promise.resolve().then(() => niveauxParmi(prisma, anchor, others)),
    Promise.resolve().then(() => getBlockedUserIdsAmong(prisma, anchor, others)),
    Promise.resolve().then(() =>
      prisma.user.findMany({ where: { id: { in: [anchor, ...others] } }, select: { id: true, ...ACCOUNT_STATE_SELECT } }),
    ),
  ]);
  const usable = new Set(accounts.filter((account) => isUsableAccount(account)).map((account) => account.id));
  if (!usable.has(anchor)) return NONE;
  return new Set(others.filter((other) => usable.has(other) && levels.get(other) === 'BLOOD' && !blocked.has(other)));
}

export async function bloodBondedAmong(prisma: BloodBondDb, query: BloodBondQuery): Promise<ReadonlySet<string>> {
  try {
    return await readBloodBondsAmong(prisma, query);
  } catch (error) {
    logger.warn('blood bonds unreadable — ghost mode applies', { count: query.otherUserIds.length, error });
    return NONE;
  }
}
