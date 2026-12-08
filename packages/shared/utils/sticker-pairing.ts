/**
 * LA LOI D'APPARIEMENT DES STICKERS À DEUX (#22857) — deux moitiés envoyées par
 * deux personnes s'affichent comme UN sticker : leur fusion.
 *
 * Rien ne voyage de plus sur le fil. Chaque message porte déjà son sticker, et
 * le catalogue dit de chaque sticker s'il est une moitié (`u: { key, role }`,
 * `types/sticker-catalogue.ts`). L'appariement se DÉDUIT de la conversation,
 * chez chaque client, par cette seule fonction. Un client qui ne la connaît pas
 * voit deux stickers qui se répondent, et rien ne casse.
 *
 * La règle, message par message, du plus ancien au plus récent :
 * - une moitié désigne UNE candidate : le message auquel elle RÉPOND si elle
 *   répond à quelque chose, sinon le message juste au-dessus d'elle ;
 * - la candidate la complète si elle est une moitié du MÊME duo, de l'AUTRE
 *   rôle, d'une AUTRE personne, et qu'aucune fusion ne l'a déjà prise ;
 * - sinon la moitié reste ouverte : elle appelle sa complémentaire.
 *
 * Trois conséquences voulues. Une moitié qui répond à autre chose ne fusionne
 * pas avec sa voisine : la réponse dit l'intention. Deux personnes qui
 * complètent la même moitié ne la partagent pas : la plus ancienne l'emporte.
 * Et un message ajouté ne défait jamais une fusion : la candidate d'une moitié
 * est toujours plus ancienne qu'elle.
 *
 * La liste est la conversation telle qu'elle se lit, chaque message à sa place.
 * `half` est nul pour tout ce qui n'est pas une moitié : un texte, un sticker
 * ordinaire, le sticker entier d'un duo, un message supprimé.
 *
 * Miroir, mêmes vecteurs (`fixtures/sticker-pairing/sticker-pairing.vectors.json`) :
 * `StickerPairing.swift` (MeeshySDK).
 */

import type { StickerDuo } from '../types/sticker-catalogue.js';

export type StickerHalfRole = 'a' | 'b';

export type StickerHalf = { readonly key: string; readonly role: StickerHalfRole };

export type StickerPairingMessage = {
  readonly id: string;
  readonly senderId: string;
  readonly replyToId: string | null;
  readonly half: StickerHalf | null;
};

/**
 * Ce qu'un message devient à l'écran.
 * - `none` : il n'est pas une moitié.
 * - `open` : une moitié seule, qui attend le rôle `awaits`.
 * - `fusion` : la moitié qui complète. C'est ELLE qui porte le sticker entier,
 *   signé de ses deux auteurs.
 * - `absorbed` : la moitié complétée par le message juste en dessous. Elle
 *   disparaît dans la fusion.
 * - `completed` : la moitié complétée plus loin dans la conversation. Elle
 *   reste à sa place et renvoie à la fusion.
 */
export type StickerPairing =
  | { readonly kind: 'none' }
  | { readonly kind: 'open'; readonly awaits: StickerHalfRole }
  | { readonly kind: 'absorbed'; readonly intoId: string }
  | { readonly kind: 'completed'; readonly byId: string }
  | {
      readonly kind: 'fusion';
      readonly key: string;
      readonly withId: string;
      readonly authorA: string;
      readonly authorB: string;
    };

/** La moitié qu'un lecteur est invité à compléter, et le rôle qu'il doit envoyer, EN RÉPONSE à `messageId`. */
export type AwaitedStickerHalf = {
  readonly messageId: string;
  readonly key: string;
  readonly role: StickerHalfRole;
};

/** Au-delà de ce nombre de messages, une moitié restée seule n'est plus proposée à compléter. */
export const STICKER_PAIRING_REACH = 8;

const NONE: StickerPairing = { kind: 'none' };

export const complementaryStickerRole = (role: StickerHalfRole): StickerHalfRole => (role === 'a' ? 'b' : 'a');

