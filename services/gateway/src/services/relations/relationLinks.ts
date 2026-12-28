/**
 * LIRE un lien (#13933) : ce que `GET /relations` et `GET /relations/:userId` servent,
 * et ce que `POST /relations/:userId/level` rend après avoir baissé.
 *
 * Servi : l'identifiant de l'AUTRE, le niveau effectif, ce que JE lui accorde, la date
 * d'entrée (jamais celle d'une baisse), la progression et l'éligibilité. Jamais servi
 * dans la LISTE : une présence, un cool-down — ni un nom, sauf demandé (`?expand=identity`,
 * #19401, joint par `relationIdentities.ts` : la forme publique seulement).
 *
 * La lecture d'UN lien (`GET /relations/:userId`, #14910) sert en plus `canRaise` :
 * le profil doit savoir s'il propose « Promouvoir ». Ni une baisse ni un refus n'y
 * fuient : le cool-down n'est jamais servi (`raiseBlockedUntil` vaut `null`), et une
 * demande refusée se lit « en attente » pour son émetteur (`raiseOutlookOf`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  relationEntryDate,
  relationLevelIfAtLeast,
  relationPairKey,
  type RelationLevel,
  type RelationLinkView,
  type RelationTransition,
} from '@meeshy/shared/types/relation';
import { amisAcceptes, niveauEffectif, niveauEffectifUniforme } from '../friendship';
import { getBlockRelatedUserIds, isBlockedBetween } from '../../utils/blocking';
import { effectiveLevelOfRow, grantedByUser, type UserRelationRow } from './userRelationWriter';
import { loadProgressByPartner, loadRelationProgress, type RelationProgress, type RelationProgressTarget } from './relationProgress';
import { hasStandingRequest, raiseOutlookOf } from './relationRequestGate';
import type { RelationLinkDetail } from '@meeshy/shared/types/relation-level-response';
import { resolveRelationAccess } from '@meeshy/shared/utils/relation-access';
import { isPlatformTeam } from '@meeshy/shared/types/role-types';
import { ACCOUNT_STATE_SELECT, USABLE_ACCOUNT_WHERE, isUsableAccount, lawRoleOf } from './usableAccount';

export type { RelationLinkView };

export type RelationLinksDb = Pick<PrismaClient, 'friendRequest' | 'userRelation' | 'pairInteractionDay' | 'user'>;

/** Plafond d'une liste de cercles : bien au-delà du réel, il borne la lecture sans paginer. */
export const MAX_RELATION_LINKS = 500;

type LinkRow = UserRelationRow;

const LINK_SELECT = {
  id: true, userLowId: true, userHighId: true, grantedByLow: true, grantedByHigh: true, levelSince: true, transitions: true,
} as const;

const asTransitions = (row: LinkRow): RelationTransition[] =>
  (row.transitions ?? []).flatMap((t) =>
    t.at instanceof Date && typeof t.actorId === 'string'
      ? [{ actorId: t.actorId, from: t.from as RelationLevel, to: t.to as RelationLevel, at: t.at }]
      : [],
  );

const sinceOf = (row: LinkRow | null, level: RelationLevel): string | null =>
  row ? (relationEntryDate(asTransitions(row), level)?.toISOString() ?? null) : null;

function viewOf(params: {
  readonly otherId: string;
  readonly level: RelationLevel;
  readonly granted: RelationLevel;
  readonly row: LinkRow | null;
  readonly progress: RelationProgress | undefined;
}): RelationLinkView {
  const { progress } = params;
  const belongs = relationLevelIfAtLeast(params.level, 'ACQUAINTANCE') !== null;
  return {
    userId: params.otherId,
    effectiveLevel: params.level,
    grantedByMe: params.granted,
    since: sinceOf(params.row, params.level),
    progress: {
      activeWeeks: progress?.series.activeWeeks ?? 0,
      needed: progress?.series.needed ?? null,
      missing: belongs ? [] : (progress?.acquaintance.missing ?? []),
    },
    eligibleFor: progress?.series.eligibleFor ?? null,
  };
}

