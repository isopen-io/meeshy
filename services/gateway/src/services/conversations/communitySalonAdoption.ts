import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { applyCommunityAdmission } from './communityMembershipSync';
import { communityGuardsItsSalons, exitCommunitySalonsOf, type SalonExitDeps } from './communitySalonExit';
import { PARTICIPATION_VIVANTE, participationEstVivante } from '@meeshy/shared/utils/participation-vivante';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { scheduleCommunityAddedAnnouncement } from '../notifications/community-added';
import type { CommunityMemberAnnounce } from '../community-member-broadcast';
import { ADDABLE_ACCOUNT_WHERE } from '../relations/usableAccount';
import { memberIsActive } from '../community-activity-reads';
import { entriesWrittenBefore } from '../community-member-entry';
import type { CommunityAdditionVerdict, UndoableCommunityAddition } from '../../utils/community-addition-budget';

const logger = enhancedLogger.child({ module: 'CommunitySalonAdoption' });

export type SalonAdoptionPrisma = Pick<PrismaClient, 'community' | 'conversation' | 'participant' | 'communityMember' | 'communityJoinRequest' | 'user'>;

export type SalonAdoptionRequest = {
  readonly communityId: string;
  readonly createdBy: string;
  /**
   * #16739 — la communauté s'éteint (désactivation) : qui entre garde sa place
   * dans les salons, mais n'est prévenu d'aucun ajout — ni bannière
   * `community_added`, ni `community:member-joined` — à une communauté que
   * plus personne ne lit.
   */
  readonly quiet?: true;
};

/**
 * Une bascule qui ferme les salons : une communauté PUBLIQUE qui devient
 * privée. Déjà privée, ses portes tenaient la loi (#16695) ; redevenue
 * publique, ses salons s'ouvrent et personne n'a à entrer ni à sortir.
 */
export function isBecomingPrivate(change: { readonly before: boolean; readonly requested: boolean | undefined }): boolean {
  return change.before === false && change.requested === true;
}

type CommunityGuardState = { readonly isPrivate: boolean; readonly isActive: boolean };

/**
 * #16739 — un geste qui REFERME les salons : la communauté les garde après
 * (`communityGuardsItsSalons` : privée, ou désactivée) ET le geste a fermé
 * une porte — elle devient privée (vivante ou non : une désactivée rendue
 * privée, ou réactivée et rendue privée d'un même geste, passe aussi par la
 * loi, ses portes n'ayant jamais fait sortir qui était déjà là), ou une
 * PUBLIQUE vivante est désactivée. Une privée désactivée tenait déjà la loi
 * depuis sa bascule ; une communauté rouverte ne fait entrer ni sortir personne.
 */
export function isBecomingGuarded(
  before: CommunityGuardState,
  requested: { readonly isPrivate?: boolean; readonly isActive?: boolean },
): boolean {
  const after = { isPrivate: requested.isPrivate ?? before.isPrivate, isActive: requested.isActive ?? before.isActive };
  const becomesPrivate = !before.isPrivate && after.isPrivate;
  const deactivatesPublic = before.isActive && !after.isActive && !before.isPrivate;
  return communityGuardsItsSalons(after) && (becomesPrivate || deactivatesPublic);
}

/**
 * QUI ENTRE DANS LA COMMUNAUTÉ quand elle devient privée (#16723).
 *
 * Les salons d'une communauté privée sont réservés à ses membres (#16695).
 * La bascule ferme la porte aux nouveaux venus ; elle ne retire pas en silence
 * une conversation à qui y était déjà. Chaque occupant INSCRIT et actif d'un
 * salon (clos compris : une archive se lit par sa seule ligne `Participant`)
 * qui n'a JAMAIS été membre y entre donc, sous l'autorité du créateur — la
 * loi de `planCommunityAdmission` : compte vivant, aucun blocage avec le
 * créateur dans un sens ou dans l'autre. Le créateur n'est jamais réinscrit :
 * il revient dans ses salons sans ligne (#16703).
 *
 * Un ANCIEN membre (ligne inactive : il est parti, ou l'équipe l'a retiré
 * d'une communauté encore publique) n'est pas réinscrit : la bascule ne défait
 * ni un départ ni un retrait. Il sort des salons, comme il en serait sorti si
 * la communauté avait été privée au moment de son départ (#16704). Un
 * participant BANNI d'un salon n'y lit plus rien (`PARTICIPATION_VIVANTE`) :
 * il n'entre pas par lui.
 *
 * Écrit AVANT la bascule : une panne laisse la communauté publique, intacte,
 * et la requête rejouable. Rend ceux qui ne peuvent pas entrer, pour qu'ils
 * SORTENT des salons une fois la bascule écrite (`exitSalonOutsiders`).
 * Les invités sans compte et les bots ne sont pas des membres possibles : ils
 * ne sont ni lus ni touchés.
 */
