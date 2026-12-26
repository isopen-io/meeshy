import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import type { SuggestedReplyItemKind, SuggestedReplyThreadItem, SuggestedReplyWitness } from '@meeshy/shared/types/suggested-replies';
import { contentExitLaw } from '@meeshy/shared/utils/content-exit-law';

import { prismFor, served, servedTranscript } from '@/lib/api/prism';
import type { Attachment, Message } from '@/lib/api/types';
import { endToEndSealed } from '@/lib/view/end-to-end-sealed';
import { isMineOf, kindOf } from '@/lib/view/message';
import { isSystemMessage } from '@/lib/view/message-badges';
import { metadataOf } from '@/lib/view/message-metadata';

/**
 * LE FIL TEL QUE LE LECTEUR L'A LU (#22910) — la projection des messages vers les
 * éléments que la loi partagée des réponses suggérées lit (`planSuggestedReplies`).
 *
 * Le texte est celui que la bulle SERT (`served`, même prisme et même langue choisie
 * que `bubble.tsx`), jamais une seconde descente. Les protections se DÉCLARENT ici ;
 * c'est la loi partagée, nourrie du témoin, qui décide de ce qui entre. Le web ne
 * détient aucune clé de bout en bout : un tel message est scellé, et la loi se tait.
 */
export type SuggestedReplyThreadInput = {
  readonly messages: readonly Message[];
  readonly viewer: { readonly id: string | null; readonly handle: string | null };
  /** Ce que le fil montre sans geste (`useThreadDisplayLanguages`), la MÊME liste que les bulles reçoivent. */
  readonly displayLanguages: readonly string[];
  readonly chosenOf?: (messageId: string) => string | undefined;
  readonly endToEndConversation: boolean;
  readonly now: number;
  /**
   * L'échéance d'un éphémère pour CE lecteur, en millisecondes — la loi du fil
   * (`suggestedReplyDeadlineOf`, `./deadline.ts`), remise par l'hôte. Absente : aucune.
   */
  readonly deadlineOf?: ((message: Message, isMine: boolean, now: number) => number | null) | undefined;
};

/** La loi remonte au plus seize entrées : la queue du fil suffit, même quand des éléments protégés s'y intercalent. */
const TAIL = 48;

type Flagged = { readonly isBlurred?: boolean | null; readonly effectFlags?: number | null };

const blurredOf = (subject: Flagged): boolean =>
  subject.isBlurred === true || ((subject.effectFlags ?? 0) & MESSAGE_EFFECT_FLAGS.BLURRED) !== 0;

const missedCallFrom = (message: Message): string | null => {
  const metadata = metadataOf(message);
  if (metadata === null || metadata['kind'] !== 'call' || metadata['outcome'] !== 'missed') return null;
  const initiator = metadata['initiatorId'];
  return typeof initiator === 'string' && initiator !== '' ? initiator : null;
};

const kindOfMessage = (message: Message, first: Attachment | undefined): SuggestedReplyItemKind => {
  if (message.sticker !== undefined && message.sticker !== null) return 'sticker';
  if (message.messageType === 'sticker') return 'sticker';
  if ((message.location !== undefined && message.location !== null) || message.messageType === 'location') return 'location';
  if (first === undefined) return 'text';
  const kind = kindOf(first);
  return kind === 'audio' ? 'voice' : kind;
};

const addressesViewer = (message: Message, viewer: SuggestedReplyThreadInput['viewer'], mine: ReadonlySet<string>): boolean => {
  if (message.replyToId !== undefined && mine.has(message.replyToId)) return true;
  if (viewer.id !== null && (message.mentionedUsers ?? []).some((user) => user.userId === viewer.id)) return true;
  return viewer.handle !== null && (message.validatedMentions ?? []).includes(viewer.handle);
};

const servedTextOf = (message: Message, input: SuggestedReplyThreadInput, kind: SuggestedReplyItemKind, first: Attachment | undefined) => {
  const preferredLanguages = prismFor({ readerLanguages: input.displayLanguages, displayLanguage: input.chosenOf?.(message.id) });
  const body = served({ preferredLanguages, originalLanguage: message.originalLanguage, translations: message.translations, original: message.content });
  if (kind !== 'voice' || body.text.trim() !== '' || first === undefined) return body;
  return servedTranscript({ preferredLanguages, attachment: first, fallbackLanguage: message.originalLanguage });
};

const itemOf = (message: Message, input: SuggestedReplyThreadInput, mine: ReadonlySet<string>): SuggestedReplyThreadItem => {
  const viewerId = input.viewer.id ?? '';
  const isMine = viewerId !== '' && isMineOf(message, viewerId);
  const caller = isSystemMessage(message) ? missedCallFrom(message) : null;
  const protection = {
    nature: contentExitLaw(message).nature,
    blurred: blurredOf(message) || (message.attachments ?? []).some(blurredOf),
    endToEnd: input.endToEndConversation || endToEndSealed(message),
    deleted: message.deletedAt !== undefined && message.deletedAt !== null,
    expiresAt: input.deadlineOf?.(message, isMine, input.now) ?? null,
  } as const;

  if (caller !== null) {
    return { id: message.id, role: caller === viewerId ? 'me' : 'other', speaker: caller, text: null, language: null, kind: 'missed-call', ...protection };
  }
  if (isSystemMessage(message)) return { id: message.id, role: 'system', speaker: 'system', ...protection };

  const first = message.attachments?.[0];
  const kind = kindOfMessage(message, first);
  const text = servedTextOf(message, input, kind, first);
  const seconds = kind === 'voice' && typeof first?.duration === 'number' ? first.duration / 1000 : null;
  return {
    id: message.id,
    role: isMine ? 'me' : 'other',
    speaker: message.senderId,
    text: text.text,
    language: text.language === '' ? null : text.language,
    kind,
    durationSeconds: seconds,
    addressesMe: !isMine && addressesViewer(message, input.viewer, mine),
    ...protection,
  };
};

export function suggestedReplyItemsOf(input: SuggestedReplyThreadInput): readonly SuggestedReplyThreadItem[] {
  const tail = input.messages.slice(-TAIL);
  const viewerId = input.viewer.id ?? '';
  const mine = new Set(viewerId === '' ? [] : input.messages.filter((message) => isMineOf(message, viewerId)).map((message) => message.id));
  return tail.map((message) => itemOf(message, input, mine));
}

/**
 * CE QUE CETTE VISITE A OUVERT — `shown` : les flous et les vues uniques dont le contenu
 * est à l'écran en ce moment (re-voilé, il en sort) ; `displayed` : les flammes affichées
 * pendant la visite. Le web ne déchiffre rien : `decrypted` reste vide.
 */
export function suggestedReplyWitnessOf(input: { readonly shown: ReadonlySet<string>; readonly displayed: ReadonlySet<string> }): SuggestedReplyWitness {
  const shown = [...input.shown];
  return { displayed: [...input.displayed], revealed: shown, opened: shown, decrypted: [] };
}
