/**
 * LA FRAPPE RETENUE PASSE ENTRE SANGS (#25240, directive porteur #25217).
 *
 * « La configuration fantôme ne s'applique pas au Sang. » Un sujet qui retient
 * son indicateur de frappe (`showTypingIndicator` coupé) ne le montre plus à la
 * room de la conversation, mais ses Sangs le reçoivent quand même, quel que
 * soit leur propre réglage.
 *
 * Ce module décide OÙ part un verbe de frappe ; `StatusHandler` décide QUAND.
 *
 * - `room` : la room de la conversation, sous l'exclusion que la loi des
 *   cercles et le blocage composent (`_typingAudienceVerdict`). C'est le chemin
 *   nominal, et il ne lit rien ici : aucun lien de Sang ne se lit quand
 *   personne ne retient sa frappe.
 * - `blood` : les rooms PERSONNELLES des lecteurs que la même loi ADMET, qui
 *   sont du même Sang (`bloodBondedAmong`, site unique du lien) ET participants
 *   VIVANTS de la conversation (`PARTICIPATION_VIVANTE`, bannis exclus). Les
 *   candidats sont les admis du verdict, donc la loi des cercles et le blocage
 *   restent au-dessus par construction. Les rooms personnelles traversent
 *   l'adaptateur Redis comme la room de conversation.
 *
 * FERMÉ : un lien illisible (`bloodBondedAmong` rend vide) ou une participation
 * illisible ou tronquée rendent AUCUNE room — rien ne part, jamais un repli
 * vers la room de conversation, qui montrerait la frappe à tous.
 *
 * La portée d'une rafale est la plus LARGE de ses `start` (`widerTypingReach`) :
 * le `typing:stop` doit atteindre quiconque a reçu un `start`. Une rafale
 * montrée à la room puis retenue se rétracte dans la room ; une rafale retenue
 * se rétracte vers les mêmes Sangs, relus au moment du `stop`.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { bloodBondedAmong, type BloodBondDb } from '../services/traces/bloodBond';
import { scanLiveParticipants } from './conversationAudienceRooms';

export type TypingReach = 'room' | 'blood';

export const reachOfTyping = (showsTyping: boolean): TypingReach => (showsTyping ? 'room' : 'blood');

export const widerTypingReach = (previous: TypingReach | undefined, next: TypingReach): TypingReach =>
  previous === 'room' ? 'room' : next;

export type TypingTargets =
  | { readonly kind: 'conversation'; readonly room: string; readonly exceptRooms: ReadonlyArray<string> }
  | { readonly kind: 'blood'; readonly rooms: ReadonlyArray<string> };

export type TypingBloodDb = BloodBondDb & Pick<PrismaClient, 'participant'>;

type LiveRow = { readonly userId: string | null };

/** Les rooms personnelles des Sangs du frappeur, admis par la loi et participants vivants. */
export async function bloodTypingRooms(
  prisma: TypingBloodDb,
  input: {
    readonly typerUserId: string;
    readonly conversationId: string;
    readonly admittedUserIds: ReadonlyArray<string>;
    readonly onError: (error: unknown) => void;
  },
): Promise<ReadonlyArray<string>> {
  const bonded = await bloodBondedAmong(prisma, { anchorUserId: input.typerUserId, otherUserIds: input.admittedUserIds });
  if (bonded.size === 0) return [];
  const scan = await scanLiveParticipants<LiveRow>(prisma, input.conversationId, { userId: true }, {
    narrowing: [{ userId: { in: [...bonded] } }],
    onError: input.onError,
    scanLabel: 'typing-blood',
  });
  if (!scan.complete) return [];
  const live = new Set(scan.rows.flatMap((row) => (row.userId ? [row.userId] : [])));
  return [...bonded].filter((id) => live.has(id)).map((id) => ROOMS.user(id));
}
