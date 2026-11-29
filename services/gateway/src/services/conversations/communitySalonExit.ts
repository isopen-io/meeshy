import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isMemberCreator } from '@meeshy/shared/types/role-types';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { emitConversationMemberCountEvent } from '../../socketio/emitConversationMemberCount';
import type { ConversationRoomEmitter } from '../../socketio/emitToConversationParticipants';
import { endConversationMembership, type DepartedMemberEphemeralState, type MembershipRoomReader } from '../../socketio/endConversationMembership';
import { runWithRetries } from '../../socketio/closeShareLinkRevokingGuests';
import type { GuestSocketRegistry } from '../../socketio/revokeShareLinkGuests';
import { resoudreSuccessionDuCreateur } from './creatorSuccession';
import { closeOrphanedSalonLinks } from './orphanedSalonLinks';
import { announceParticipantRoleWithCapabilities } from './obsoleteCapability';
import { postConversationNotice, noticeActor, noticeBroadcast, type SocketNoticeGateway } from './conversationNotice';
import { announceConversationLanguageChange } from '../message-translation/conversationLanguageChanges';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'CommunitySalonExit' });

type SalonIo = ConversationRoomEmitter & MembershipRoomReader & GuestSocketRegistry;

type SalonExitManager = DepartedMemberEphemeralState & {
  getIO(): SalonIo | null | undefined;
  broadcastMessage?: (message: never, conversationId: string) => Promise<void>;
};

export type SalonExitDeps = {
  readonly prisma: PrismaClient;
  readonly socketIOHandler: { getManager(): SalonExitManager | null | undefined } | null | undefined;
};

export type SalonExitRequest = {
  readonly communityId: string;
  readonly userId: string;
  readonly now: Date;
};

type DepartingRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly userId: string | null;
  readonly role: string | null;
  readonly displayName: string | null;
};

type LeaveSelf = { readonly where: { id: string }; readonly data: { isActive: false; leftAt: Date } };

/**
 * Une communauté qui GARDE ses salons : privée, ou désactivée (#16695 la garde
 * comme une privée). Ses salons n'admettent que ce que la communauté admet
 * (`planSalonEntry`), donc n'en être plus membre, c'est n'en être plus occupant.
 * Une communauté publique vivante laisse ses salons ouverts à quiconque : la
 * quitter ne fait sortir de rien.
 *
 * Un champ non lu (`undefined`) ne déclenche rien : la sortie est un EFFET, elle
 * ne part que sur une communauté dont la route a effectivement lu la forme.
 */
export function communityGuardsItsSalons(community: {
  readonly isPrivate?: boolean | null;
  readonly isActive?: boolean | null;
}): boolean {
  return community.isPrivate === true || community.isActive === false;
}

/**
 * QUI SORT DES SALONS quand on quitte une communauté qui les garde (#16704).
 *
 * Le départ d'une communauté n'écrivait que `CommunityMember` : l'ancien membre
 * restait participant actif de chaque salon et continuait de lire ce que la
 * communauté réserve à ses membres — les portes d'entrée (#16639, #16695) ne
 * l'arrêtaient pas, il était « déjà dans le salon ».
 *
 * DEUX temps. D'abord COUPER l'accès, pendant la requête : une écriture groupée
 * (`updateMany`) pour toutes les lignes ordinaires, la succession du créateur
 * (`creatorSuccession`, la loi unique) pour chaque salon vivant qu'il a fondé,
 * puis l'invalidation du cache de participation. Les salons CLOS comptent aussi :
 * la lecture d'un fil ne regarde que la ligne `Participant`, jamais l'état de la
 * conversation, donc une archive restait lisible. Ensuite ANNONCER, en arrière-
 * plan (`announcements`), dans chaque salon vivant quitté : l'avis « X a quitté
 * la conversation », `conversation:participant-left` avec l'effectif absolu, la
 * fin d'appartenance (`endConversationMembership`) — le même départ que
 * `POST /conversations/:id/leave`, sans faire attendre la route autant de
 * salons qu'en compte la communauté.
 *
 * Une différence assumée avec `leave.ts` : un créateur sans héritier sort sans
 * CLORE le salon — la clôture est un geste du créateur sur SON fil, pas la
 * conséquence d'une décision prise dans la communauté.
 *
 * Mais un salon sans créateur ni héritier INSCRIT n'a plus personne pour
 * gouverner ses liens de partage (#16712) : les invités venus par lien y
 * restaient seuls, sans modération. Ses liens se FERMENT donc et se MARQUENT
 * (`guestRevocationPendingAt`) pendant la requête — la garde commune
 * (`guestAccessEnd`) refuse dès cet instant chaque invité — puis leurs invités
 * sont révoqués en arrière-plan par `runWithRetries` (nouvelles tentatives à
 * 1 puis 5 minutes), la reprise que le balayage horaire rejoue si elle échoue.
 * Si la FERMETURE elle-même lève, le balayage horaire retrouve le salon
 * (`closeLinksOfOrphanedSalons`, #18104).
 *
 * Contrat : NE REJETTE JAMAIS, `announcements` non plus — les deux routes
 * appelantes ont déjà commis le départ, et un 500 nierait un fait durable que le
 * client ne peut plus rejouer (le second appel répondrait « vous n'êtes pas
 * membre »).
 */
