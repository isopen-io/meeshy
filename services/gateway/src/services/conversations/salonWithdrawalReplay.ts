import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { endConversationMembership } from '../../socketio/endConversationMembership';
import { arrivalFingerprint } from './salonEntryConfirmation';
import { loadSalonCommunity } from './communityMembershipSync';
import type { SalonExitDeps } from './communitySalonExit';
import { conversationIsClosed } from './unbanMembershipWithheld';
import {
  CONVERSATION_CLOSED_GUARD,
  salonWithdrawalBacklog,
  SALON_WITHDRAWAL_STARVING_PASSES,
  type PendingSalonWithdrawal,
  type SalonWithdrawalBacklog,
} from './salonWithdrawalBacklog';
import { unsetOrNull } from '../../utils/prisma-unset';
import { emitServerEvent } from '../../socketio/serverEmit';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { activeMembers } from '../community-activity-reads';

const logger = enhancedLogger.child({ module: 'SalonWithdrawalReplay' });

/** Les fermetures manquées rejouées par passe du balayage horaire. */
export const SALON_WITHDRAWAL_REPLAY_BATCH = 200;

/** La passe tient la main au plus ce temps, toutes instances confondues. */
export const SALON_WITHDRAWAL_REPLAY_LOCK_SECONDS = 300;

export type SalonWithdrawalReplay = {
  /** Lignes refermées par ce rejeu. */
  readonly closed: number;
  /** Entrées gardées pour le passage suivant : relecture ou fermeture en panne. */
  readonly kept: number;
  /** Entrées soldées sans fermeture : la garde ne s'applique plus, ou la ligne est déjà fermée. */
  readonly dropped: number;
};

type ReplayPrisma = Pick<PrismaClient, 'participant' | 'communityMember' | 'community' | 'conversation'>;

export type SalonWithdrawalReplayDeps = {
  readonly prisma: ReplayPrisma;
  readonly socketIOHandler?: SalonExitDeps['socketIOHandler'];
};

type Verdict = 'closed' | 'kept' | 'dropped';

/**
 * La garde, RELUE à la date du rejeu : le salon est-il toujours dans la même
 * communauté, toujours gardée (privée, ou désactivée), la personne n'en est-elle
 * ni le créateur ni un membre ? `null` quand une lecture lève — rien n'est décidé.
 */
async function stillRefused(prisma: ReplayPrisma, missed: PendingSalonWithdrawal): Promise<boolean | null> {
  if (missed.guard === CONVERSATION_CLOSED_GUARD) return conversationStillClosed(prisma, missed);
  try {
    const salon = await prisma.conversation.findFirst({ where: { id: missed.conversationId }, select: { communityId: true } });
    if (!salon || salon.communityId !== missed.communityId) return false;
    const community = await loadSalonCommunity(prisma, { communityId: salon.communityId, actorId: missed.userId });
    if (!community || community.createdBy === missed.userId) return false;
    const member = await prisma.communityMember.findFirst({
      where: { communityId: missed.communityId, userId: missed.userId, ...activeMembers },
      select: { id: true },
    });
    return member === null;
  } catch (error) {
    logger.warn('salon guard unreadable, missed salon withdrawal kept', { conversationId: missed.conversationId, error });
    return null;
  }
}

/**
 * #23697 — la garde d'une levée de bannissement dans un fil clos, RELUE : la
 * conversation est-elle toujours close (ou obsolète, ou introuvable) ? Même loi
 * que la levée (`conversationIsClosed`), et par la MÊME clôture que celle que la
 * levée a vue (`closure`). Rouverte entre-temps, la ligne rendue a le droit
 * d'être là. `null` quand la lecture lève — rien n'est décidé.
 */
async function conversationStillClosed(
  prisma: ReplayPrisma,
  missed: Extract<PendingSalonWithdrawal, { readonly guard: typeof CONVERSATION_CLOSED_GUARD }>,
): Promise<boolean | null> {
  try {
    const conversation = await prisma.conversation.findFirst({
      where: { id: missed.conversationId },
      select: { isActive: true, deletedAt: true, closedAt: true },
    });
    if (!conversationIsClosed(conversation)) return false;
    return !conversation || !missed.closure || sameClosure(missed.closure, conversation);
  } catch (error) {
    logger.warn('conversation unreadable, missed closed-conversation withdrawal kept', { conversationId: missed.conversationId, error });
    return null;
  }
}

