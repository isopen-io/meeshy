import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { unsetOrNull } from '../../utils/prisma-unset';
import type { CommunityAdmission, SalonCommunity } from './communityMembershipSync';
import type { ConversationEntryDeparture } from './conversationEntryAdmission';
import { salonWithdrawalBacklog } from './salonWithdrawalBacklog';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { activeMembers } from '../community-activity-reads';

const logger = enhancedLogger.child({ module: 'SalonEntryConfirmation' });

export type SalonEntryToConfirm = {
  /** La communauté qui garde le salon (`loadSalonCommunity`), `null` quand rien ne la garde. */
  readonly community: SalonCommunity | null;
  /** Le verdict de `planSalonEntry` pour cet entrant. */
  readonly admission: CommunityAdmission;
  readonly userId: string;
  /** La ligne `Participant` que l'entrée vient d'écrire. */
  readonly participantId: string;
  readonly conversationId: string;
  readonly now: Date;
  /**
   * L'état où la ligne retourne sur un démenti — celui qu'elle avait AVANT
   * que la porte ne la rallume. Absent, la ligne passe « partie » (`leftAt =
   * now`), ce qui est juste pour une ligne neuve ; une porte de RETOUR rend
   * l'état d'avant (un « supprimé pour moi » reste restaurable, un `leftAt`
   * garde sa date), comme si la sortie l'avait trouvée déjà inactive (#20890).
   * Une réintégration rend son instantané ENTIER — rang, droits, borne
   * d'historique, lien, nom, langue — que la porte démentie avait écrasés (#20951).
   */
  readonly withdrawTo?: SalonEntryWithdrawal;
  /**
   * #20993 — ce que la porte vient d'écrire sur la ligne (ses champs
   * d'arrivée). Dans la course où une sortie a déjà refermé la ligne, l'état
   * d'avant ne se repose que si la ligne porte encore cette empreinte : un
   * passage SUIVANT (sortie → porte B → sortie) a réécrit le rang, le lien, le
   * nom, et l'instantané d'avant la porte A ne l'écrase pas.
   */
  readonly wrote?: SalonEntryArrival;
};

export type SalonEntryWithdrawal = Partial<ConversationEntryDeparture>;

export type SalonEntryArrival = Readonly<Record<string, unknown>>;

/** Les colonnes scalaires qu'une porte écrit à chaque arrivée et qui désignent CE passage. */
/**
 * Sans `displayName` : `participantNameSnapshots` le réécrit sur toutes les
 * lignes d'un compte qui se renomme, inactives comprises — un renommage dans la
 * fenêtre ferait rater l'empreinte du cas simple. `shareLinkId: null` n'apparie
 * qu'un `null` EXPLICITE (Mongo) : c'est ce que les portes écrivent, et la sortie
 * ne touche pas la colonne.
 */
const ARRIVAL_FINGERPRINT = ['type', 'role', 'language', 'shareLinkId'] as const;

export function arrivalFingerprint(wrote: SalonEntryArrival | undefined): Record<string, unknown> {
  if (!wrote) return {};
  return Object.fromEntries(ARRIVAL_FINGERPRINT.filter((key) => key in wrote).map((key) => [key, wrote[key]]));
}

function admissionWritesEntrant(admission: CommunityAdmission, userId: string): boolean {
  if (admission.kind !== 'admitted') return false;
  return [...admission.reactivations, ...admission.creations].some((entrant) => entrant.userId === userId);
}

type MembershipReread = 'member' | 'absent' | 'unreadable';

async function rereadMembership(
  prisma: Pick<PrismaClient, 'communityMember'>,
  entry: SalonEntryToConfirm & { readonly community: SalonCommunity },
): Promise<MembershipReread> {
  try {
    const row = await prisma.communityMember.findFirst({
      where: { communityId: entry.community.communityId, userId: entry.userId, ...activeMembers },
      select: { id: true },
    });
    return row === null ? 'absent' : 'member';
  } catch (error) {
    logger.warn('salon entry membership unreadable, entry withdrawn', { conversationId: entry.conversationId, error });
    return 'unreadable';
  }
}