export async function exitCommunitySalons(
  deps: SalonExitDeps,
  request: SalonExitRequest,
): Promise<SalonExit> {
  return exitCommunitySalonsOf(deps, { communityId: request.communityId, userIds: [request.userId], now: request.now });
}

export type SalonExitBatchRequest = {
  readonly communityId: string;
  readonly userIds: readonly string[];
  readonly now: Date;
  /**
   * #16711 — relu par tranche, APRÈS la lecture des lignes `Participant` et
   * juste avant de les fermer : rend ceux qui doivent ENCORE sortir. Le
   * rattrapage s'en sert pour ne pas faire sortir quelqu'un qu'une invitation
   * vient de rendre membre. Absent : tous sortent (départ, retrait, bascule).
   */
  readonly stillDeparting?: (userIds: readonly string[]) => Promise<ReadonlySet<string>>;
};

/**
 * La taille d'une tranche d'exclus (#16740) : une lecture de lignes
 * `Participant` et une écriture groupée par tranche, jamais un `in` de dix
 * mille identifiants ni dix mille lignes en mémoire d'un coup.
 */
export const SALON_EXIT_BATCH = 500;

/**
 * La sortie de #16704 pour PLUSIEURS personnes à la fois (#16740). Une
 * communauté qui devient privée fait sortir tous ceux qui n'y peuvent pas
 * entrer : sortie par sortie, chacune relisait tous les salons, soit ~3N
 * requêtes attendues avant la réponse de `PUT /communities/:id`. Ici les
 * salons se lisent UNE fois, les lignes des exclus par tranches de
 * `SALON_EXIT_BATCH`, les lignes ordinaires se coupent en une écriture par
 * tranche ; seule la succession d'un créateur reste par salon (c'est la loi
 * unique de `creatorSuccession`, et un créateur ne fonde qu'une poignée de
 * salons). Les annonces partent en arrière-plan, comme pour un seul départ.
 *
 * Même contrat que `exitCommunitySalons` : NE REJETTE JAMAIS, et une tranche
 * perdue n'empêche pas les autres de sortir.
 */
export async function exitCommunitySalonsOf(
  deps: SalonExitDeps,
  request: SalonExitBatchRequest,
): Promise<SalonExit> {
  try {
    return await exitEverySalon(deps, request);
  } catch (error) {
    logger.error('Community salon exit failed before any salon', { communityId: request.communityId, error });
    return NO_EXIT;
  }
}

export type SalonExit = {
  readonly exitedConversationIds: readonly string[];
  readonly announcements: Promise<void>;
};

const NO_EXIT: SalonExit = { exitedConversationIds: [], announcements: Promise.resolve() };

type Departure = { readonly row: DepartingRow; readonly successor: { readonly userId: string | null } | null };

type SalonScope = {
  readonly salonIds: string[];
  readonly liveSalons: ReadonlySet<string>;
};

const foundsLiveSalon = (scope: SalonScope, row: DepartingRow) =>
  scope.liveSalons.has(row.conversationId) && isMemberCreator(row.role ?? 'member');

