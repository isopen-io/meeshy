/**
 * LA LOI D'APPARIEMENT DES STICKERS À DEUX (#22857) — deux moitiés envoyées par
 * deux personnes s'affichent comme UN sticker : leur fusion.
 *
 * Rien ne voyage de plus sur le fil. Chaque message porte déjà son sticker, et
 * la table des combinaisons (`utils/sticker-combinations.ts`) dit de chaque
 * sticker dans quelles combinaisons il entre. L'appariement se DÉDUIT de la
 * conversation, chez chaque client, par cette seule fonction. Un client qui ne
 * la connaît pas voit deux stickers qui se répondent, et rien ne casse.
 *
 * UNE MOITIÉ, PLUSIEURS COMBINAISONS. Un sticker porte une moitié par
 * combinaison où il entre : la moitié d'un duo existant peut être complétée par
 * la moitié d'origine ET par celle qu'un autre créateur a dessinée pour elle,
 * chacune affichant SA fusion. Un sticker peut aussi ouvrir une combinaison et
 * en compléter une autre, ou se combiner avec lui-même (les deux rôles de la
 * même clé : deux personnes l'envoient, il fusionne).
 *
 * La règle, message par message, du plus ancien au plus récent :
 * - une moitié désigne UNE candidate : le message auquel elle RÉPOND si elle
 *   répond à quelque chose, sinon le message juste au-dessus d'elle ;
 * - la candidate la complète si les deux stickers partagent une combinaison,
 *   chacun dans un rôle, qu'ils viennent de deux personnes, et qu'aucune fusion
 *   n'a déjà pris la candidate ;
 * - si plusieurs combinaisons les réunissent, la plus petite clé l'emporte ;
 * - sinon la moitié reste ouverte : elle appelle ses compléments.
 *
 * Trois conséquences voulues. Une moitié qui répond à autre chose ne fusionne
 * pas avec sa voisine : la réponse dit l'intention. Deux personnes qui
 * complètent la même moitié ne la partagent pas : la plus ancienne l'emporte,
 * quelle que soit la combinaison. Et un message ajouté ne défait jamais une
 * fusion : la candidate d'une moitié est toujours plus ancienne qu'elle.
 *
 * Le résultat ne dépend QUE de l'ensemble des moitiés d'un sticker, jamais de
 * l'ordre où elles sont déclarées : deux clients qui lisent la même table dans
 * deux ordres rendent la même conversation. L'ordre des clés est celui de leurs
 * unités UTF-16, le même en TypeScript et en Swift.
 *
 * La liste est la conversation telle qu'elle se lit, chaque message à sa place.
 * `halves` est vide pour tout ce qui n'est pas une moitié : un texte, un
 * sticker ordinaire, le sticker entier d'un duo, un message supprimé.
 *
 * Miroir, mêmes vecteurs (`fixtures/sticker-pairing/sticker-pairing.vectors.json`) :
 * `StickerPairing.swift` (MeeshySDK).
 */

export type StickerHalfRole = 'a' | 'b';

/** `key` nomme la combinaison ; `role` dit laquelle de ses deux moitiés. */
export type StickerHalf = { readonly key: string; readonly role: StickerHalfRole };

export type StickerPairingMessage = {
  readonly id: string;
  readonly senderId: string;
  readonly replyToId: string | null;
  readonly halves: readonly StickerHalf[];
};

/**
 * Ce qu'un message devient à l'écran.
 * - `none` : il n'est pas une moitié.
 * - `open` : une moitié seule, que l'une des moitiés `awaits` compléterait.
 * - `fusion` : la moitié qui complète. C'est ELLE qui porte le sticker entier
 *   de la combinaison `key`, signé de ses deux auteurs.
 * - `absorbed` : la moitié complétée par le message juste en dessous. Elle
 *   disparaît dans la fusion.
 * - `completed` : la moitié complétée plus loin dans la conversation. Elle
 *   reste à sa place et renvoie à la fusion.
 */
export type StickerPairing =
  | { readonly kind: 'none' }
  | { readonly kind: 'open'; readonly awaits: readonly StickerHalf[] }
  | { readonly kind: 'absorbed'; readonly intoId: string }
  | { readonly kind: 'completed'; readonly byId: string }
  | {
      readonly kind: 'fusion';
      readonly key: string;
      readonly withId: string;
      readonly authorA: string;
      readonly authorB: string;
    };

