import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../../utils/logger';

/**
 * REJOINDRE PENDANT LA SONNERIE N'EST PAS DÉCROCHER (#24453).
 *
 * `preAnswerEndProvesPickup` lisait la ligne `CallParticipant` vivante comme
 * preuve de décroché, parce que le web n'émettait `call:join` qu'au décroché.
 * iOS rejoint la room dès la SONNERIE (l'offre SDP doit y atteindre l'appareil
 * qui décrochera), et Android et le web vont le faire : la ligne ne prouve
 * alors plus rien. Le client le DÉCLARE par le marqueur additif `onRing: true`
 * de `call:join`.
 *
 * Le marqueur est PORTÉ PAR LA LIGNE (`CallParticipant.ringJoinedAt`), jamais
 * par la mémoire d'un processus : un redémarrage de la passerelle entre la
 * sonnerie et la fin ne le perd pas.
 *
 * Rétrocompatibilité (#9223) : un client sans marqueur écrit `ringJoinedAt`
 * nul, et une ligne écrite avant le champ n'en porte pas la clé — les deux
 * rendent le sens d'aujourd'hui (la ligne prouve le décroché).
 *
 * Une ligne marquée cesse d'être « sonnerie seule » de deux façons :
 * - le client rejoint SANS marqueur (il décroche : `clearRingJoin`) ;
 * - la ligne porte `answeredAt` (réponse SDP échangée, #18242 B1).
 */
export type RingJoinLine = {
  readonly ringJoinedAt?: Date | null;
  readonly answeredAt?: Date | null;
};

export const ringJoinStamp = (onRing: boolean | undefined, now: Date = new Date()): Date | null =>
  onRing === true ? now : null;

export const isRingJoinOnly = (line: RingJoinLine | null | undefined): boolean =>
  !!line && !!line.ringJoinedAt && !line.answeredAt;

/** Ce siège TIENT-IL l'appel : une ligne vivante qui n'est pas une simple sonnerie. */
export const hasPickedUp = (
  lines: readonly (RingJoinLine & { readonly participantId: string; readonly leftAt?: Date | null })[],
  participantId: string
): boolean => lines.some((line) => line.participantId === participantId && !line.leftAt && !isRingJoinOnly(line));

/** Une ligne d'appel lue avec son titulaire, telle que `include: { participant }` la rend. */
export type OwnedRingJoinLine = RingJoinLine & {
  readonly leftAt?: Date | null;
  readonly participant?: { readonly userId?: string | null } | null;
};

/**
 * LA RELANCE NE REPREND QU'UN APPEL OÙ L'ON A PRIS PART (#24466). Vrai quand
 * toutes les lignes VIVANTES de `userId` ne sont que des sonneries : l'appel
 * qu'une app relancée rejoindrait seule, micro ouvert, est un appel que
 * l'utilisateur n'a jamais décroché. Aucune ligne vivante ⇒ faux (rien à dire).
 */
export const holdsOnlyRingJoinLines = (lines: readonly OwnedRingJoinLine[], userId: string): boolean => {
  const live = lines.filter((line) => line.participant?.userId === userId && !line.leftAt);
  return live.length > 0 && live.every(isRingJoinOnly);
};

/**
 * Le client rejoint sans marqueur une ligne qui porte le sien : il a décroché.
 * Écriture gardée (la clé peut être absente) ; une panne se journalise et ne
 * fait jamais échouer la jointure.
 */
export async function clearRingJoin(
  prisma: Pick<PrismaClient, 'callParticipant'>,
  line: (RingJoinLine & { readonly id: string }) | null | undefined,
  onRing: boolean | undefined
): Promise<void> {
  if (onRing === true || !line || !line.ringJoinedAt) return;
  try {
    await prisma.callParticipant.updateMany({
      where: { id: line.id, ringJoinedAt: { not: null } },
      data: { ringJoinedAt: null }
    });
  } catch (error) {
    logger.warn('Failed to clear ring-join marker', {
      line: line.id,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}