/** La moitié que décrit une entrée du catalogue, ou nul si le sticker n'en est pas une. */
export const stickerHalfOf = (duo: StickerDuo | null | undefined): StickerHalf | null => {
  if (duo === null || duo === undefined) return null;
  if (duo.role === 'fusion') return null;
  return { key: duo.key, role: duo.role };
};

type Pair = { readonly earlier: number; readonly later: number };

const candidateIndexOf = (
  messages: readonly StickerPairingMessage[],
  index: number,
  indexById: ReadonlyMap<string, number>,
): number => {
  const replyToId = messages[index]?.replyToId ?? null;
  if (replyToId === null) return index - 1;
  const target = indexById.get(replyToId);
  return target === undefined || target >= index ? -1 : target;
};

const completes = (later: StickerPairingMessage, earlier: StickerPairingMessage | undefined): boolean => {
  if (later.half === null || earlier === undefined || earlier.half === null) return false;
  if (earlier.half.key !== later.half.key) return false;
  if (earlier.half.role === later.half.role) return false;
  return earlier.senderId !== later.senderId;
};

const pairsOf = (messages: readonly StickerPairingMessage[]): readonly Pair[] => {
  const indexById = new Map(messages.map((message, index) => [message.id, index] as const));
  return messages.reduce<readonly Pair[]>((pairs, message, later) => {
    const earlier = candidateIndexOf(messages, later, indexById);
    if (!completes(message, messages[earlier])) return pairs;
    if (pairs.some((pair) => pair.earlier === earlier || pair.later === earlier)) return pairs;
    return [...pairs, { earlier, later }];
  }, []);
};

const fusionOf = (earlier: StickerPairingMessage, later: StickerPairingMessage, key: string): StickerPairing => {
  const laterIsA = later.half?.role === 'a';
  return {
    kind: 'fusion',
    key,
    withId: earlier.id,
    authorA: laterIsA ? later.senderId : earlier.senderId,
    authorB: laterIsA ? earlier.senderId : later.senderId,
  };
};

/** L'appariement de chaque message, à la même place que le message. */
export const resolveStickerPairings = (messages: readonly StickerPairingMessage[]): readonly StickerPairing[] => {
  const pairs = pairsOf(messages);
  const asLater = new Map(pairs.map((pair) => [pair.later, pair] as const));
  const asEarlier = new Map(pairs.map((pair) => [pair.earlier, pair] as const));
  return messages.map((message, index): StickerPairing => {
    if (message.half === null) return NONE;
    const completing = asLater.get(index);
    const earlier = completing === undefined ? undefined : messages[completing.earlier];
    if (earlier !== undefined) return fusionOf(earlier, message, message.half.key);
    const completed = asEarlier.get(index);
    const later = completed === undefined ? undefined : messages[completed.later];
    if (completed === undefined || later === undefined) {
      return { kind: 'open', awaits: complementaryStickerRole(message.half.role) };
    }
    return completed.later === index + 1 ? { kind: 'absorbed', intoId: later.id } : { kind: 'completed', byId: later.id };
  });
};

/**
 * La moitié la plus récente qu'une AUTRE personne a laissée ouverte, dans les
 * `reach` derniers messages. Le client propose sa complémentaire en premier, et
 * l'envoie en réponse à `messageId` : la fusion tient alors même si un autre
 * message arrive entre-temps.
 */
export const awaitedStickerHalf = (
  messages: readonly StickerPairingMessage[],
  viewerId: string,
  reach: number = STICKER_PAIRING_REACH,
): AwaitedStickerHalf | null => {
  const pairings = resolveStickerPairings(messages);
  const from = Math.max(0, messages.length - reach);
  const found = messages
    .map((message, index) => ({ message, pairing: pairings[index] ?? NONE, index }))
    .filter(({ message, pairing, index }) => index >= from && pairing.kind === 'open' && message.senderId !== viewerId)
    .at(-1);
  if (found === undefined || found.message.half === null) return null;
  return {
    messageId: found.message.id,
    key: found.message.half.key,
    role: complementaryStickerRole(found.message.half.role),
  };
};