/**
 * Rouverte puis refermée depuis la levée, c'est une AUTRE clôture (un `closedAt`
 * neuf) : la ligne a pu y revenir légitimement. Une conversation devenue
 * OBSOLÈTE ne se rouvre plus jamais (`409 CONVERSATION_OBSOLETE`) : la refermer
 * n'exclut personne d'un fil que quelqu'un utilise encore.
 */
const sameClosure = (seen: { readonly closedAt: Date | null }, now: { readonly closedAt?: Date | null; readonly deletedAt?: Date | null }): boolean =>
  !!now.deletedAt || (seen.closedAt?.getTime() ?? null) === (now.closedAt?.getTime() ?? null);

/**
 * #23902 — LA GARDE VOISINE, relue à la date du rejeu.
 *
 * Une ligne `Participant` peut être refusée par PLUSIEURS gardes à la fois (le
 * salon d'une communauté gardée, le fil clos). La relecture d'après fermeture
 * (`settleAfterClosure`) ne relisait que la garde de l'entrée traitée : la
 * ligne se rouvrait dès que CELLE-LÀ ne s'appliquait plus, pendant qu'une autre
 * la refusait toujours — un occupant actif dans un fil clos, ou dans le salon
 * d'une communauté dont il n'est pas membre.
 *
 * Les voisines se DÉRIVENT de la base, jamais des entrées inscrites. Mesuré :
 * le registre porte un champ par ligne `Participant`, donc un second échec sur
 * la même ligne REMPLACE le premier (`SALON_WITHDRAWAL_BACKLOG_KEY`) — la garde
 * d'avant n'est inscrite nulle part, et la relire « parmi les entrées » ne
 * rendrait rien. La dérivation couvre en prime la garde qui n'a JAMAIS été
 * inscrite, puisqu'elle n'a jamais eu de fermeture à manquer.
 *
 * Elles se relisent sans la clause de CLÔTURE ni celle de COMMUNAUTÉ d'origine
 * (`sameClosure`, `salon.communityId !== missed.communityId`) : ces deux
 * clauses existent pour ne pas REJOUER une décision sur un état qui a changé, et
 * la question posée ici est l'inverse — « cette ligne a-t-elle le droit d'être
 * active AUJOURD'HUI ? ».
 */
type SiblingVerdict = boolean | null;

/** Le fil est-il clos maintenant ? `null` quand la lecture lève — rien n'est prouvé. */
async function conversationClosedNow(prisma: ReplayPrisma, conversationId: string): Promise<SiblingVerdict> {
  try {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId },
      select: { isActive: true, deletedAt: true },
    });
    return conversationIsClosed(conversation);
  } catch (error) {
    logger.warn('sibling guard unreadable (conversation), replayed row left closed', { conversationId, error });
    return null;
  }
}

/**
 * La communauté du salon refuse-t-elle cette personne maintenant ? Un salon sans
 * communauté, une communauté qui n'est plus gardée, son créateur et un invité
 * SANS COMPTE ne refusent rien — ce dernier n'a aucune appartenance à relire, et
 * son entrée ne s'inscrit jamais sous cette garde (`recordMissedWithdrawal` exige
 * une communauté et un `userId`).
 */
async function salonCommunityRefusesNow(prisma: ReplayPrisma, missed: PendingSalonWithdrawal): Promise<SiblingVerdict> {
  if (!missed.userId) return false;
  const who = missed.userId;
  try {
    const salon = await prisma.conversation.findFirst({ where: { id: missed.conversationId }, select: { communityId: true } });
    if (!salon?.communityId) return false;
    const community = await loadSalonCommunity(prisma, { communityId: salon.communityId, actorId: who });
    if (!community || community.createdBy === who) return false;
    const member = await prisma.communityMember.findFirst({
      where: { communityId: salon.communityId, userId: who, ...activeMembers },
      select: { id: true },
    });
    return member === null;
  } catch (error) {
    logger.warn('sibling guard unreadable (salon community), replayed row left closed', { conversationId: missed.conversationId, error });
    return null;
  }
}

/**
 * Les gardes AUTRES que celle de cette entrée. `true` dès qu'une refuse, `null`
 * si l'une ne conclut pas, `false` quand aucune ne refuse. Fail-CLOSED par
 * construction chez son appelant : seul un `false` franc rouvre une ligne.
 */
async function siblingGuardsRefuse(prisma: ReplayPrisma, missed: PendingSalonWithdrawal): Promise<SiblingVerdict> {
  const verdict = missed.guard === CONVERSATION_CLOSED_GUARD
    ? await salonCommunityRefusesNow(prisma, missed)
    : await conversationClosedNow(prisma, missed.conversationId);
  return verdict;
}