function inBatches(userIds: readonly string[]): readonly string[][] {
  const unique = [...new Set(userIds)];
  return Array.from({ length: Math.ceil(unique.length / SALON_EXIT_BATCH) }, (_, i) =>
    unique.slice(i * SALON_EXIT_BATCH, (i + 1) * SALON_EXIT_BATCH));
}

async function exitEverySalon(deps: SalonExitDeps, request: SalonExitBatchRequest): Promise<SalonExit> {
  const { prisma } = deps;
  const batches = inBatches(request.userIds);
  if (batches.length === 0) return NO_EXIT;
  const salons = await prisma.conversation.findMany({
    where: { communityId: request.communityId },
    select: { id: true, isActive: true },
  });
  if (salons.length === 0) return NO_EXIT;
  const scope: SalonScope = {
    salonIds: salons.map((salon) => salon.id),
    liveSalons: new Set(salons.filter((salon) => salon.isActive !== false).map((salon) => salon.id)),
  };

  const departures: Departure[] = [];
  for (const userIds of batches) {
    try {
      departures.push(...await exitBatch(prisma, scope, request, userIds));
    } catch (error) {
      logger.error('Community salon exit batch failed', { communityId: request.communityId, error });
    }
  }
  if (departures.length === 0) return NO_EXIT;

  const orphanedSalons = departures
    .filter(({ row, successor }) => foundsLiveSalon(scope, row) && successor === null)
    .map(({ row }) => row.conversationId);
  const closedLinkIds = await closeOrphanedSalonLinks(prisma, orphanedSalons, request.now);

  const announced = departures.filter(({ row }) => scope.liveSalons.has(row.conversationId));
  return {
    exitedConversationIds: departures.map(({ row }) => row.conversationId),
    announcements: announceEveryExit(deps, request, announced)
      .then(() => revokeOrphanedSalonGuests(deps, request, closedLinkIds)),
  };
}

async function exitBatch(
  prisma: PrismaClient,
  scope: SalonScope,
  request: SalonExitBatchRequest,
  userIds: string[],
): Promise<readonly Departure[]> {
  const { now } = request;
  const read: DepartingRow[] = await prisma.participant.findMany({
    where: {
      userId: { in: userIds },
      isActive: true,
      conversationId: { in: scope.salonIds },
    },
    select: { id: true, conversationId: true, userId: true, role: true, displayName: true },
  });
  if (read.length === 0) return [];
  const departing = request.stillDeparting
    ? await request.stillDeparting([...new Set(read.flatMap((row) => (row.userId ? [row.userId] : [])))])
    : null;
  const rows = departing ? read.filter((row) => row.userId !== null && departing.has(row.userId)) : read;
  if (rows.length === 0) return [];

  const plainRows = rows.filter((row) => !foundsLiveSalon(scope, row));
  const creatorRows = rows.filter((row) => foundsLiveSalon(scope, row));

  const departures: Departure[] = [];
  if (plainRows.length > 0) {
    try {
      const written = await writtenPlainExits(prisma, plainRows, now);
      departures.push(...written.map((row) => ({ row, successor: null })));
    } catch (error) {
      logger.error('Community salon exit write failed', { rows: plainRows.length, error });
    }
  }
  for (const row of creatorRows) {
    try {
      departures.push({ row, successor: await writeCreatorDeparture(prisma, now, row) });
    } catch (error) {
      logger.error('Community salon exit failed', { conversationId: row.conversationId, error });
    }
  }
  for (const { row } of departures) invalidateParticipantLookup(row.id, row.conversationId);
  return departures;
}

/**
 * Ferme les lignes ordinaires d'une tranche et rend CELLES QUE CETTE écriture a
 * fermées (#20900). Un départ volontaire qui la croise en ferme une avant elle,
 * et l'annonce : la rendre aussi ferait partir un second « X a quitté ». Le
 * compte suffit dans le cas nominal ; plus court, les lignes se relisent à la
 * date de CETTE sortie. Une relecture qui lève rend une liste vide : une annonce
 * manquée vaut mieux qu'une annonce en double.
 */