async function stillMember(
  prisma: Pick<PrismaClient, 'communityMember'>,
  entry: SalonEntryToConfirm & { readonly community: SalonCommunity },
): Promise<boolean> {
  return (await rereadMembership(prisma, entry)) === 'member';
}

/**
 * Le verdict d'une entrée revérifiée (#20930) : `confirmed` (l'entrée tient),
 * `withdrawn` (la relecture PROUVE que la personne n'est plus membre — une
 * course avec un retrait) et `unverifiable` (la relecture n'a rien prouvé :
 * elle a levé). Les deux derniers referment la ligne pareillement
 * (fail-closed) ; ils ne se disent pas pareil — le premier est un refus, le
 * second une panne à réessayer.
 */
export type SalonEntryCheck = 'confirmed' | 'withdrawn' | 'unverifiable';

/**
 * Ce qu'une porte répond à `unverifiable` : 503, la personne réessaie (#20930).
 * Les SDK iOS et Android rejouent un 503 d'eux-mêmes (trois fois, recul
 * exponentiel) : c'est sans danger, chaque rejeu repart du verdict — la ligne
 * est déjà refermée, rien n'a été annoncé, l'usage d'un lien est rendu.
 *
 * `withdrawn` comme `unverifiable` ne GARANTISSENT pas une ligne fermée : si
 * la fermeture elle-même lève, elle s'inscrit au registre des fermetures
 * manquées (#20950) et la ligne reste active jusqu'au balayage horaire.
 */
export const SALON_ENTRY_UNVERIFIABLE = {
  status: 503,
  code: 'COMMUNITY_MEMBERSHIP_UNVERIFIABLE',
  message: 'L’appartenance à la communauté n’a pas pu être vérifiée — réessayez dans un instant',
} as const;

/**
 * L'ENTRÉE REVÉRIFIÉE AU MOMENT D'ÉCRIRE (#16711).
 *
 * `planSalonEntry` admet un membre actif de la communauté sans rien écrire. Un
 * retrait commis entre ce verdict et l'écriture de sa ligne `Participant`
 * passe inaperçu : la sortie de #16704 écrit le retrait PUIS lit les salons, et
 * peut lire avant que la ligne neuve n'existe. Revérifier l'appartenance APRÈS
 * l'écriture ferme la fenêtre — de deux écritures croisées, l'une des deux
 * lectures voit forcément l'autre. Une entrée démentie referme la ligne qu'elle
 * vient d'écrire et se refuse, avant toute annonce.
 *
 * Pas de relecture quand rien ne garde le salon, quand l'entrant est le
 * créateur de la communauté, ou quand l'admission l'ÉCRIT elle-même membre (la
 * réactivation d'un retiré passe par `isActive: false`, donc un retrait
 * concurrent est défait par elle, jamais ignoré).
 *
 * Fail-closed : une relecture qui lève vaut un démenti. Ne rejette jamais ; une
 * ligne que le retrait n'a pas pu refermer s'inscrit au registre des fermetures
 * manquées, que le balayage horaire rejoue (#20950) — un entrant qui n'a jamais
 * été membre n'a pas de ligne de membre inactive à rattraper.
 */
export async function checkSalonEntry(
  prisma: Pick<PrismaClient, 'communityMember' | 'participant'>,
  entry: SalonEntryToConfirm,
): Promise<SalonEntryCheck> {
  const { community } = entry;
  if (!community) return 'confirmed';
  if (entry.userId === community.createdBy) return 'confirmed';
  if (admissionWritesEntrant(entry.admission, entry.userId)) return 'confirmed';
  const reread = await rereadMembership(prisma, { ...entry, community });
  if (reread === 'member') return 'confirmed';
  await withdrawSalonEntry(prisma, entry);
  return reread === 'absent' ? 'withdrawn' : 'unverifiable';
}

