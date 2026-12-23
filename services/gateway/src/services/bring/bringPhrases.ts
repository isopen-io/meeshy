/**
 * CE QU'UN BRING A DIT (#26042) : le message choisi en faisant sonner et la réponse choisie en arrêtant s'écrivent
 * dans la conversation privée des deux personnes, chacun signé de qui l'a dit, sous l'indicateur
 * `BringMessageMetadata`. La réponse part aussi, UNE fois, en notification à celui qui sonne.
 *
 * - Même chemin que la réaction d'appel (`../calls/callReactionMessage.ts`) : `postSystemNoticeWithOutcome`, ligne de
 *   membre, diffusion existante. Ce chemin ne notifie personne, n'appelle ni traducteur ni agent, et ne crédite rien
 *   au Jeu : la sonnerie et la notification de réponse suffisent, et les traductions naissent avec la ligne.
 * - Le tête-à-tête est celui de `bringConversation.ts` ; absent, il naît une seule fois, sous verrou. Chiffré de bout
 *   en bout, ou fermé : RIEN ne s'y écrit, et rien ne s'écrit à côté, dans une conversation en clair. Chiffré au
 *   repos : la ligne se scelle comme un envoi ordinaire. Le régime est relu après l'écriture, avant la diffusion.
 * - Une réponse SANS phrase (`phrase` absente) est celle d'une conversation de bout en bout, que le serveur n'apprend
 *   pas : rien ne s'écrit, la notification dit seulement qu'une réponse existe.
 * - `unheard` (l'expéditeur est tenu dans le silence) : la ligne naît masquée à l'autre et part par la diffusion
 *   ordinaire ; sa conversation, si elle naît, reste silencieuse, et le rang n'avance que chez l'expéditeur
 *   (`../conversations/ownClock.ts`). Il voit ce qu'il verrait à l'ordinaire.
 * - Détaché de la sonnerie et de l'arrêt : chaque échec se journalise, et la notification part même si la
 *   conversation n'a pas pu être écrite.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { bringMessageClientId, bringMessageMetadata, type BringMessageMark } from '@meeshy/shared/utils/bring-message';
import { bringMessagePhrase, bringReplyPhrase, writtenBringPhrase, type BringWrittenPhrase } from '@meeshy/shared/utils/bring-phrases';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { MessageTranslationJSON } from '../../utils/translation-transformer';
import { postSystemNoticeWithOutcome, type NoticeRecipient, type SystemNoticeDeps } from '../conversations/conversationNotice';
import type { DirectBirth } from '../conversations/createDirectConversation';
import type { DirectPair } from '../conversations/directPair';
import { noticeWriting, type NoticeRegime, type NoticeSealer } from '../conversations/noticeAtRest';
import { bringConversationOf, type BringConversation } from './bringConversation';
import { notifyBringReply, type BringReplyNotifyDeps } from './bringReplyNotification';
import { claimBringSaid, releaseBringSaid, tellBringReplyOnce, type BringLinkCache } from './bringSendLink';
import type { BringSpokenPhrase } from './bringService';

export type WrittenBringMessage = {
  readonly messageId: string;
  readonly conversationId: string;
  readonly author: NoticeRecipient;
  readonly content: string;
  readonly language: string;
  readonly mark: BringMessageMark;
  /** La ligne n'existe que pour son auteur : elle n'entre pas dans les compteurs, que les deux lisent. */
  readonly unheard?: true;
};

export type BringPhraseDeps = Omit<BringReplyNotifyDeps, 'prisma'> & {
  readonly prisma: Pick<PrismaClient, 'user'> & SystemNoticeDeps['prisma'];
  /** La loi de la paire, relue avant de dire une RÉPONSE : `fromUserId` peut-il encore faire sonner `toUserId` ? */
  readonly allowed: (fromUserId: string, toUserId: string) => Promise<boolean>;
  /** Les places uniques d'un Bring, partagées avec les messages que l'app envoie elle-même (`bringSendLink.ts`). */
  readonly cache: BringLinkCache;
  /** Un seul travail à la fois sous cette clé, à travers la flotte. */
  readonly exclusively: <T>(key: string, run: () => Promise<T>) => Promise<T>;
  readonly seal: NoticeSealer;
  readonly notice: Pick<SystemNoticeDeps, 'broadcast' | 'deliverTo'>;
  /** Fait naître le tête-à-tête d'une paire qui n'en a pas : `pair.userId` parle le premier. */
  readonly createConversation: (pair: DirectPair, birth: DirectBirth) => Promise<{ readonly id: string }>;
  /** Ce qui suit une ligne écrite : compteurs de la conversation, curseur de lecture de qui a répondu. */
  readonly afterWrite: (written: WrittenBringMessage) => Promise<void>;
  readonly report: (message: string, error: unknown) => void;
};

