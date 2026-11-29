import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import type { CommunityAdmission, SalonCommunity } from './communityMembershipSync';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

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
   */
  readonly withdrawTo?: SalonEntryWithdrawal;
};

export type SalonEntryWithdrawal = {
  readonly leftAt?: Date | null;
  readonly deletedForMe?: Date | null;
};

function admissionWritesEntrant(admission: CommunityAdmission, userId: string): boolean {
  if (admission.kind !== 'admitted') return false;
  return [...admission.reactivations, ...admission.creations].some((entrant) => entrant.userId === userId);
}

async function stillMember(
  prisma: Pick<PrismaClient, 'communityMember'>,
  entry: SalonEntryToConfirm & { readonly community: SalonCommunity },
): Promise<boolean> {
  try {
    const row = await prisma.communityMember.findFirst({
      where: { communityId: entry.community.communityId, userId: entry.userId, isActive: true },
      select: { id: true },
    });
    return row !== null;
  } catch (error) {
    logger.warn('salon entry membership unreadable, entry withdrawn', { conversationId: entry.conversationId, error });
    return false;
  }
}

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
 * ligne que le retrait n'a pas pu refermer est rattrapée par le balayage
 * (`reconcileCommunitySalons`), la personne ayant une ligne de membre inactive.
 */
export async function confirmSalonEntry(
  prisma: Pick<PrismaClient, 'communityMember' | 'participant'>,
  entry: SalonEntryToConfirm,
): Promise<boolean> {
  const { community } = entry;
  if (!community) return true;
  if (entry.userId === community.createdBy) return true;
  if (admissionWritesEntrant(entry.admission, entry.userId)) return true;
  if (await stillMember(prisma, { ...entry, community })) return true;
  try {
    await prisma.participant.updateMany({
      where: { id: entry.participantId, isActive: true },
      data: { ...(entry.withdrawTo ?? { leftAt: entry.now }), isActive: false },
    });
  } catch (error) {
    logger.error('raced salon entry could not be withdrawn', { conversationId: entry.conversationId, error });
  }
  invalidateParticipantLookup(entry.participantId, entry.conversationId);
  return false;
}