/** Ce qu'un lien sous blocage laisse lire : rien (la loi d'accès rend PUBLIC, raison `blocked`). */
const blockedView = (otherId: string): RelationLinkView => ({
  userId: otherId,
  effectiveLevel: 'PUBLIC',
  grantedByMe: 'PUBLIC',
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

/**
 * Les comptes UTILISABLES parmi `ids` (#19571) : un compte suspendu, désactivé ou
 * supprimé en attente de purge garde ses lignes `UserRelation` — sa réactivation
 * rend le niveau d'avant — mais aucune lecture de cercle ne le sert.
 */
async function usableAmong(prisma: RelationLinksDb, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.user.findMany({ where: { id: { in: [...ids] }, ...USABLE_ACCOUNT_WHERE }, select: { id: true } });
  return new Set(rows.map((row) => row.id.toLowerCase()));
}

/**
 * La vue SERVIE d'un lien : celle de `loadRelationLink`, fermée comme un inconnu
 * quand l'autre compte n'est plus utilisable (#19571). Le lien réel reste celui que
 * les effets d'une baisse lisent ; seule la réponse se ferme.
 */
export async function servedRelationLink(prisma: RelationLinksDb, link: RelationLinkView): Promise<RelationLinkView> {
  const usable = await usableAmong(prisma, [link.userId]);
  return usable.has(link.userId.toLowerCase()) ? link : blockedView(link.userId);
}

export async function loadRelationLink(
  prisma: RelationLinksDb,
  params: { viewerId: string; otherId: string; now: Date },
): Promise<RelationLinkView> {
  const { viewerId, otherId, now } = params;
  if (await isBlockedBetween(prisma, viewerId, otherId)) return blockedView(otherId);
  const [level, row] = await Promise.all([
    niveauEffectif(prisma, viewerId, otherId),
    prisma.userRelation.findUnique({ where: { userLowId_userHighId: relationPairKey(viewerId, otherId) }, select: LINK_SELECT }),
  ]);
  const link: LinkRow | null = row;
  const progress = (
    await loadProgressByPartner(prisma, { userId: viewerId, targets: [{ otherId, level, levelSince: link?.levelSince ?? null }], now })
  ).get(otherId);

  return viewOf({ otherId, level, granted: link ? grantedByUser(link, viewerId) : 'PUBLIC', row: link, progress });
}

const pairAccounts = (prisma: Pick<RelationLinksDb, 'user'>, viewerId: string, otherId: string) =>
  prisma.user.findMany({ where: { id: { in: [viewerId, otherId] } }, select: { id: true, role: true, ...ACCOUNT_STATE_SELECT } });
type PairAccount = Awaited<ReturnType<typeof pairAccounts>>[number];

const personAmong = (people: readonly PairAccount[], id: string): PairAccount | undefined =>
  people.find((candidate) => candidate.id.toLowerCase() === id.toLowerCase());

/**
 * Le niveau auquel la LOI juge les outils de cercle d'une paire (#16623). Il ne s'écarte du lien
 * qu'entre deux comptes de l'équipe, si bien qu'il n'apprend aucun rôle à un utilisateur ordinaire. Entre
 * deux comptes de l'équipe, il est jugé sans le blocage ni l'âge : il ne dit ni l'un ni l'autre, et c'est
 * l'action (Bring, talkie) que la loi refuse ensuite. Un compte inutilisable se lit comme un inconnu (#19571).
 */
function accessLevelOf(params: {
  readonly viewerId: string;
  readonly otherId: string;
  readonly blocked: boolean;
  readonly level: RelationLevel;
  readonly people: readonly PairAccount[];
}): RelationLevel {
  const { viewerId, otherId, blocked, level, people } = params;
  if (!isUsableAccount(personAmong(people, otherId))) return 'PUBLIC';
  const viewerRole = lawRoleOf(personAmong(people, viewerId));
  const targetRole = lawRoleOf(personAmong(people, otherId));
  const teamPair = isPlatformTeam(viewerRole) && isPlatformTeam(targetRole);
  return resolveRelationAccess({
    viewerId,
    targetId: otherId,
    grantedByViewer: level,
    grantedByTarget: level,
    sharesCommunity: false,
    blockedEitherWay: blocked && !teamPair,
    viewerMinor: 'unknown',
    targetMinor: 'unknown',
    viewerRole,
    targetRole,
    feature: 'bring',
    consent: 'granted',
  }).effectiveLevel;
}

/** `accessLevel` seul, pour qui ne lit pas le lien (#26646) : la même loi, les trois mêmes lectures sans condition. */
export async function loadRelationAccessLevel(
  prisma: RelationLinksDb,
  params: { readonly viewerId: string; readonly otherId: string },
): Promise<RelationLevel> {
  const { viewerId, otherId } = params;
  const [blocked, level, people] = await Promise.all([
    isBlockedBetween(prisma, viewerId, otherId),
    niveauEffectifUniforme(prisma, viewerId, otherId),
    pairAccounts(prisma, viewerId, otherId),
  ]);
  return accessLevelOf({ viewerId, otherId, blocked, level, people });
}

/**
 * UN lien, tel que le profil le gère (#14910) : la vue de `GET /relations`, `canRaise`
 * et `raiseBlockedUntil`.
 *
 * Toutes les lectures partent, SANS condition l'une de l'autre : blocage, niveau
 * (`niveauEffectifUniforme`), ligne, demande en suspens, puis la série. Sous
 * Connaissance — bloqué, inconnu, aucun lien, lien quitté —, la réponse est la vue
 * vide : ni le contenu ni le nombre de requêtes ne disent un blocage ou un cool-down.
 *
 * `accessLevel` (#16623) est le niveau auquel la LOI juge les outils de cercle de la
 * paire, à côté du LIEN (`effectiveLevel`) : voir {@link accessLevelOf}.
 */
export async function loadRelationLinkDetail(
  prisma: RelationLinksDb,
  params: { viewerId: string; otherId: string; now: Date },
): Promise<RelationLinkDetail> {
  const { viewerId, otherId, now } = params;
  const [blocked, level, row, standingRequest, people] = await Promise.all([
    isBlockedBetween(prisma, viewerId, otherId),
    niveauEffectifUniforme(prisma, viewerId, otherId),
    prisma.userRelation.findUnique({ where: { userLowId_userHighId: relationPairKey(viewerId, otherId) }, select: LINK_SELECT }),
    hasStandingRequest(prisma, { requesterId: viewerId, otherId }),
    pairAccounts(prisma, viewerId, otherId),
  ]);
  const link: LinkRow | null = row;
  const progress = await loadRelationProgress(prisma, {
    userA: viewerId, userB: otherId, level, levelSince: link?.levelSince ?? null, now,
  });

  const accessLevel = accessLevelOf({ viewerId, otherId, blocked, level, people });

  // #19571 — un compte inutilisable se lit comme un inconnu : la même vue, aucun outil promis.
  if (!isUsableAccount(personAmong(people, otherId))) {
    return { ...blockedView(otherId), canRaise: false, raiseBlockedUntil: null, accessLevel };
  }
  if (blocked || relationLevelIfAtLeast(level, 'ACQUAINTANCE') === null) {
    return { ...blockedView(otherId), effectiveLevel: blocked ? 'PUBLIC' : level, canRaise: false, raiseBlockedUntil: null, accessLevel };
  }
  const view = viewOf({ otherId, level, granted: link ? grantedByUser(link, viewerId) : 'FRIEND', row: link, progress });
  return {
    ...view,
    ...raiseOutlookOf({ currentLevel: level, eligibleFor: view.eligibleFor, standingRequest, now }),
    accessLevel,
  };
}

const otherOf = (row: UserRelationRow, viewerId: string): string => (row.userLowId === viewerId ? row.userHighId : row.userLowId);

/** Du cercle le plus proche au plus large : ce que CHACUN des deux doit avoir accordé (l'effectif est le plus bas des deux). */
const NEAREST_FIRST: readonly (readonly RelationLevel[])[] = [['BLOOD'], ['CLOSE', 'BLOOD'], ['FRIEND', 'CLOSE', 'BLOOD'], ['ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD']];

/**
 * Les lignes d'un compte, au plus {@link MAX_RELATION_LINKS}. Au-delà, les cercles les plus proches
 * passent d'abord (#26686) : cette liste décide aussi des états lus à la connexion, SOS compris, et une
 * coupe sans ordre pouvait taire un Sang. Le compte ordinaire garde sa lecture unique.
 */
async function nearestLinkRows(prisma: RelationLinksDb, viewerId: string): Promise<{ readonly rows: LinkRow[]; readonly truncated: boolean }> {
  const mine = [{ userLowId: viewerId }, { userHighId: viewerId }];
  const rows = (await prisma.userRelation.findMany({
    where: { OR: mine }, select: LINK_SELECT, take: MAX_RELATION_LINKS + 1,
  })) as LinkRow[];
  if (rows.length <= MAX_RELATION_LINKS) return { rows, truncated: false };

  const tiers = (await Promise.all(NEAREST_FIRST.map((levels) =>
    prisma.userRelation.findMany({
      where: { OR: mine, grantedByLow: { in: [...levels] }, grantedByHigh: { in: [...levels] } },
      select: LINK_SELECT,
      orderBy: { id: 'asc' },
      take: MAX_RELATION_LINKS,
    })))) as LinkRow[][];
  const nearest = [...new Map([...tiers.flat(), ...rows].map((row) => [row.id, row] as const)).values()].slice(0, MAX_RELATION_LINKS);
  return { rows: nearest, truncated: true };
}

/** Mes cercles : les liens d'au moins Connaissance, sans les personnes bloquées ni les comptes inutilisables (#19571). */
export async function listRelationLinks(
  prisma: RelationLinksDb,
  params: { viewerId: string; now: Date },
): Promise<RelationLinkView[]> {
  return (await readRelationLinks(prisma, params)).links;
}

/** La même liste, qui dit en plus si le plafond l'a coupée (#26686). */
export async function readRelationLinks(
  prisma: RelationLinksDb,
  params: { viewerId: string; now: Date },
): Promise<{ readonly links: RelationLinkView[]; readonly truncated: boolean }> {
  const { viewerId, now } = params;
  const [{ rows, truncated }, blocked, legacyFriends] = await Promise.all([
    nearestLinkRows(prisma, viewerId),
    getBlockRelatedUserIds(prisma, viewerId),
    amisAcceptes(prisma, viewerId, { limit: MAX_RELATION_LINKS }),
  ]);

  const known = new Map(rows.map((row) => [otherOf(row, viewerId), row] as const));
  const belonging = rows
    .map((row) => ({ otherId: otherOf(row, viewerId), row, level: effectiveLevelOfRow(row) }))
    .filter(({ level }) => relationLevelIfAtLeast(level, 'ACQUAINTANCE') !== null);
  // Les amis d'avant les cercles, que le rattrapage n'a pas encore écrits en lien : ils
  // se lisent Ami (l'ancienne loi), et aucun n'est perdu entre le déploiement et lui.
  const awaiting = legacyFriends
    .filter((id) => !known.has(id))
    .map((otherId) => ({ otherId, row: null as LinkRow | null, level: 'FRIEND' as RelationLevel }));

  const candidates = [...belonging, ...awaiting].filter(({ otherId }) => !blocked.has(otherId));
  const usable = await usableAmong(prisma, candidates.map(({ otherId }) => otherId));
  const entries = candidates.filter(({ otherId }) => usable.has(otherId.toLowerCase()));
  const targets: RelationProgressTarget[] = entries.map(({ otherId, row, level }) => ({
    otherId, level, levelSince: row?.levelSince ?? null,
  }));
  const progress = await loadProgressByPartner(prisma, { userId: viewerId, targets, now });

  const links = entries.map(({ otherId, row, level }) =>
    viewOf({ otherId, level, granted: row ? grantedByUser(row, viewerId) : 'FRIEND', row, progress: progress.get(otherId) }),
  );
  return { links, truncated };
}