/** La moitié qu'un lecteur est invité à compléter, et les moitiés qui la complètent, à envoyer EN RÉPONSE à `messageId`. */
export type AwaitedStickerHalf = {
  readonly messageId: string;
  readonly complements: readonly StickerHalf[];
};

/** Au-delà de ce nombre de messages, une moitié restée seule n'est plus proposée à compléter. */
export const STICKER_PAIRING_REACH = 8;

const NONE: StickerPairing = { kind: 'none' };

export const complementaryStickerRole = (role: StickerHalfRole): StickerHalfRole => (role === 'a' ? 'b' : 'a');

const byCodeUnits = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const byHalf = (left: StickerHalf, right: StickerHalf): number =>
  byCodeUnits(left.key, right.key) || byCodeUnits(left.role, right.role);

/** Les moitiés qui compléteraient ce sticker : une par combinaison et par rôle, rangées par clé puis par rôle. */
export const stickerComplementsOf = (halves: readonly StickerHalf[]): readonly StickerHalf[] =>
  halves
    .map((half): StickerHalf => ({ key: half.key, role: complementaryStickerRole(half.role) }))
    .sort(byHalf)
    .filter((half, index, sorted) => {
      const previous = sorted[index - 1];
      return previous === undefined || byHalf(previous, half) !== 0;
    });

type Pair = {
  readonly earlier: number;
  readonly later: number;
  readonly key: string;
  readonly earlierRole: StickerHalfRole;
};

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

/** La moitié de `earlier` par laquelle `later` le complète : la plus petite clé, le rôle `a` d'abord. */
const completedHalfOf = (later: StickerPairingMessage, earlier: StickerPairingMessage | undefined): StickerHalf | null => {
  if (earlier === undefined || earlier.senderId === later.senderId) return null;
  const shared = earlier.halves
    .filter((half) => later.halves.some((other) => other.key === half.key && other.role !== half.role))
    .sort(byHalf);
  return shared[0] ?? null;
};

const pairsOf = (messages: readonly StickerPairingMessage[]): readonly Pair[] => {
  const indexById = new Map(messages.map((message, index) => [message.id, index] as const));
  return messages.reduce<readonly Pair[]>((pairs, message, later) => {
    const earlier = candidateIndexOf(messages, later, indexById);
    const half = completedHalfOf(message, messages[earlier]);
    if (half === null) return pairs;
    if (pairs.some((pair) => pair.earlier === earlier || pair.later === earlier)) return pairs;
    return [...pairs, { earlier, later, key: half.key, earlierRole: half.role }];
  }, []);
};

const fusionOf = (earlier: StickerPairingMessage, later: StickerPairingMessage, pair: Pair): StickerPairing => {
  const earlierIsA = pair.earlierRole === 'a';
  return {
    kind: 'fusion',
    key: pair.key,
    withId: earlier.id,
    authorA: earlierIsA ? earlier.senderId : later.senderId,
    authorB: earlierIsA ? later.senderId : earlier.senderId,
  };
};

/** L'appariement de chaque message, à la même place que le message. */
export const resolveStickerPairings = (messages: readonly StickerPairingMessage[]): readonly StickerPairing[] => {
  const pairs = pairsOf(messages);
  const asLater = new Map(pairs.map((pair) => [pair.later, pair] as const));
  const asEarlier = new Map(pairs.map((pair) => [pair.earlier, pair] as const));
  return messages.map((message, index): StickerPairing => {
    if (message.halves.length === 0) return NONE;
    const completing = asLater.get(index);
    const earlier = completing === undefined ? undefined : messages[completing.earlier];
    if (completing !== undefined && earlier !== undefined) return fusionOf(earlier, message, completing);
    const completed = asEarlier.get(index);
    const later = completed === undefined ? undefined : messages[completed.later];
    if (completed === undefined || later === undefined) {
      return { kind: 'open', awaits: stickerComplementsOf(message.halves) };
    }
    return completed.later === index + 1 ? { kind: 'absorbed', intoId: later.id } : { kind: 'completed', byId: later.id };
  });
};

/**
 * La moitié la plus récente qu'une AUTRE personne a laissée ouverte, dans les
 * `reach` derniers messages. Le client propose en premier les stickers qui la
 * complètent, et envoie celui qu'on choisit en réponse à `messageId` : la
 * fusion tient alors même si un autre message arrive entre-temps.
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
    .filter(({ message, index }) => index >= from && message.senderId !== viewerId)
    .flatMap(({ message, pairing }) => (pairing.kind === 'open' ? [{ messageId: message.id, complements: pairing.awaits }] : []))
    .at(-1);
  return found ?? null;
};