export async function admitSalonOccupants(
  prisma: SalonAdoptionPrisma,
  request: SalonAdoptionRequest,
  announce: CommunityMemberAnnounce,
): Promise<readonly string[]> {
  const admission = await admitSalonOccupantsUnderBudget(prisma, request, announce, async () => ALLOWED);
  return admission.kind === 'admitted' ? admission.outsiders : [];
}

/** Ce que la bascule fait de ses occupants : ils entrent (et les autres sortiront), ou le budget refuse tout. */
export type SalonOccupantAdmission =
  /** `admitted` : ceux que cette passe a fait entrer — une seconde passe ne les fait jamais sortir (#20705). */
  | { readonly kind: 'admitted'; readonly outsiders: readonly string[]; readonly admitted?: readonly string[] }
  /** `outsiders` : tous ceux que la bascule ne fait pas entrer — après une bascule déjà écrite, ils sortent. */
  | { readonly kind: 'refused'; readonly verdict: CommunityAdditionVerdict; readonly outsiders: readonly string[] };

/**
 * Débite les personnes que la bascule va faire entrer, AVANT toute écriture.
 * `saturated` (#20705) : celles que le budget n'admet pas sans refuser le
 * geste — elles n'entrent pas et sortent des salons, comme un compte non
 * ajoutable.
 */
export type SalonOccupantBudget = (
  entrants: readonly string[],
) => Promise<CommunityAdditionVerdict & { readonly saturated?: readonly string[]; readonly rendre?: UndoableCommunityAddition['rendre'] }>;

const ALLOWED: CommunityAdditionVerdict = { allowed: true, retryAfter: 0 };
const SILENT: CommunityMemberAnnounce = () => undefined;

/**
 * `admitSalonOccupants` sous le budget des ajouts sans accord (#20694) : faire
 * entrer les occupants des salons, c'est les ajouter à la communauté. Le budget
 * se paie au nombre d'ENTRANTS (un ancien membre ne revient pas, un compte non
 * ajoutable sort : ni l'un ni l'autre n'est ajouté) ; refusé, rien n'est écrit
 * et la bascule ne se fait pas.
 */
export async function admitSalonOccupantsUnderBudget(
  prisma: SalonAdoptionPrisma,
  request: SalonAdoptionRequest,
  announce: CommunityMemberAnnounce,
  spend: SalonOccupantBudget,
): Promise<SalonOccupantAdmission> {
  const salons = await prisma.conversation.findMany({
    where: { communityId: request.communityId },
    select: { id: true },
  });
  if (salons.length === 0) return { kind: 'admitted', outsiders: [] };

  const occupants = (await readSalonOccupants(prisma, salons.map((salon) => salon.id)))
    .filter((userId) => userId !== request.createdBy);
  if (occupants.length === 0) return { kind: 'admitted', outsiders: [] };

  const rows = await prisma.communityMember.findMany({
    where: { communityId: request.communityId, userId: { in: occupants } },
    select: { id: true, userId: true, leftAt: true },
  });
  const rowOf = new Map(
    [...rows].sort((a, b) => Number(memberIsActive(a)) - Number(memberIsActive(b))).map((row) => [row.userId, row]),
  );
  const former = occupants.filter((userId) => {
    const row = rowOf.get(userId);
    return row !== undefined && !memberIsActive(row);
  });
  const strangers = occupants.filter((userId) => !rowOf.has(userId));
  if (strangers.length === 0) return { kind: 'admitted', outsiders: former };

  const addable = await addableUnderCreator(prisma, request.createdBy, strangers);
  const candidates = strangers.filter((userId) => addable.has(userId));
  const verdict: Awaited<ReturnType<SalonOccupantBudget>> = candidates.length > 0 ? await spend(candidates) : ALLOWED;
  if (!verdict.allowed) return { kind: 'refused', verdict, outsiders: [...former, ...strangers] };
  const saturated = new Set(verdict.saturated ?? []);
  const admitted = candidates.filter((userId) => !saturated.has(userId));
  if (admitted.length === 0) return { kind: 'admitted', outsiders: [...former, ...strangers] };
  // #18052 — qui entre l'apprend, au nom du créateur dont l'autorité l'a fait entrer.
  const tellEntered = (recipientIds: readonly string[]): void => {
    if (request.quiet || recipientIds.length === 0) return;
    scheduleCommunityAddedAnnouncement(prisma, { communityId: request.communityId, actorId: request.createdBy, recipientIds });
  };
  try {
    await applyCommunityAdmission(prisma, request.communityId, {
      kind: 'admitted',
      reactivations: [],
      creations: admitted.map((userId) => ({ userId, role: 'member' as const, via: 'invited' as const })),
    }, request.quiet ? SILENT : announce);
  } catch (error) {
    // #20705 — le débit de qui n'est pas entré se rend, sinon l'essai suivant trouverait ces personnes saturées.
    const entered = entriesWrittenBefore(error);
    await verdict.rendre?.(entered).catch(() => undefined);
    tellEntered(entered);
    throw error;
  }
  tellEntered(admitted);
  return { kind: 'admitted', admitted, outsiders: [...former, ...strangers.filter((userId) => !admitted.includes(userId))] };
}

