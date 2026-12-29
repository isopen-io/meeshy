import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { contentExitLaw } from '@meeshy/shared/utils/content-exit-law';
import { endToEndSealsRow } from '@meeshy/shared/utils/end-to-end-row';

import type { Message } from '@/lib/api/types';
import { placeOf } from '@/lib/view/message-body';
import { metadataOf } from '@/lib/view/message-metadata';

/**
 * Ce que l'appareil sait d'un message au moment de le garder (#26055). Aucun fait n'a de valeur par défaut : ce qui n'est pas
 * connu se lit fermé. Même loi qu'iOS et Android (`KernelKeptGate`), vecteurs communs :
 * `packages/shared/fixtures/kernel-kept-gate.vectors.json`.
 */
export type KernelKeptFacts = {
  readonly messageType: string;
  readonly messageSource: string;
  readonly isDeleted: boolean;
  readonly hasExpired: boolean;
  /** La personne lit encore cette conversation. */
  readonly hasAccess: boolean;
  readonly isEphemeral: boolean;
  readonly isViewOnce: boolean;
  readonly isBlurred: boolean;
  readonly hasProtectedPiece: boolean;
  /** Une position en direct, même finie : sa carte n'est pas un lieu. */
  readonly hasLivePlace: boolean;
  readonly isSent: boolean;
  readonly isDecrypted: boolean;
};

export type KernelKeptRefusal = 'gone' | 'protected' | 'livePlace' | 'notAPerson' | 'notSent' | 'undecrypted' | 'unknownType';

const PEOPLE: readonly string[] = ['user', 'agent'];
const TYPES: readonly string[] = ['text', 'image', 'file', 'audio', 'video', 'location', 'poll', 'sticker'];

/** `null` : le message se garde. Se lit DEUX fois, au geste puis juste avant la validation, dans l'état local seulement. */
export function keptRefusalOf(facts: KernelKeptFacts): KernelKeptRefusal | null {
  const type = facts.messageType.toLowerCase();
  if (facts.isDeleted || facts.hasExpired || !facts.hasAccess) return 'gone';
  if (facts.isEphemeral || facts.isViewOnce || facts.isBlurred || facts.hasProtectedPiece) return 'protected';
  if (facts.hasLivePlace) return 'livePlace';
  if (type === 'system' || !PEOPLE.includes(facts.messageSource.toLowerCase())) return 'notAPerson';
  if (!facts.isSent) return 'notSent';
  if (!facts.isDecrypted) return 'undecrypted';
  return TYPES.includes(type) ? null : 'unknownType';
}

/** L'entrée « Ajouter au Kernel » : offerte aussi pour un type que cette version ne connaît pas, dont le refus dit quoi faire. */
export const offersWholeMessage = (refusal: KernelKeptRefusal | null): boolean => refusal === null || refusal === 'unknownType';

const GONE: KernelKeptFacts = {
  messageType: '',
  messageSource: '',
  isDeleted: true,
  hasExpired: false,
  hasAccess: false,
  isEphemeral: false,
  isViewOnce: false,
  isBlurred: false,
  hasProtectedPiece: false,
  hasLivePlace: false,
  isSent: false,
  isDecrypted: false,
};

const LOCAL_ID = 'cid_';

type Veil = { readonly isViewOnce?: boolean | null; readonly isBlurred?: boolean | null; readonly effectFlags?: number | null };

/** Une pièce dont la vue unique ou le flou n'est pas DIT absent est fermée ; ses effets, facultatifs, ne font qu'en ajouter. */
const isOpened = ({ isViewOnce, isBlurred, effectFlags }: Veil): boolean =>
  isViewOnce === false && isBlurred === false && ((effectFlags ?? 0) & (MESSAGE_EFFECT_FLAGS.VIEW_ONCE | MESSAGE_EFFECT_FLAGS.BLURRED)) === 0;

/** `message:new` ne sert pas la fiche d'un lieu : sa sorte la remplace (#26614). Ni l'une ni l'autre : il compte comme en direct. */
const isLivePlace = (message: Message & { readonly locationKind?: unknown }): boolean => {
  const metadata = metadataOf(message);
  if (message.locationKind === 'live' || metadata?.liveLocation != null) return true;
  return metadata === null && message.locationKind !== 'fixed' && placeOf(message) !== null;
};

/** Les faits d'un message du fil. `failed` : son envoi a échoué. Un message que le fil ne montre plus est parti. */
export function keptFactsOf(message: Message | undefined, { hasAccess, failed, now }: { readonly hasAccess: boolean; readonly failed: boolean; readonly now: number }): KernelKeptFacts {
  if (message === undefined) return GONE;
  const pieces = message.attachments ?? [];
  const flags = message.effectFlags;
  return {
    messageType: message.messageType ?? 'system',
    messageSource: message.messageSource ?? '',
    isDeleted: message.deletedAt != null,
    hasExpired: message.expiresAt != null && !(new Date(message.expiresAt).getTime() > now),
    hasAccess,
    isEphemeral: flags === undefined || contentExitLaw(message).nature !== 'ordinary',
    isViewOnce: message.isViewOnce !== false || ((flags ?? 0) & MESSAGE_EFFECT_FLAGS.VIEW_ONCE) !== 0,
    isBlurred: message.isBlurred !== false || ((flags ?? 0) & MESSAGE_EFFECT_FLAGS.BLURRED) !== 0,
    hasProtectedPiece: !pieces.every(isOpened),
    hasLivePlace: isLivePlace(message),
    isSent: message.id !== '' && !message.id.startsWith(LOCAL_ID) && !failed,
    isDecrypted: message.isEncrypted === false && !endToEndSealsRow(message) && pieces.every(({ isEncrypted }) => isEncrypted === false),
  };
}