async function writtenPlainExits(
  prisma: PrismaClient,
  rows: readonly DepartingRow[],
  now: Date,
): Promise<readonly DepartingRow[]> {
  const ids = rows.map((row) => row.id);
  const { count } = await prisma.participant.updateMany({
    where: { id: { in: ids }, isActive: true },
    data: { isActive: false, leftAt: now },
  });
  if (count === rows.length) return rows;
  try {
    const closedHere = await prisma.participant.findMany({
      where: { id: { in: ids }, isActive: false, leftAt: now },
      select: { id: true },
    });
    const closed = new Set(closedHere.map((row) => row.id));
    return rows.filter((row) => closed.has(row.id));
  } catch (error) {
    logger.error('Community salon exit could not tell which rows it closed, nothing announced', { rows: rows.length, error });
    return [];
  }
}

async function revokeOrphanedSalonGuests(
  deps: SalonExitDeps,
  request: SalonExitBatchRequest,
  shareLinkIds: readonly string[],
): Promise<void> {
  if (shareLinkIds.length === 0) return;
  const manager = deps.socketIOHandler?.getManager();
  const io = manager?.getIO();
  for (const shareLinkId of shareLinkIds) {
    try {
      await runWithRetries({ prisma: deps.prisma, io, manager, shareLinkId, pendingSince: request.now }, 0);
    } catch (error) {
      logger.error('Orphaned community salon guest revocation failed', { shareLinkId, error });
    }
  }
}

function announceEveryExit(
  deps: SalonExitDeps,
  request: SalonExitBatchRequest,
  departures: readonly Departure[],
): Promise<void> {
  if (departures.length === 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    setImmediate(async () => {
      for (const departure of departures) {
        try {
          await announceExit(deps, request, departure);
        } catch (error) {
          logger.error('Community salon exit announcement failed', { conversationId: departure.row.conversationId, error });
        }
      }
      resolve();
    });
  });
}

async function announceExit(deps: SalonExitDeps, request: SalonExitBatchRequest, departure: Departure): Promise<void> {
  const { prisma, socketIOHandler } = deps;
  const { row, successor } = departure;
  const { conversationId } = row;
  announceConversationLanguageChange({ kind: 'departure', conversationId });

  const displayName = row.displayName ?? '';
  await postConversationNotice(
    { prisma, broadcast: noticeBroadcast(socketIOHandler as SocketNoticeGateway) },
    { conversationId, notice: { kind: 'member-left', actor: noticeActor({ id: row.id, displayName }) } },
  );

  const manager = socketIOHandler?.getManager();
  const io = manager?.getIO();
  if (!io) return;

  const remaining = await prisma.participant.findMany({
    where: { conversationId, isActive: true },
    select: { id: true, userId: true, role: true, user: { select: { role: true } } },
  });
  emitConversationMemberCountEvent({
    io,
    conversationId,
    participants: [...remaining, { id: row.id, userId: row.userId }],
    event: SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT,
    payload: {
      conversationId,
      participantId: row.id,
      userId: row.userId ?? null,
      displayName,
      leftAt: request.now.toISOString(),
    },
    memberCount: remaining.length,
  });

  if (successor?.userId) {
    announceParticipantRoleWithCapabilities(prisma, {
      io,
      payload: { conversationId, userId: successor.userId, newRole: 'creator', updatedBy: row.userId ?? row.id },
      onError: (error) => logger.warn('viewerCapabilities unreadable for the promoted successor', { conversationId, error }),
    }).catch((error: unknown) => logger.warn('participant:role-updated emission failed', { error }));
  }

  await endConversationMembership({ io, manager, conversationId, userId: row.userId ?? row.id });
}

async function writeCreatorDeparture(
  prisma: PrismaClient,
  now: Date,
  row: DepartingRow,
): Promise<{ readonly userId: string | null } | null> {
  const leaveSelf: LeaveSelf = { where: { id: row.id }, data: { isActive: false, leftAt: now } };
  const succession = await resoudreSuccessionDuCreateur(prisma, {
    conversationId: row.conversationId,
    sortantUserId: row.userId ?? row.id,
  });
  if (succession.kind !== 'transfer') {
    await prisma.participant.update(leaveSelf);
    return null;
  }
  await prisma.$transaction([
    prisma.participant.update({ where: { id: succession.successor.id }, data: { role: 'creator' } }),
    prisma.participant.update(leaveSelf),
  ]);
  return { userId: succession.successor.userId };
}