const authorOf = (spoken: BringSpokenPhrase): DirectPair =>
  spoken.direction === 'sent'
    ? { userId: spoken.fromUserId, peerId: spoken.toUserId }
    : { userId: spoken.toUserId, peerId: spoken.fromUserId };

const stillAllowed = (deps: BringPhraseDeps, { fromUserId, toUserId }: BringSpokenPhrase): Promise<boolean> =>
  deps.allowed(fromUserId, toUserId).catch((error: unknown) => {
    deps.report('Bring law unreadable:', error);
    return false;
  });

const markOf = (spoken: BringSpokenPhrase): BringMessageMark =>
  spoken.direction === 'sent'
    ? { bringId: spoken.bringId, direction: 'sent', phrase: spoken.phrase }
    : { bringId: spoken.bringId, direction: 'reply', phrase: spoken.phrase };

const phraseWrittenBy = (language: string, mark: BringMessageMark): BringWrittenPhrase =>
  mark.direction === 'sent'
    ? writtenBringPhrase(language, (lang) => bringMessagePhrase(lang, mark.phrase))
    : writtenBringPhrase(language, (lang) => bringReplyPhrase(lang, mark.phrase));

const storedTranslations = (texts: Readonly<Record<string, string>>, createdAt: Date): Record<string, MessageTranslationJSON> =>
  Object.fromEntries(Object.entries(texts).map(([language, text]) => [language, { text, translationModel: 'premium', confidenceScore: 1, createdAt }]));

const pairLock = ({ userId, peerId }: DirectPair): string => `bring:conversation:${[userId, peerId].sort().join(':')}`;

/** Le tête-à-tête de la paire, né UNE fois : la recherche se refait sous le verrou qui garde la création. */
async function conversationToWriteIn(deps: BringPhraseDeps, pair: DirectPair, birth: DirectBirth): Promise<BringConversation> {
  const existing = await bringConversationOf(deps.prisma, pair);
  if (existing) return existing;
  return deps.exclusively(pairLock(pair), async () =>
    (await bringConversationOf(deps.prisma, pair)) ?? { id: (await deps.createConversation(pair, birth)).id, readable: true, writable: true });
}

const regimeOf = (deps: BringPhraseDeps, conversationId: string): Promise<NoticeRegime | null> =>
  deps.prisma.conversation.findUnique({ where: { id: conversationId }, select: { encryptionMode: true, encryptionEnabledAt: true, serverEncryptionKeyId: true } });

/**
 * La conversation des deux, celle que la notification ouvre. `withdrawn` : elle a changé de régime pendant l'écriture.
 * `saidByApp` (#26050) : un message de l'app a déjà pris cette place, et s'est notifié lui-même.
 */
type Destination = { readonly conversationId: string | null; readonly withdrawn?: true; readonly saidByApp?: true };

/** La place est commune à l'app et à la passerelle ; illisible, la clé d'unicité de la ligne suffit à cette dernière. */
const claimed = (deps: BringPhraseDeps, mark: BringMessageMark): Promise<boolean> =>
  claimBringSaid(deps.cache, mark, 'gateway').then((place) => place !== null).catch((error: unknown) => {
    deps.report('Bring phrase not claimed:', error);
    return true;
  });

const released = (deps: BringPhraseDeps, mark: BringMessageMark): Promise<void> =>
  releaseBringSaid(deps.cache, mark).catch((error: unknown) => deps.report('Bring phrase claim not released:', error));

