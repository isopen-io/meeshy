/**
 * LES COLLÈGUES DE L'ÉQUIPE d'un compte (#16623, correction porteur 2026-11-08).
 *
 * Entre deux comptes de l'équipe (ANALYST, AUDIT, MODERATOR, ADMIN, BIGBOSS), TOUTES les features de
 * cercle s'ouvrent sans lien (`RELATION_TEAM_CLOSED_FEATURES` ne garde que la
 * Connaissance automatique). La loi (`resolveRelationAccess`) juge une PAIRE ; les
 * énumérateurs d'audience (« à qui pousser ? », « quels auteurs dans mes cercles ? »)
 * partent des LIENS (`comptesAuMoins`, `comptesLies`) et ne verraient jamais un collègue
 * sans lien. Ce module leur donne l'autre moitié de l'ensemble : les collègues, élus
 * par la loi elle-même (`pairAccessAmong`) — rôles des deux côtés, âge déclaré, blocage,
 * compte parti — et jamais par une comparaison de rôles écrite ici.
 *
 * Un sujet qui n'est pas de l'équipe n'a aucun collègue : une seule lecture de son compte.
 */
import type { PrismaClient, UserRole } from '@meeshy/shared/prisma/client';
import { GlobalUserRole, isPlatformTeam } from '@meeshy/shared/types/role-types';
import type { RelationFeature } from '@meeshy/shared/utils/relation-levels';
import { pairAccessAmong, type PairAccessDb, type PairAccessSubject } from './pairAccess';
import { ACCOUNT_STATE_SELECT, isUsableTeamAccount, type AccountState } from './usableAccount';

/**
 * Les rôles de l'équipe : `isPlatformTeam` est la seule définition. `GlobalUserRole` reprend
 * valeur pour valeur l'énumération `UserRole` du schéma (garde de types partagés) ; l'assertion
 * évite de lire l'énumération Prisma à l'exécution.
 */
const TEAM_ROLES = Object.values(GlobalUserRole).filter(isPlatformTeam) as unknown as UserRole[];

/**
 * Borne de l'AUDIENCE d'un compte de l'équipe : l'équipe est petite, et une base mal peuplée (un rôle
 * posé à tort sur une foule) ne fait jamais partir un éventail plus large que cette fenêtre. La borne
 * est voulue (#20923) ; la fenêtre est STABLE — les plus petits identifiants utilisables —, et seuls
 * des comptes utilisables y comptent. Le SOLDE d'une sortie, lui, ne s'arrête à aucune borne
 * (`teamAccountIds`) : il couvre toujours cette audience.
 */
export const TEAM_PEERS_LIMIT = 500;

/** Taille d'une page des lectures de l'équipe : une lecture bornée, répétée jusqu'à la fin ou jusqu'à la borne. */
export const TEAM_ACCOUNTS_PAGE = 500;

export type TeamPeersDb = Pick<PrismaClient, 'user'>;

type TeamRow = { readonly id: string; readonly role: UserRole } & AccountState;

/**
 * Les comptes de l'équipe dans l'ordre des identifiants, page après page, jusqu'à ce que `enough`
 * dise stop ou que l'équipe soit lue. Une page qui échoue LÈVE ; une base qui n'avance pas arrête.
 */
async function readTeamPages(
  prisma: TeamPeersDb,
  options: { readonly activeOnly: boolean; readonly enough: (gathered: readonly TeamRow[]) => boolean },
): Promise<readonly TeamRow[]> {
  const from = async (after: string | null, gathered: readonly TeamRow[]): Promise<readonly TeamRow[]> => {
    const rows: readonly TeamRow[] = await prisma.user.findMany({
      where: {
        role: { in: [...TEAM_ROLES] },
        ...(options.activeOnly ? { isActive: true } : {}),
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: { id: true, role: true, ...ACCOUNT_STATE_SELECT },
      orderBy: { id: 'asc' },
      take: TEAM_ACCOUNTS_PAGE,
    });
    const all = [...gathered, ...rows];
    const last = rows.at(-1);
    const advances = last !== undefined && (after === null || last.id > after);
    return rows.length < TEAM_ACCOUNTS_PAGE || !advances || options.enough(all) ? all : from(last.id, all);
  };
  return from(null, []);
}

/** Le compte `subjectId` est-il un compte UTILISABLE de l'équipe ? Une lecture. */
export async function isTeamAccount(prisma: TeamPeersDb, subjectId: string): Promise<boolean> {
  if (!subjectId) return false;
  const self = await prisma.user.findUnique({ where: { id: subjectId }, select: { role: true, ...ACCOUNT_STATE_SELECT } });
  return isUsableTeamAccount(self);
}

/**
 * Les comptes utilisables de l'équipe autres que `subjectId`, si lui-même en est un ;
 * `[]` sinon. Ce sont des CANDIDATS : la loi dit lesquels s'ouvrent. Au plus
 * `TEAM_PEERS_LIMIT`, les plus petits identifiants d'abord.
 */
export async function teamPeerCandidates(prisma: TeamPeersDb, subjectId: string): Promise<readonly string[]> {
  if (!(await isTeamAccount(prisma, subjectId))) return [];
  const usable = (rows: readonly TeamRow[]) => rows.filter((row) => row.id !== subjectId && isUsableTeamAccount(row));
  const rows = await readTeamPages(prisma, { activeOnly: true, enough: (gathered) => usable(gathered).length >= TEAM_PEERS_LIMIT });
  return usable(rows).slice(0, TEAM_PEERS_LIMIT).map((row) => row.id);
}

/**
 * Les comptes qui portent un rôle de l'équipe, quel que soit leur état : ceux dont les
 * cercles rangent un collègue, donc ceux qu'un changement de rôle ou de compte doit
 * faire oublier (`forgetTeamCircles`), et les émetteurs qu'un lecteur parti doit
 * quitter (`formerEmittersOf`). L'ensemble ENTIER, jamais une fenêtre (#20866) : un
 * collègue non énuméré garderait le compte parti dans son registre « servie à ».
 * Lu page après page, dans l'ordre des identifiants ; une page qui échoue LÈVE.
 */
export async function teamAccountIds(prisma: TeamPeersDb): Promise<readonly string[]> {
  const rows = await readTeamPages(prisma, { activeOnly: false, enough: () => false });
  return [...new Set(rows.map((row) => row.id))];
}

/**
 * Les collègues que la loi ADMET pour `feature` auprès de `subjectId`, sans lien :
 * l'ensemble que les énumérateurs ajoutent à celui des liens réels. `subjectIs` dit
 * le sens, comme chez `pairAccessAmong`. Une lecture qui échoue LÈVE : l'appelant ferme.
 */
export async function teamPeersAdmitted(
  prisma: PairAccessDb,
  params: { readonly feature: RelationFeature; readonly subjectId: string; readonly subjectIs: PairAccessSubject },
): Promise<readonly string[]> {
  const candidates = await teamPeerCandidates(prisma, params.subjectId);
  if (candidates.length === 0) return [];
  const verdicts = await pairAccessAmong(prisma, { ...params, otherIds: candidates });
  return candidates.filter((id) => verdicts.get(id)?.allowed === true);
}