/** La projection booléenne de `checkSalonEntry`, pour les portes qui ne disent pas la cause. */
export async function confirmSalonEntry(
  prisma: Pick<PrismaClient, 'communityMember' | 'participant'>,
  entry: SalonEntryToConfirm,
): Promise<boolean> {
  return (await checkSalonEntry(prisma, entry)) === 'confirmed';
}

/**
 * L'ADMISSION QUI LÈVE APRÈS LA LIGNE (#20900).
 *
 * Chaque porte écrit la ligne `Participant` PUIS l'adhésion à la communauté
 * (`applyCommunityAdmission`). Une adhésion qui lève laissait un occupant qui
 * n'a jamais été membre d'un salon de communauté privée — hors de portée du
 * rattrapage, qui ne relit que les ANCIENS membres. L'écriture passe donc par
 * ici (rien n'est écrit quand aucune communauté ne garde le salon) : si elle
 * lève, la relecture décide. L'adhésion n'est pas là ⇒ la ligne
 * retourne à son état d'avant et l'erreur remonte (la porte répond comme à
 * toute panne, rien ne s'annonce). L'adhésion est là ⇒ c'est une étape
 * SUIVANTE qui a levé (clore les demandes en attente) : l'entrée tient.
 *
 * Le créateur de la communauté entre toujours dans ses salons : sa ligne ne se
 * referme pas. Une relecture qui lève vaut une adhésion absente (fail-closed).
 */
export async function writeSalonAdmission(
  prisma: Pick<PrismaClient, 'communityMember' | 'participant'>,
  entry: SalonEntryToConfirm,
  write: (community: SalonCommunity) => Promise<unknown>,
): Promise<void> {
  const { community } = entry;
  if (!community) return;
  try {
    await write(community);
  } catch (error) {
    if (entry.userId === community.createdBy || await stillMember(prisma, { ...entry, community })) {
      logger.warn('community admission step failed after membership was written, entry kept', { conversationId: entry.conversationId, error });
      return;
    }
    await withdrawSalonEntry(prisma, entry);
    throw error;
  }
}

/**
 * L'ordre d'une porte d'ENTRÉE, en un appel : l'adhésion à la communauté
 * (`write`, appelée seulement quand une communauté garde le salon), puis la revérification. Rend
 * `withdrawn` sur un démenti, `unverifiable` sur une relecture en panne (#20930) ; rejette seulement quand l'adhésion a levé sans
 * faire entrer la personne, la ligne étant déjà refermée (#16711, #20900).
 */
export async function admitAndCheckSalonEntry(
  prisma: Pick<PrismaClient, 'communityMember' | 'participant'>,
  entry: SalonEntryToConfirm,
  write: (community: SalonCommunity) => Promise<unknown>,
): Promise<SalonEntryCheck> {
  await writeSalonAdmission(prisma, entry, write);
  return checkSalonEntry(prisma, entry);
}

async function withdrawSalonEntry(
  prisma: Pick<PrismaClient, 'participant'>,
  entry: SalonEntryToConfirm,
): Promise<void> {
  try {
    await closeSalonEntry(prisma, entry);
  } catch (error) {
    logger.error('raced salon entry could not be withdrawn, kept for the next sweep', { conversationId: entry.conversationId, error });
    await recordMissedWithdrawal(entry);
  }
  invalidateParticipantLookup(entry.participantId, entry.conversationId);
}

/**
 * #20950 — la fermeture qui lève ne s'avale plus : la ligne reste celle d'un
 * occupant qui n'a jamais été membre, hors de portée du rattrapage des anciens
 * membres. Elle s'inscrit au registre des fermetures manquées, que le balayage
 * horaire rejoue (`replayMissedSalonWithdrawals`). Seul un salon gardé par une
 * communauté y entre : sans communauté, rien n'a été démenti.
 */
