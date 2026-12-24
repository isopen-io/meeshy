import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isVoiceCloningAgeAdmitted, judgeDeclaredBirthDate, parseBirthDateDay } from '@meeshy/shared/utils/age';
import { ConsentValidationService } from './ConsentValidationService';

type VoiceOwnerId = string | null | undefined;

/**
 * La SEULE question à poser avant d'envoyer `generateVoiceClone: true` au translator (#17309) :
 * chaque personne dont la voix peut être clonée a-t-elle consenti, sans se déclarer mineure (#26323) ?
 * `ConsentValidationService.canUseVoiceCloning` porte la loi ; ce site la pose à toutes les voix
 * en jeu (des `User.id`), et échoue FERMÉ : identité absente, compte introuvable ou lecture en
 * échec ⇒ pas de clone.
 */
export async function voiceCloningAllowedFor(
  prisma: PrismaClient,
  voiceOwnerUserIds: readonly VoiceOwnerId[],
): Promise<boolean> {
  const owners = [...new Set(voiceOwnerUserIds)];
  if (owners.length === 0 || owners.some((owner) => !owner)) return false;
  try {
    const consents = new ConsentValidationService(prisma);
    const verdicts = await Promise.all(
      owners.map(async (owner) => (await consents.getConsentStatus(owner as string)).canUseVoiceCloning),
    );
    return verdicts.every(Boolean);
  } catch {
    return false;
  }
}

/** Un clone demandé (ou laissé au défaut historique « oui ») n'est servi que si toutes les voix y ont droit. */
export async function gatedVoiceClone(
  prisma: PrismaClient,
  params: { readonly requested: boolean | undefined; readonly voiceOwnerUserIds: readonly VoiceOwnerId[] },
): Promise<boolean> {
  if (params.requested === false) return false;
  return voiceCloningAllowedFor(prisma, params.voiceOwnerUserIds);
}

/**
 * `Message.senderId` désigne un `Participant`, jamais un `User` : la voix d'un message appartient
 * au compte derrière ce participant. Un participant sans compte (invité de lien) ou introuvable
 * rend `null`, que `voiceCloningAllowedFor` refuse.
 */
export async function userIdOfParticipant(prisma: PrismaClient, participantId: VoiceOwnerId): Promise<string | null> {
  if (!participantId) return null;
  try {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      select: { userId: true },
    });
    return participant?.userId ?? null;
  } catch {
    return null;
  }
}

const MAX_FORWARD_DEPTH = 10;

/**
 * À QUI est la voix d'une pièce audio (#26323). `forwarded: false` : la voix de qui l'envoie. Transférée : le compte de
 * son auteur, en remontant `forwardedFromAttachmentId`. Marquée `forwarded` sans lien (copie rediffusée), original supprimé, auteur sans compte, chaîne trop longue ou
 * lecture en échec rendent `userId: null` — transférée quand on ne sait pas — que `voiceCloningAllowedFor` refuse.
 */
export async function voiceOwnerOfAttachment(
  prisma: PrismaClient,
  attachmentId: string,
): Promise<{ readonly forwarded: false } | { readonly forwarded: true; readonly userId: string | null }> {
  try {
    let currentId = attachmentId;
    for (let depth = 0; depth <= MAX_FORWARD_DEPTH; depth++) {
      const piece = await prisma.messageAttachment.findUnique({
        where: { id: currentId },
        select: { forwardedFromAttachmentId: true, origin: true, message: { select: { senderId: true } } },
      });
      if (piece?.forwardedFromAttachmentId) {
        currentId = piece.forwardedFromAttachmentId;
        continue;
      }
      if (piece?.origin === 'forwarded') return { forwarded: true, userId: null };
      if (currentId === attachmentId && piece) return { forwarded: false };
      return { forwarded: true, userId: await userIdOfParticipant(prisma, piece?.message?.senderId) };
    }
    return { forwarded: true, userId: null };
  } catch {
    return { forwarded: true, userId: null };
  }
}

/** L'auteur de la voix d'une pièce de message, transférée ou non, accepte-t-il qu'on la reproduise AUJOURD'HUI (#26323) ? */
export async function attachmentVoiceMayBeCloned(prisma: PrismaClient, attachmentId: string): Promise<boolean> {
  const voice = await voiceOwnerOfAttachment(prisma, attachmentId);
  if (voice.forwarded) return voiceCloningAllowedFor(prisma, [voice.userId]);
  try {
    const piece = await prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: { message: { select: { senderId: true } } },
    });
    return voiceCloningAllowedFor(prisma, [await userIdOfParticipant(prisma, piece?.message?.senderId)]);
  } catch {
    return false;
  }
}

/**
 * Les pistes traduites qu'une NOUVELLE demande peut resservir : une piste clonée ne l'est plus dès que l'auteur de la
 * voix a retiré son accord — le retrait vaut pour les traductions demandées ensuite (#26323).
 */
export async function reusableVoiceTracks<T extends { readonly voiceCloned?: boolean }>(
  prisma: PrismaClient,
  attachmentId: string,
  tracks: readonly T[],
): Promise<T[]> {
  if (!tracks.some((track) => track.voiceCloned)) return [...tracks];
  return (await attachmentVoiceMayBeCloned(prisma, attachmentId)) ? [...tracks] : tracks.filter((track) => !track.voiceCloned);
}

/**
 * La date de naissance qui décide d'un octroi de clonage (#17309, #9927) : celle déjà posée prime ;
 * sinon celle que la requête déclare, écrite UNE fois et seulement si `PUT /me/birth-date` l'admettrait.
 * Sans aucune date, le clonage est admis (#26323) ; une date déclarée se juge même quand elle ne s'écrit pas.
 */
export function consentBirthDate(
  existingBirthDate: Date | null,
  declaredBirthDateText: string | undefined,
  now: Date,
): { readonly birthDateToWrite: Date | null; readonly cloningAgeAdmitted: boolean } {
  const declared = declaredBirthDateText ? parseBirthDateDay(declaredBirthDateText) : null;
  const birthDateToWrite = declared && !existingBirthDate && judgeDeclaredBirthDate(declared, now) === 'admitted' ? declared : null;
  return { birthDateToWrite, cloningAgeAdmitted: isVoiceCloningAgeAdmitted(existingBirthDate ?? declared, now) };
}
