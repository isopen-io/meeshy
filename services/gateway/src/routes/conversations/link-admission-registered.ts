import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { announceConversationLanguageChange } from '../../services/message-translation/conversationLanguageChanges';
import type { LinkAdmissionRefusal } from '../../services/conversations/linkAdmission';
import {
  REJOIN_PARTICIPANT_STATE,
  type ConversationEntryDecision,
} from '../../services/conversations/conversationEntryAdmission';
import { commitParticipantRejoin } from '../../services/conversations/rejoinParticipantWrite';
import { SALON_ENTRY_UNVERIFIABLE, type SalonEntryCheck } from '../../services/conversations/salonEntryConfirmation';
import { postJoinSystemMessage } from '../../services/conversations/joinSystemMessage';
import { cutClearTalkieOnEndToEndReturn, pairsSealedBeforeReturn } from '../../services/conversations/endToEndReturnTalkieCut';
import { resolveEntryRights } from '../../services/participantRights';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { claimLinkUse, LINK_EXHAUSTED_RACE, releaseLinkUse } from './link-admission-claim';
import type {
  LinkJoinBroadcast,
  LinkJoinOutcome,
  ParticipantRow,
  ShareLinkWithConversation,
} from './link-admission';

/**
 * L'admission d'un INSCRIT par lien partagé — la réservation d'une place du
 * lien, l'écriture (ou la réintégration) de sa ligne `Participant`, la
 * revérification de son appartenance à la communauté, puis l'annonce.
 *
 * Sortie de `link-admission.ts` au lot #20933, pour la même raison que son
 * jumeau invité (`link-admission-guest.ts`, #16837) : ce fichier-là DÉCIDE, et
 * pesait 997 lignes. La règle que ce lot y ajoute est une règle de la seule
 * ÉCRITURE — **tout ce qui suit la réservation et n'aboutit pas à une entrée
 * rend la place** — et elle n'a de forme lisible que si la réservation et tout
 * ce qu'elle couvre vivent ensemble.
 */

export const COMMUNITY_MEMBERS_ONLY: LinkAdmissionRefusal = {
  granted: false,
  status: 403,
  code: 'COMMUNITY_MEMBERS_ONLY',
  message: 'Cette conversation est réservée aux membres de sa communauté',
};

const MEMBERSHIP_UNVERIFIABLE: LinkAdmissionRefusal = { granted: false, ...SALON_ENTRY_UNVERIFIABLE };

const BANNED: LinkAdmissionRefusal = { granted: false, status: 403, code: 'BANNED', message: 'Vous avez été banni de cette conversation' };
const VANISHED: LinkAdmissionRefusal = { granted: false, status: 409, code: 'LINK_EXHAUSTED', message: 'État de participation introuvable' };

type ClaimedEntry =
  | { readonly kind: 'entered'; readonly participant: ParticipantRow; readonly displayName: string; readonly language: string }
  | { readonly kind: 'refused'; readonly refusal: LinkAdmissionRefusal };

export async function joinAsRegistered(
  prisma: PrismaClient,
  shareLink: ShareLinkWithConversation,
  userId: string,
  entry: ConversationEntryDecision,
  broadcast: LinkJoinBroadcast | undefined,
  /**
   * #18384 — l'admission dans la ROOM, à appeler AVANT le message d'arrivée :
   * l'arrivant doit être dans `conversation:<id>` quand son propre message
   * d'arrivée y passe, la file hors ligne ne le rattrapant pas.
   */
  admitToRoom: (() => Promise<void>) | undefined,
  /** #16711 — l'appartenance revérifiée après l'écriture ; tout verdict autre que `confirmed` referme la ligne (#20930). */
  confirmEntry: (participantId: string, wrote: Readonly<Record<string, unknown>>) => Promise<SalonEntryCheck>
): Promise<LinkJoinOutcome> {
  // « Déjà membre » ne consomme rien du lien : aucune place nouvelle n'est
  // prise, donc aucun incrément.
  if (entry.outcome === 'already-member' && entry.participantId) {
    const existing = await prisma.participant.findUnique({ where: { id: entry.participantId } });
    // La ligne désignée par `resolveConversationEntry` a disparu entre les
    // deux lectures — fail-closed, pas de recréation silencieuse.
    if (!existing) return { kind: 'refused', refusal: VANISHED };
    return {
      kind: 'joined',
      outcome: 'already-member',
      shareLink,
      participant: existing,
      rights: resolveEntryRights(existing, undefined, shareLink.allowViewHistory),
    };
  }

  const claimed = await claimLinkUse(prisma, shareLink.id, shareLink.maxUses);
  if (!claimed) return { kind: 'refused', refusal: LINK_EXHAUSTED_RACE };

  // #20900, #20933 — la place prise ne sert qu'à une ENTRÉE. Un refus (ban
  // tombé dans la fenêtre, ligne disparue, démenti de la communauté) ou une
  // panne (profil illisible, création ou adhésion qui lève) la rend, sans
  // quoi un lien à `maxUses` s'épuisait en refus que personne n'a consommés.
  // #23572 — la paire se juge sur l'état d'AVANT l'écriture.
  const sealedBefore = await pairsSealedBeforeReturn(prisma, { conversationId: shareLink.conversationId, conversation: shareLink.conversation, returningUserId: userId });
  const written = await writeClaimedEntry(prisma, shareLink, userId, entry, confirmEntry)
    .catch((error: unknown) => releaseLinkUse(prisma, shareLink.id).then((): never => { throw error; }));
  if (written.kind === 'refused') {
    await releaseLinkUse(prisma, shareLink.id);
    return written;
  }
  const { participant } = written;
  announceConversationLanguageChange({ kind: 'arrival', conversationId: shareLink.conversationId, language: written.language, readerUserId: userId });
  // #23438 — un tête-à-tête que le serveur ne lit pas, de nouveau à deux : la voix en clair de la paire s'arrête.
  await cutClearTalkieOnEndToEndReturn(prisma, { conversationId: shareLink.conversationId, conversation: shareLink.conversation, returningUserId: userId, sealedBefore });

  // #18384 — la room D'ABORD. Fail-OPEN : un adaptateur en panne ne doit pas
  // retenir une arrivée déjà PERSISTÉE ; l'arrivant retrouvera le message au
  // premier chargement du fil.
  if (admitToRoom) await admitToRoom();

  await postJoinSystemMessage(
    { prisma, broadcast },
    {
      conversationId: shareLink.conversationId,
      participantId: participant.id,
      displayName: written.displayName,
      isAnonymous: false,
      viaShareLink: true,
    }
  );

  return {
    kind: 'joined',
    outcome: entry.outcome === 'rejoin' ? 'rejoin' : 'new',
    shareLink,
    participant,
    rights: resolveEntryRights(participant, undefined, shareLink.allowViewHistory),
  };
}