/** La room personnelle du partant : son compte, ou sa ligne quand il n'en a pas (invité de lien). */
const personalRoomKey = (missed: PendingSalonWithdrawal): string => missed.userId ?? missed.participantId;

type Closure = {
  /** Ce que la fermeture a écrit sur la ligne ; `leftAt` y est toujours une date. */
  readonly wrote: Readonly<Record<string, unknown>> & { readonly leftAt: Date };
  /** Les mêmes colonnes, lues sur la ligne active juste avant la fermeture. */
  readonly before: Readonly<Record<string, unknown>>;
};

/** Les colonnes requises du modèle : une valeur lue nulle ne s'y réécrit jamais. */
const REQUIRED_COLUMNS: ReadonlySet<string> = new Set(['type', 'displayName', 'role', 'language', 'permissions']);

const isComparable = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date;

/**
 * La lecture d'avant ne vaut que si personne n'a écrit entre elle et la
 * fermeture : la fermeture exige donc, dans son `where`, chaque valeur scalaire
 * lue (une composite comme `permissions` ne se compare pas). Une écriture
 * concurrente — une promotion, un changement de langue — fait rater la
 * fermeture du passage plutôt que d'être annulée par une réouverture.
 */
const unchangedSince = (before: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(before).filter(([, value]) => isComparable(value)));

const restorable = (before: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(before).filter(([column, value]) => value !== null || !REQUIRED_COLUMNS.has(column)));

async function columnsBefore(
  prisma: ReplayPrisma,
  participantId: string,
  columns: readonly string[],
): Promise<Record<string, unknown> | null> {
  const row = await prisma.participant.findFirst({
    where: { id: participantId, isActive: true },
    select: Object.fromEntries(columns.map((column) => [column, true])) as never,
  });
  if (!row) return null;
  return Object.fromEntries(columns.map((column) => [column, (row as Record<string, unknown>)[column] ?? null]));
}

/**
 * La fermeture rejouée. Le passage inscrit (son empreinte) rend son état d'avant ;
 * une ligne active d'un AUTRE passage n'a, la garde relue, pas plus le droit
 * d'être là, et se ferme à la date du rejeu sans rien reposer d'un passage qui
 * n'est pas le sien. Une ligne déjà fermée n'est jamais réécrite : une heure plus
 * tard, deux passages de même empreinte ne se distinguent plus, et l'état
 * d'avant de T0 écraserait celui d'un passage légitime survenu entre-temps.
 *
 * Rend ce qu'elle a écrit et ce qu'elle a remplacé (#21034), pour pouvoir
 * rouvrir la ligne si la garde, relue APRÈS, ne s'applique plus. La date
 * écrite est toujours une date : c'est elle qui reconnaît la ligne ensuite.
 */
async function closeMissed(prisma: ReplayPrisma, missed: PendingSalonWithdrawal, now: Date): Promise<Closure | null> {
  const departure = missed.withdrawTo ?? {};
  const thisPassageData = { ...departure, leftAt: departure.leftAt instanceof Date ? departure.leftAt : missed.now };
  const columns = [...new Set([...Object.keys(thisPassageData), 'leftAt'])];
  const before = await columnsBefore(prisma, missed.participantId, columns);
  if (!before) return null;
  const thisPassage = await prisma.participant.updateMany({
    where: { ...unchangedSince(before), id: missed.participantId, isActive: true, ...arrivalFingerprint(missed.wrote) },
    data: { ...thisPassageData, isActive: false },
  });
  if (thisPassage.count > 0) return { wrote: thisPassageData, before };
  const leftBefore = unchangedSince({ leftAt: before.leftAt });
  const anotherPassage = await prisma.participant.updateMany({
    where: { ...leftBefore, id: missed.participantId, isActive: true },
    data: { leftAt: now, isActive: false },
  });
  if (anotherPassage.count === 0) return null;
  return { wrote: { leftAt: now }, before: { leftAt: before.leftAt } };
}

/** Ce qu'il advient de la ligne refermée une fois la garde relue. */
type AfterClosure = 'reopened' | 'still-closed' | 'rewritten';

/**
 * La ligne porte-t-elle encore ce que la fermeture a écrit ? Une lecture qui
 * lève répond oui : la base dit « fermée », et c'est la fin de l'appartenance
 * vivante qui protège le salon (fail-closed).
 */