/** La taille d'une page d'occupants (#16740) : une grande communauté ne se charge jamais d'un bloc. */
export const SALON_OCCUPANT_PAGE = 1000;

/**
 * Les occupants INSCRITS et vivants des salons (#16740), lus par pages de
 * `SALON_OCCUPANT_PAGE` en suivant l'identifiant de ligne : seule la liste des
 * comptes distincts reste en mémoire, jamais les lignes d'une communauté de
 * dix mille occupants d'un coup.
 */
async function readSalonOccupants(
  prisma: SalonAdoptionPrisma,
  salonIds: string[],
  after?: string,
  seen: ReadonlySet<string> = new Set(),
): Promise<readonly string[]> {
  const page = await prisma.participant.findMany({
    where: { conversationId: { in: salonIds }, type: 'user', ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true, isActive: true, bannedAt: true },
    orderBy: { id: 'asc' },
    take: SALON_OCCUPANT_PAGE,
    ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
  });
  const next = new Set([
    ...seen,
    ...page.filter((o) => participationEstVivante(o)).flatMap((o) => (o.userId ? [o.userId] : [])),
  ]);
  if (page.length < SALON_OCCUPANT_PAGE) return [...next];
  return readSalonOccupants(prisma, salonIds, page[page.length - 1].id, next);
}

/**
 * La loi d'`isAddableUser` PAR PERSONNE (là où `planCommunityAdmission` la
 * rend pour tout un lot) : un refus n'arrête pas la bascule, il fait sortir
 * celui qu'il vise. Trois lectures pour tout le lot.
 */
async function addableUnderCreator(
  prisma: SalonAdoptionPrisma,
  createdBy: string,
  userIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const ids = [...userIds];
  const living = await prisma.user.findMany({
    where: { id: { in: ids }, ...ADDABLE_ACCOUNT_WHERE },
    select: { id: true },
    take: ids.length,
  });
  const creator = await prisma.user.findUnique({ where: { id: createdBy }, select: { blockedUserIds: true } });
  const blockedByCreator = new Set(creator?.blockedUserIds ?? []);
  const blockingCreator = await prisma.user.findMany({
    where: { id: { in: ids }, blockedUserIds: { has: createdBy } },
    select: { id: true },
    take: ids.length,
  });
  const blocking = new Set(blockingCreator.map((user) => user.id));
  return new Set(
    living.map((user) => user.id).filter((id) => !blockedByCreator.has(id) && !blocking.has(id)),
  );
}

/**
 * La bascule ÉCRITE, une seconde passe d'admission rattrape qui est entré
 * dans un salon entre la première passe et l'écriture (la communauté était
 * encore publique) ; puis tous ceux qui ne peuvent pas entrer sortent. Ne
 * rejette jamais.
 *
 * La seconde passe paie le MÊME budget que la première (#20694) : sans quoi des
 * ajouts au salon lancés pendant la bascule entraient en masse sans débit. La
 * bascule étant écrite, un retardataire que le budget refuse SORT des salons —
 * il ne peut pas entrer sans payer. Sans `spend` (la bascule de l'équipe,
 * dispensée), la passe n'est pas bornée.
 */
export async function closeSalonsAfterSwitch(
  deps: SalonExitDeps & { readonly prisma: SalonAdoptionPrisma; readonly announce: CommunityMemberAnnounce },
  request: SalonAdoptionRequest & {
    readonly outsiders: readonly string[];
    readonly now: Date;
    readonly spend?: SalonOccupantBudget;
  },
): Promise<void> {
  const late: SalonOccupantAdmission = await admitSalonOccupantsUnderBudget(deps.prisma, request, deps.announce, request.spend ?? (async () => ALLOWED))
    .catch((error: unknown) => {
      logger.error('Late salon admission failed', { communityId: request.communityId, error });
      return { kind: 'admitted', admitted: entriesWrittenBefore(error), outsiders: [] };
    });
  // #20705 — un occupant saturé à la première passe, admis à la seconde (son seau s'est rouvert), reste.
  const admittedLate = new Set(late.kind === 'admitted' ? late.admitted ?? [] : []);
  const userIds = [...new Set([...request.outsiders, ...late.outsiders])].filter((userId) => !admittedLate.has(userId));
  if (userIds.length === 0) return;
  await exitSalonOutsiders(deps, { communityId: request.communityId, userIds, now: request.now });
}

/**
 * Ceux qui n'ont pas pu entrer sortent de chaque salon, par la loi de #16704,
 * en UNE passe (#16740) : les salons se lisent une fois pour tous les exclus,
 * jamais une fois par exclu. Contrat : NE REJETTE JAMAIS — la bascule est déjà
 * écrite, et un 500 nierait un fait durable.
 */
export async function exitSalonOutsiders(
  deps: SalonExitDeps,
  request: { readonly communityId: string; readonly userIds: readonly string[]; readonly now: Date },
): Promise<void> {
  try {
    await exitCommunitySalonsOf(deps, request);
  } catch (error) {
    logger.error('Salon outsider exit failed', { communityId: request.communityId, error });
  }
}