/**
 * Tout ce que la place réservée couvre : la lecture du profil, l'écriture de
 * la ligne et la revérification. Rend `refused` sans rien laisser debout ;
 * rejette sur une panne, la ligne étant déjà refermée par l'admission (#20900).
 */
async function writeClaimedEntry(
  prisma: PrismaClient,
  shareLink: ShareLinkWithConversation,
  userId: string,
  entry: ConversationEntryDecision,
  confirmEntry: (participantId: string, wrote: Readonly<Record<string, unknown>>) => Promise<SalonEntryCheck>
): Promise<ClaimedEntry> {
  const joiningUserInfo = await prisma.user.findUnique({
    where: { id: userId },
    select: { displayName: true, username: true, ...RECIPIENT_LANG_SELECT },
  });

  const linkMemberFields = {
    type: 'user',
    displayName: joiningUserInfo?.displayName || joiningUserInfo?.username || 'User',
    role: 'member',
    // #9711 — la langue du COMPTE, descendue de son prisme. Omise, la ligne
    // prenait le défaut `"en"` du schéma, et un rejoin la gardait fausse.
    language: recipientLanguage(joiningUserInfo, 'fr'),
    permissions: {
      canSendMessages: true,
      canSendFiles: true,
      canSendImages: true,
      // Un utilisateur NOMMÉ entrant par lien est un membre à part entière —
      // cohérent avec `NEW_MEMBER_PERMISSIONS` (`services/participantRights.ts`)
      // et avec `canSendFiles`/`canSendImages` ci-dessus (#6091).
      canSendVideos: true,
      canSendAudios: true,
      // Refus ASSUMÉS, alignés sur `NEW_MEMBER_PERMISSIONS`.
      canSendLocations: false,
      canSendLinks: false,
      canViewHistory: shareLink.allowViewHistory,
    },
    shareLinkId: shareLink.id,
  };

  let participant: ParticipantRow;
  if (entry.outcome === 'rejoin' && entry.participantId) {
    // #19688 — la garde est AUSSI dans le `where` de l'écriture : un
    // bannissement commis entre la décision d'`admitLinkEntry` et cette ligne
    // ne doit pas être rallumé. Le refus est celui que la loi du lien rend
    // déjà en amont, mot pour mot.
    const committed = await commitParticipantRejoin<ParticipantRow>({
      prisma,
      participantId: entry.participantId,
      data: { ...linkMemberFields, ...REJOIN_PARTICIPANT_STATE },
    });
    if (committed.outcome === 'banned') return { kind: 'refused', refusal: BANNED };
    // Jumeau du refus d'« already-member » : la ligne désignée a disparu entre
    // les deux lectures — fail-closed, pas de recréation.
    if (committed.outcome === 'vanished') return { kind: 'refused', refusal: VANISHED };
    participant = committed.participant;
    invalidateParticipantLookup(entry.participantId, shareLink.conversationId);
  } else {
    participant = await prisma.participant.create({
      data: {
        conversationId: shareLink.conversationId,
        userId,
        ...linkMemberFields,
        joinedAt: new Date(),
      },
    });
  }
  const check = await confirmEntry(participant.id, linkMemberFields);
  if (check === 'withdrawn') return { kind: 'refused', refusal: COMMUNITY_MEMBERS_ONLY };
  if (check === 'unverifiable') return { kind: 'refused', refusal: MEMBERSHIP_UNVERIFIABLE };
  return { kind: 'entered', participant, displayName: linkMemberFields.displayName, language: linkMemberFields.language };
}