async function stillOurClosure(prisma: ReplayPrisma, missed: PendingSalonWithdrawal, closure: Closure): Promise<boolean> {
  try {
    const row = await prisma.participant.findFirst({
      where: { id: missed.participantId, isActive: false, leftAt: closure.wrote.leftAt },
      select: { id: true },
    });
    return row !== null;
  } catch (error) {
    logger.warn('replayed salon withdrawal unreadable after closing, membership ended anyway', { conversationId: missed.conversationId, error });
    return true;
  }
}

/**
 * #21034 — la course relecture → fermeture. Entre `stillRefused` et la
 * fermeture, une admission légitime a pu écrire l'adhésion : la ligne d'un
 * MEMBRE vient d'être refermée. La garde se relit donc après, et la ligne se
 * rouvre dans l'état lu juste avant — seulement si elle porte encore ce que
 * la fermeture a écrit (une autre écriture entre-temps a le dernier mot), et
 * jamais sur une ligne bannie dans la fenêtre. Une ligne que quelqu'un d'autre
 * a réécrite (rallumée par une porte, refermée par une sortie) n'est ni
 * rouverte, ni annoncée partie : `rewritten`. #23902 — et la réouverture relit
 * aussi les gardes VOISINES (`siblingGuardsRefuse`) : une ligne qu'une AUTRE
 * garde refuse toujours reste fermée. Une participation rouverte
 * n'est jamais dans la corbeille (`deletedForMe: null`, comme toute rentrée).
 * Les sockets n'ont pas quitté la room : la fin d'appartenance ne vient
 * qu'après la décision, donc rien n'est à rebrancher.
 */
async function settleAfterClosure(
  prisma: ReplayPrisma,
  missed: PendingSalonWithdrawal,
  closure: Closure,
): Promise<AfterClosure> {
  if ((await stillRefused(prisma, missed)) === false && (await siblingGuardsRefuse(prisma, missed)) === false) {
    try {
      const reopened = await prisma.participant.updateMany({
        where: { id: missed.participantId, isActive: false, leftAt: closure.wrote.leftAt, ...unsetOrNull('bannedAt') },
        data: { ...restorable(closure.before), deletedForMe: null, isActive: true },
      });
      if (reopened.count > 0) return 'reopened';
    } catch (error) {
      logger.error('salon entry closed while admitted meanwhile, reopening failed', { conversationId: missed.conversationId, error });
    }
  }
  return (await stillOurClosure(prisma, missed, closure)) ? 'still-closed' : 'rewritten';
}

/**
 * La ligne n'a jamais été annoncée, mais une heure de ligne active a pu faire
 * apparaître le salon dans la liste de la personne : elle — et elle seule —
 * apprend qu'elle n'y est plus, par l'événement que ses clients lisent déjà
 * comme « elle part » (web `realtime-membership.ts`, iOS `participantSelfLeft`).
 * Aucun avis « X a quitté » : personne d'autre n'a vu d'arrivée. L'annonce
 * part APRÈS la sortie des rooms : un `message:new` reçu entre les deux ne
 * ferait pas réapparaître le salon.
 */
function announceToLeaver(deps: SalonWithdrawalReplayDeps, missed: PendingSalonWithdrawal, closure: Closure): void {
  try {
    const io = deps.socketIOHandler?.getManager()?.getIO();
    if (!io) return;
    emitServerEvent(io.to(ROOMS.user(personalRoomKey(missed))), SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT, {
      conversationId: missed.conversationId,
      participantId: missed.participantId,
      userId: missed.userId,
      displayName: '',
      leftAt: closure.wrote.leftAt.toISOString(),
    });
  } catch (error) {
    logger.warn('replayed salon withdrawal not announced to the leaver', { conversationId: missed.conversationId, error });
  }
}

