import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CommunityMemberJoinVia } from '@meeshy/shared/types/socketio-events';
import type { CommunityMemberAnnounce, CommunityMemberChange } from '../community-member-broadcast';
import { ADDABLE_ACCOUNT_WHERE } from '../relations/usableAccount';
import { closePendingJoinRequests } from '../community-join-request-lifecycle';
import { memberReturn } from '../community-activity-pair';
import { createMemberRows, entriesWrittenBefore, noteEntriesBefore } from '../community-member-entry';
import { activeMembers, communityIsOpen, departedMembers, memberIsActive } from '../community-activity-reads';

export type CommunityMembershipSyncPrisma = Pick<PrismaClient, 'communityMember' | 'user'>;

type AdmittedRole = 'admin' | 'member';

/** Une personne admise : son rang, et la porte par laquelle elle entre (elle-même, ou par celui qui l'ajoute). */
export type CommunityEntrant = {
  readonly userId: string;
  readonly role: AdmittedRole;
  readonly via: Extract<CommunityMemberJoinVia, 'self' | 'invited'>;
};

export type CommunityAdmission =
  | {
      readonly kind: 'admitted';
      readonly reactivations: ReadonlyArray<CommunityEntrant & { readonly id: string }>;
      readonly creations: ReadonlyArray<CommunityEntrant>;
    }
  | { readonly kind: 'refused'; readonly reason: 'invite-forbidden' }
  /** `attempted` : combien d'entrants la requête portait — une tentative refusée se paie (#20464). */
  | { readonly kind: 'refused'; readonly reason: 'not-addable'; readonly attempted: number };

export type CommunityAdmissionRequest = {
  readonly communityId: string;
  readonly actorId: string;
  readonly createdBy: string;
  readonly isPrivate: boolean;
  /** Le rang de la ligne ACTIVE de l'appelant, `null` s'il n'en a pas (le créateur parti). */
  readonly actorRole: string | null;
  readonly participantIds: readonly string[];
  /**
   * L'appelant entre-t-il lui-même ? Oui quand il CRÉE un salon (le créateur de
   * la communauté parti y revient administrateur) ; jamais quand il ajoute
   * quelqu'un à un salon existant — inviter ne réinscrit pas l'inviteur.
   */
  readonly admitActor?: boolean;
};

const NOTHING_TO_WRITE: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [] };

const INVITING_ROLES: ReadonlySet<string> = new Set(['admin', 'moderator']);

function mayAdmitOthers(request: CommunityAdmissionRequest): boolean {
  if (!request.isPrivate) return true;
  if (request.actorId === request.createdBy) return true;
  return request.actorRole !== null && INVITING_ROLES.has(request.actorRole);
}

/**
 * La loi de `isAddableUser` (compte vivant, aucun blocage dans un sens ou dans
 * l'autre), en DEUX lectures pour tout un lot : un salon peut naître avec des
 * centaines de participants, et deux requêtes par personne feraient une rafale.
 */
async function everyoneAddable(
  prisma: CommunityMembershipSyncPrisma,
  actorId: string,
  userIds: readonly string[],
): Promise<boolean> {
  if (userIds.length === 0) return true;
  const ids = [...userIds];
  const living = await prisma.user.findMany({
    where: { id: { in: ids }, ...ADDABLE_ACCOUNT_WHERE },
    select: { id: true },
    take: ids.length,
  });
  const livingIds = new Set(living.map((user) => user.id));
  if (!ids.every((id) => livingIds.has(id))) return false;
  const blocking = await prisma.user.findFirst({
    where: {
      OR: [
        { id: actorId, blockedUserIds: { hasSome: ids } },
        { id: { in: ids }, blockedUserIds: { has: actorId } },
      ],
    },
    select: { id: true },
  });
  return blocking === null;
}

/**
 * QUI ENTRE DANS LA COMMUNAUTÉ quand on y crée une conversation (#16639).
 *
 * `POST /conversations` avec un `communityId` fait entrer ses participants
 * dans la communauté hôte. C'est une INVITATION, et elle suit la loi de
 * `POST …/invite` : dans une communauté privée, seuls son créateur, ses
 * administrateurs et ses modérateurs font entrer quelqu'un ; la personne a un
 * compte vivant et aucun blocage avec l'appelant (la loi d'`isAddableUser`) ; une ligne
 * laissée par un départ ou un retrait (#5760) se réactive en MEMBER — un rang
 * se donne, il ne se retrouve pas dans une ligne périmée. Un participant déjà
 * membre actif n'entre pas : il n'est ni vérifié ni touché.
 *
 * Le plan se calcule AVANT la création, pour refuser sans rien écrire. Le
 * seul appelant sans ligne active admis par la route est le créateur de la
 * communauté : il y revient administrateur.
 */