async function recordMissedWithdrawal(entry: SalonEntryToConfirm): Promise<void> {
  if (!entry.community) return;
  try {
    await salonWithdrawalBacklog().record({
      participantId: entry.participantId,
      conversationId: entry.conversationId,
      userId: entry.userId,
      communityId: entry.community.communityId,
      createdBy: entry.community.createdBy,
      now: entry.now,
      ...(entry.withdrawTo ? { withdrawTo: entry.withdrawTo } : {}),
      ...(entry.wrote ? { wrote: entry.wrote } : {}),
    });
  } catch (error) {
    logger.error('missed salon withdrawal could not be recorded', { conversationId: entry.conversationId, error });
  }
}

/** Ce qu'une fermeture relit de l'entrée démentie. */
type SalonEntryClosure = Pick<SalonEntryToConfirm, 'participantId' | 'now' | 'withdrawTo' | 'wrote'>;

/**
 * La fermeture d'une entrée démentie, qui REJETTE sur une panne. Elle ne
 * rallume rien, ne vise que la ligne encore active, et sur une ligne déjà
 * refermée ne repose que l'état d'avant de CE passage (`restoreBefore`). Le
 * rejeu du balayage (#20950) ne passe PAS par ici : une heure plus tard,
 * l'empreinte ne suffit plus à distinguer deux passages (`salonWithdrawalReplay.ts`).
 */
async function closeSalonEntry(prisma: Pick<PrismaClient, 'participant'>, entry: SalonEntryClosure): Promise<void> {
  const closed = await prisma.participant.updateMany({
    where: { id: entry.participantId, isActive: true },
    data: { ...(entry.withdrawTo ?? { leftAt: entry.now }), isActive: false },
  });
  if (closed.count === 0) await restoreBefore(prisma, entry);
}

/**
 * #20951 — même course : le rang, les droits, la borne d'historique, le lien
 * que la porte démentie a écrits se reposent aussi, sur la ligne restée
 * inactive. Seul `leftAt` garde la date de la sortie.
 *
 * #20933 — la ligne rallumée a déjà été refermée par une sortie CONCURRENTE (le
 * retrait de la communauté lit les salons après l'écriture de la porte et
 * ferme la ligne en `{ leftAt: now }`) : l'état d'avant n'a pas pu être rendu
 * par l'écriture ci-dessus. Seule la corbeille se repose — la réintégration
 * l'avait effacée, et sans elle la conversation sortait de « supprimé pour
 * moi » sans que la personne l'ait jamais retrouvée. `leftAt` garde la date de
 * la sortie, qui est un départ réel. Le `where` ne touche qu'une ligne
 * inactive que personne n'a remise à la corbeille entre-temps.
 *
 * #20993 — et qui porte encore l'empreinte de CETTE porte (`wrote`). Sans elle,
 * sortie → porte B légitime → sortie, le tout avant ce rattrapage, voyait
 * l'instantané d'avant la porte A écraser le rang, le lien et la borne du
 * passage B. Deux passages qui écrivent la même empreinte (deux ajouts de suite)
 * ne se distinguent pas : l'état d'avant se repose, comme sans passage B.
 */
async function restoreBefore(prisma: Pick<PrismaClient, 'participant'>, entry: SalonEntryClosure): Promise<void> {
  const { leftAt: _departure, deletedForMe, ...columns } = entry.withdrawTo ?? {};
  const stillThisPassage = { id: entry.participantId, isActive: false, ...arrivalFingerprint(entry.wrote) };
  // La corbeille D'ABORD : les colonnes d'avant remplacent celles de
  // l'empreinte, après quoi plus rien ne désignerait ce passage.
  if (deletedForMe) {
    await prisma.participant.updateMany({
      where: { ...stillThisPassage, ...unsetOrNull('deletedForMe') },
      data: { deletedForMe },
    });
  }
  if (Object.keys(columns).length === 0) return;
  await prisma.participant.updateMany({ where: stillThisPassage, data: { ...columns, isActive: false } });
}