async function replayOne(
  deps: SalonWithdrawalReplayDeps,
  backlog: SalonWithdrawalBacklog,
  missed: PendingSalonWithdrawal,
  now: Date,
): Promise<Verdict> {
  const refused = await stillRefused(deps.prisma, missed);
  if (refused === null) return 'kept';
  if (!refused) {
    // #23902 — la garde de CETTE entrée ne s'applique plus, et c'est le chemin
    // DOMINANT de la perte : une garde VOISINE peut refuser la même ligne, soit
    // parce que son entrée a été EFFACÉE du registre (un champ par ligne
    // `Participant`, #23755), soit parce qu'elle n'a jamais eu de fermeture à
    // manquer, donc jamais d'entrée. Sans cette question, la ligne est soldée
    // ACTIVE et plus rien ne la referme jamais.
    const siblings = await siblingGuardsRefuse(deps.prisma, missed);
    if (siblings === null) return 'kept';
    if (!siblings) {
      await backlog.settle(missed);
      return 'dropped';
    }
  }
  let closure: Closure | null;
  try {
    closure = await closeMissed(deps.prisma, missed, now);
  } catch (error) {
    logger.warn('missed salon withdrawal failed again, kept for the next sweep', { conversationId: missed.conversationId, error });
    return 'kept';
  }
  invalidateParticipantLookup(missed.participantId, missed.conversationId);
  if (!closure) {
    await backlog.settle(missed);
    return 'dropped';
  }
  const after = await settleAfterClosure(deps.prisma, missed, closure);
  invalidateParticipantLookup(missed.participantId, missed.conversationId);
  await backlog.settle(missed);
  if (after !== 'still-closed') return 'dropped';
  await endMembership(deps, missed);
  announceToLeaver(deps, missed, closure);
  return 'closed';
}

/**
 * Une heure a pu passer : la ligne active a pu faire rejoindre la room, ouvrir
 * un partage de position, un appel. La fermeture en base ne les éteint pas —
 * la sortie de salon des anciens membres non plus ne s'en contente pas.
 */
async function endMembership(deps: SalonWithdrawalReplayDeps, missed: PendingSalonWithdrawal): Promise<void> {
  try {
    const manager = deps.socketIOHandler?.getManager();
    await endConversationMembership({ io: manager?.getIO(), manager, conversationId: missed.conversationId, userId: personalRoomKey(missed) });
  } catch (error) {
    logger.warn('replayed salon withdrawal closed in base, live membership not ended', { conversationId: missed.conversationId, error });
  }
}

/**
 * #21054 — une entrée gardée passe après passe (relecture ou fermeture en
 * panne) se compte, et au-delà d'un jour de passes s'écrit en ERREUR à chaque
 * passe : un occupant reste actif dans un salon où il n'a pas le droit d'être,
 * et seul un humain peut lever ce qui bloque. Identifiants seulement.
 */
async function alertIfStarving(backlog: SalonWithdrawalBacklog, missed: PendingSalonWithdrawal): Promise<void> {
  const attempts = await backlog.noteKept(missed);
  if (attempts < SALON_WITHDRAWAL_STARVING_PASSES) return;
  logger.error('missed salon withdrawal starving: kept pass after pass, occupant still active', {
    participantId: missed.participantId,
    conversationId: missed.conversationId,
    attempts,
  });
}

/**
 * #20950 — LE REJEU des fermetures d'entrée manquées.
 *
 * Chaque entrée est une décision prise des minutes ou des heures plus tôt : la
 * porte a démenti l'entrée et n'a pas pu refermer la ligne. Le rejeu RELIT la
 * garde avant de l'appliquer (`stillRefused`), referme, puis met fin à ce que
 * la ligne active a permis en direct. Une lecture qui lève ne décide rien.
 * Une passe à la fois, toutes instances confondues (`claimPass`).
 *
 * Ne touche que les lignes que la passerelle sait avoir ratées — pas les
 * occupants hérités d'avant #16723, dont le sort attend le porteur (#20889).
 * Ne rejette jamais.
 */
export async function replayMissedSalonWithdrawals(
  deps: SalonWithdrawalReplayDeps,
  options: { readonly now: Date; readonly backlog?: SalonWithdrawalBacklog; readonly take?: number },
): Promise<SalonWithdrawalReplay> {
  const backlog = options.backlog ?? salonWithdrawalBacklog();
  const counts = { closed: 0, kept: 0, dropped: 0 };
  try {
    if (!(await backlog.claimPass(SALON_WITHDRAWAL_REPLAY_LOCK_SECONDS))) return counts;
    const pending = await backlog.pending(options.take ?? SALON_WITHDRAWAL_REPLAY_BATCH, options.now);
    for (const missed of pending) {
      const verdict = await replayOne(deps, backlog, missed, options.now);
      if (verdict === 'kept') await alertIfStarving(backlog, missed);
      counts[verdict] += 1;
    }
  } catch (error) {
    logger.error('missed salon withdrawals replay failed', { error });
  }
  if (counts.closed + counts.kept + counts.dropped > 0) {
    logger.info('missed salon withdrawals replayed', { ...counts, at: options.now.toISOString() });
  }
  return counts;
}