export async function planCommunityAdmission(
  prisma: CommunityMembershipSyncPrisma,
  request: CommunityAdmissionRequest,
): Promise<CommunityAdmission> {
  const participantIds = [...new Set(request.participantIds)].filter((id) => id !== request.actorId);
  if (participantIds.length === 0 && request.admitActor === false) return NOTHING_TO_WRITE;
  const userIds = [request.actorId, ...participantIds];
  const rows = await prisma.communityMember.findMany({
    where: { communityId: request.communityId, userId: { in: userIds } },
    select: { id: true, userId: true, leftAt: true },
  });
  // Aucun index unique ne tient la paire (communityId, userId) : si une course
  // en a laissé deux, la ligne ACTIVE fait foi.
  const rowOf = new Map(
    [...rows].sort((a, b) => Number(memberIsActive(a)) - Number(memberIsActive(b))).map((row) => [row.userId, row]),
  );
  const isIn = (userId: string): boolean => {
    const row = rowOf.get(userId);
    return row !== undefined && memberIsActive(row);
  };
  const entering = participantIds.filter((userId) => !isIn(userId));

  if (entering.length > 0 && !mayAdmitOthers(request)) {
    return { kind: 'refused', reason: 'invite-forbidden' };
  }
  if (!(await everyoneAddable(prisma, request.actorId, entering))) {
    return { kind: 'refused', reason: 'not-addable', attempted: entering.length };
  }

  const actorEntering = request.admitActor === false || isIn(request.actorId)
    ? []
    : [request.actorId];
  const admissions: readonly CommunityEntrant[] = [
    ...actorEntering.map((userId) => ({ userId, role: 'admin' as const, via: 'self' as const })),
    ...entering.map((userId) => ({ userId, role: 'member' as const, via: 'invited' as const })),
  ];
  return {
    kind: 'admitted',
    reactivations: admissions.flatMap((entrant) => {
      const row = rowOf.get(entrant.userId);
      return row ? [{ ...entrant, id: row.id }] : [];
    }),
    creations: admissions.filter(({ userId }) => !rowOf.has(userId)),
  };
}

/**
 * Écrit un plan admis par `planCommunityAdmission`, après la création de la
 * conversation, puis ANNONCE ce qui a été écrit (#19406) : chaque entrée part
 * en `community:member-joined` vers la communauté, comme une entrée par ses
 * propres routes. L'annonce nomme ce qui a été ÉCRIT : un lot de
 * réactivations qu'une course a déjà en partie réactivé ne dit pas lesquelles
 * il a touchées, et ne s'annonce pas — la course gagnante l'a fait.
 *
 * Une écriture qui lève au milieu annonce quand même qui est déjà entré, et le
 * dit à l'appelant (`entriesWrittenBefore`) : son budget ne se rend que pour
 * les autres (#20705).
 */
export async function applyCommunityAdmission(
  prisma: Pick<PrismaClient, 'communityMember' | 'communityJoinRequest'>,
  communityId: string,
  admission: Extract<CommunityAdmission, { kind: 'admitted' }>,
  announce: CommunityMemberAnnounce,
): Promise<readonly CommunityEntrant[]> {
  const roles: readonly AdmittedRole[] = ['admin', 'member'];
  const reactivated: CommunityEntrant[] = [];
  const partlyBack: string[] = [];
  const announceEntered = (entered: readonly CommunityEntrant[]): void =>
    announce(entered.map(({ userId, role, via }): CommunityMemberChange => ({ kind: 'joined', communityId, userId, role, via })));
  let created: readonly CommunityEntrant[] = [];
  try {
    for (const role of roles) {
      const batch = admission.reactivations.filter((r) => r.role === role);
      if (batch.length === 0) continue;
      const { count } = await prisma.communityMember.updateMany({
        where: { id: { in: batch.map((r) => r.id) }, ...departedMembers },
        data: { ...memberReturn(), role },
      });
      if (count === batch.length) reactivated.push(...batch.map(({ userId, via }) => ({ userId, role, via })));
      else if (count > 0) partlyBack.push(...batch.map(({ userId }) => userId));
    }
    if (admission.creations.length > 0) created = await createMemberRows(prisma, communityId, admission.creations);
  } catch (error) {
    const createdBefore = new Set(entriesWrittenBefore(error));
    const entered = [...reactivated, ...admission.creations.filter(({ userId }) => createdBefore.has(userId))];
    noteEntriesBefore(error, [...entered.map(({ userId }) => userId), ...partlyBack]);
    if (entered.length > 0) announceEntered(entered);
    throw error;
  }
  const written = [...reactivated, ...created];
  announceEntered(written);
  // #19872 — entrer par un salon clôt une demande d'entrée restée en attente. Tout le plan :
  // une réactivation qu'une course a déjà faite laisse la personne membre quand même.
  const admitted = [...admission.reactivations, ...admission.creations].map((entrant) => entrant.userId);
  await closePendingJoinRequests(prisma, { communityId, userIds: admitted, decidedBy: null });
  return written;
}