/** Écrit la phrase, et rend la conversation des deux, même si rien n'y est écrit. */
async function writeInConversation(deps: BringPhraseDeps, spoken: BringSpokenPhrase): Promise<Destination> {
  const pair = authorOf(spoken);
  const mark = markOf(spoken);
  if (mark.phrase === undefined) return { conversationId: (await bringConversationOf(deps.prisma, pair))?.id ?? null };
  const { id: conversationId, writable } = await conversationToWriteIn(deps, pair, { unspoken: true, peerUnaware: spoken.unheard === true });
  if (!writable) return { conversationId };

  const [participant, user, regime] = await Promise.all([
    deps.prisma.participant.findFirst({ where: { userId: pair.userId, conversationId, ...PARTICIPATION_VIVANTE }, select: { id: true, userId: true } }),
    deps.prisma.user.findUnique({ where: { id: pair.userId }, select: RECIPIENT_LANG_SELECT }),
    regimeOf(deps, conversationId),
  ]);
  const writing = noticeWriting(regime);
  if (!participant || writing === 'closed') return { conversationId };

  const author: NoticeRecipient = { id: participant.id, userId: pair.userId };
  const phrase = phraseWrittenBy(recipientLanguage(user, 'fr'), mark);
  const translations = storedTranslations(phrase.translations, deps.now());
  const sealed = writing === 'sealed'
    ? await deps.seal({ conversationId, mode: regime.encryptionMode, preferredKeyId: regime.serverEncryptionKeyId, content: phrase.content, translations })
    : undefined;
  if (!(await claimed(deps, mark))) return { conversationId, saidByApp: true };
  const outcome = await postSystemNoticeWithOutcome({ prisma: deps.prisma, ...deps.notice }, {
    conversationId,
    senderParticipantId: author.id,
    content: phrase.content,
    originalLanguage: phrase.language,
    translations,
    sealed,
    // Scellée, la ligne ne redit pas en clair, par son identifiant, la phrase qu'elle chiffre.
    metadata: bringMessageMetadata(sealed ? { bringId: mark.bringId, direction: mark.direction } : mark),
    clientMessageId: bringMessageClientId(mark),
    authoredBy: 'member',
    stillAdmitted: async () => noticeWriting(await regimeOf(deps, conversationId)) === writing,
    ...(spoken.unheard ? { hiddenFrom: { userId: pair.peerId, authorUserId: pair.userId } } : {}),
  });
  if (outcome.kind === 'not-persisted' || outcome.kind === 'withdrawn') deps.report('Bring phrase not written:', new Error(`${spoken.bringId} ${spoken.direction} ${outcome.kind}`));
  if (outcome.kind !== 'written' && outcome.kind !== 'already-written') await released(deps, mark);
  if (outcome.kind === 'written') {
    const messageId = (outcome.message as { readonly id: string }).id;
    await deps.afterWrite({ ...(spoken.unheard ? { unheard: true } : {}), messageId, conversationId, author, content: phrase.content, language: phrase.language, mark });
  }
  return { conversationId, ...(outcome.kind === 'withdrawn' ? { withdrawn: true } : {}) };
}

/**
 * La phrase peut-elle partir dans une notification ? Seulement si la conversation, relue APRÈS l'écriture, est lisible
 * par le serveur : devenue chiffrée de bout en bout entre-temps, ou illisible, la notification ne la dit pas.
 */
async function mayBeSaid(deps: BringPhraseDeps, { conversationId, withdrawn }: Destination): Promise<boolean> {
  if (conversationId === null || withdrawn) return false;
  try {
    return noticeWriting(await regimeOf(deps, conversationId)) !== 'closed';
  } catch (error) {
    deps.report('Bring conversation mode unreadable:', error);
    return false;
  }
}

/**
 * Ne rejette jamais. La notification suit l'écriture, pour ouvrir la conversation où la réponse se lit. Une réponse ne
 * s'écrit, ne crée ni ne notifie que si la loi de la paire est ENCORE ouverte ; illisible, elle est fermée.
 */
export async function recordBringPhrase(deps: BringPhraseDeps, spoken: BringSpokenPhrase): Promise<void> {
  if (spoken.direction === 'reply' && !(await stillAllowed(deps, spoken))) return;
  const destination = await writeInConversation(deps, spoken).catch((error: unknown): Destination => {
    deps.report('Bring phrase not written:', error);
    return { conversationId: null };
  });
  if (spoken.direction !== 'reply' || destination.saidByApp) return;
  if (!(await tellBringReplyOnce(deps.cache, spoken.bringId).catch(() => true))) return;
  const said = (await mayBeSaid(deps, destination)) ? spoken : { ...spoken, phrase: undefined };
  await notifyBringReply(deps, said, destination.conversationId).catch((error: unknown) => deps.report('Bring reply not notified:', error));
}