/** La communauté PRIVÉE et vivante qui héberge un salon, vue depuis celui qui y fait entrer. */
export type SalonCommunity = {
  readonly communityId: string;
  readonly createdBy: string;
  readonly actorId: string;
  /** Le rang de la ligne ACTIVE de l'appelant, `null` s'il n'en a pas. */
  readonly actorRole: string | null;
};

export type SalonEntrant =
  | { readonly kind: 'registered'; readonly userId: string }
  | { readonly kind: 'guest' };

export type SalonCommunityPrisma = Pick<PrismaClient, 'community' | 'communityMember' | 'user'>;

/**
 * Lit, UNE fois par requête, la communauté qui héberge un salon. `null` quand
 * le salon n'en a pas, ou quand elle est publique et vivante : rien n'y change
 * (#16695). Une communauté DÉSACTIVÉE se garde comme une privée : suspendue,
 * elle ne devient pas plus ouverte qu'une vivante.
 */
export async function loadSalonCommunity(
  prisma: Pick<PrismaClient, 'community'>,
  salon: { readonly communityId: string | null | undefined; readonly actorId: string },
): Promise<SalonCommunity | null> {
  if (!salon.communityId) return null;
  const community = await prisma.community.findFirst({
    where: { id: salon.communityId },
    select: { createdBy: true, isPrivate: true, deletedAt: true, members: { where: { userId: salon.actorId, ...activeMembers }, select: { role: true }, take: 1 } },
  });
  if (!community) return null;
  if (!community.isPrivate && communityIsOpen(community)) return null;
  return {
    communityId: salon.communityId,
    createdBy: community.createdBy,
    actorId: salon.actorId,
    actorRole: community.members[0]?.role ?? null,
  };
}

/**
 * QUI ENTRE DANS UN SALON D'UNE COMMUNAUTÉ PRIVÉE (#16695).
 *
 * Y entrer, c'est lire ce que la communauté réserve à ses membres : c'est donc
 * y être admis, sous la loi de `planCommunityAdmission` — un membre actif entre
 * sans rien écrire ; un autre n'entre que par le créateur, un administrateur ou
 * un modérateur de la communauté, et y devient membre. L'« appelant » est
 * celui qui ajoute (`…/invite`, `…/participants`) ou l'auteur du lien de
 * partage : un lien ne donne que ce que son auteur pourrait donner
 * aujourd'hui. Un invité sans compte ne peut pas être membre : il n'entre que
 * par le lien de quelqu'un qui peut faire entrer, et rien ne s'écrit.
 */
export async function planSalonEntry(
  prisma: SalonCommunityPrisma,
  community: SalonCommunity | null,
  entrant: SalonEntrant,
): Promise<CommunityAdmission> {
  if (!community) return NOTHING_TO_WRITE;
  const request: CommunityAdmissionRequest = {
    communityId: community.communityId,
    actorId: community.actorId,
    createdBy: community.createdBy,
    isPrivate: true,
    actorRole: community.actorRole,
    participantIds: entrant.kind === 'registered' ? [entrant.userId] : [],
    admitActor: false,
  };
  if (entrant.kind === 'guest') {
    return mayAdmitOthers(request) ? NOTHING_TO_WRITE : { kind: 'refused', reason: 'invite-forbidden' };
  }
  if (entrant.userId === community.actorId) {
    return community.actorRole !== null || community.actorId === community.createdBy
      ? NOTHING_TO_WRITE
      : { kind: 'refused', reason: 'invite-forbidden' };
  }
  return planCommunityAdmission(prisma, request);
}

export type SalonReturnPlan = {
  /** La communauté qui garde le salon, `null` quand rien ne le garde. */
  readonly community: SalonCommunity | null;
  readonly admission: CommunityAdmission;
};

/**
 * Revenir dans un salon d'une communauté privée, c'est y entrer (#16703) :
 * restaurer un « supprimé pour moi » n'est permis qu'à un membre actif de la
 * communauté ou à son créateur — la loi de `planSalonEntry`, l'entrant étant
 * son propre « appelant ». Le plan rend aussi la communauté et le verdict,
 * que la porte remet à `confirmSalonEntry` APRÈS avoir écrit (#20890).
 */
export async function planSalonReturn(
  prisma: SalonCommunityPrisma,
  salon: { readonly communityId: string | null | undefined; readonly userId: string },
): Promise<SalonReturnPlan> {
  const community = await loadSalonCommunity(prisma, { communityId: salon.communityId, actorId: salon.userId });
  const admission = await planSalonEntry(prisma, community, { kind: 'registered', userId: salon.userId });
  return { community, admission };
}
