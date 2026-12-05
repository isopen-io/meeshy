/**
 * LE BUDGET D'ENVOI D'UN MESSAGE, DÉPENSÉ ICI ET RENDU QUAND L'ÉCRITURE N'A PAS
 * EU LIEU (#21945).
 *
 * ## Le défaut
 *
 * Les deux budgets d'envoi étaient débités DEUX CRANS AU-DESSUS de la garde
 * d'idempotence : `MessageHandler` dépense, puis `MessagingService.handleMessage`
 * découvre que la ligne existe déjà (dédup précoce, ou rattrapage `P2002`) et
 * n'écrit RIEN. Le jeton restait consommé.
 *
 * Or « l'écriture n'a pas eu lieu » est ici le cas NOMINAL du dédoublonnage, et
 * le contrat des clients le PRESCRIT : sur un ack perdu, iOS se replie sur REST
 * puis réémet sur le socket **au même `clientMessageId`**
 * (`MessageSocketManager+Send.swift` : « le dedup gateway garantit l'absence de
 * doublon »), et l'outbox SQLite drainera le même message plus tard. Un seul
 * message pouvait donc payer trois ou quatre jetons. Avec
 * `MESSAGE_SEND_PER_CONVERSATION` à 10 par 10 secondes, quatre messages rejoués
 * saturaient la fenêtre, et le message SUIVANT — neuf — était refusé, pendant
 * que le seau avait été vidé par des rejeux de messages que le serveur possède
 * déjà.
 *
 * > L'idempotence garantit « pas de doublon ». Elle ne garantit pas « un rejeu
 * > est gratuit », et c'est cette seconde moitié qui décide de ce que
 * > l'utilisateur peut encore envoyer.
 *
 * ## Pourquoi un RENDU, et pas un débit déplacé sous le dédup
 *
 * Déplacer le débit sous la garde d'idempotence déplacerait aussi la protection
 * contre une rafale de cids NEUFS — la seule que ces deux seaux existent pour
 * poser — dans une unité qui ne les connaît pas. Le rendu est la forme que le
 * dépôt a déjà instruite pour « un débit accepté dont l'écriture n'a pas lieu »
 * (`spendCommunitySalonAdmissionUndoable` + `givenBackOnFailure`, #20740 /
 * #20795), et il laisse la garde là où elle protège.
 *
 * ## Pourquoi le rendu est BORNÉ
 *
 * Un rendu inconditionnel ferait d'un rejeu une lecture de base GRATUITE et
 * sans plafond : le dédup précoce coûte un `findFirst` par rejeu, et un script
 * qui réémet le même cid indéfiniment n'aurait plus rien à payer. C'est une
 * surface d'amplification qu'on ouvrirait en fermant un défaut de budget.
 *
 * `MESSAGE_SEND_REPLAY` la borne : au-delà de l'allocation, le rendu s'arrête
 * et un rejeu paie comme tout envoi. La dégradation est MONOTONE — dans le pire
 * cas, le comportement redevient exactement celui d'avant ce lot — et aucun
 * refus neuf n'est introduit : l'allocation décide du RENDU, jamais de ce qui
 * est servi. Un rejeu reste toujours honoré par la ligne existante.
 *
 * ## Ce que ce module ne rend PAS
 *
 * - Le jeton de COMPTE d'un envoi refusé par le seau de CONVERSATION. Un geste
 *   refusé coûte une unité, comme partout ailleurs dans le dépôt (#20795) :
 *   c'est une rafale, le débit est légitime.
 * - Le jeton d'un envoi refusé plus bas (longueur, blocage, permissions). Même
 *   raison.
 * - Le jeton d'une fenêtre qui a ROULÉ — le magasin ne l'a plus, et créditer
 *   la fenêtre suivante lui offrirait un jeton qu'elle n'a jamais chargé
 *   (`SocketRateLimiter.giveBack`).
 */
import {
  SOCKET_RATE_LIMITS,
  type RateLimitConfig,
  type RateLimitSpend,
} from '../../utils/socket-rate-limiter.js';
import type { MessageRateLimitScope } from './message-ack-shaping.js';

/**
 * La part du limiteur que ce module emploie — un PORT, pas la classe : le
 * module est pur et ses témoins tournent contre le vrai limiteur, mais rien ne
 * doit dépendre du magasin (`Map` aujourd'hui, Redis par #21946).
 */
export type MessageSendBudgetLimiter = {
  spend(key: string, config: RateLimitConfig): Promise<RateLimitSpend>;
  giveBack(key: string, config: RateLimitConfig, spentWindow: number): Promise<void>;
};

export type MessageSendBudgetRefusal = {
  readonly scope: MessageRateLimitScope;
  /** En MILLISECONDES — `messageRateLimitRefusal` est le seul à convertir. */
  readonly resetInMs: number;
};

export type UndoableMessageSendBudget = {
  /** `null` ⇒ l'envoi passe. Sinon, de quoi composer le refus et rien d'autre. */
  readonly refusal: MessageSendBudgetRefusal | null;
  /**
   * Rend les jetons de CE débit — à appeler quand, et seulement quand, le
   * serveur a répondu avec la ligne d'un REJEU (`isDuplicate`). Idempotent :
   * un second appel ne rendrait pas les débits d'autres envois.
   */
  rendre(): Promise<void>;
};

/** Un débit ne se rend qu'UNE fois (même garde que `communitySalonAdmissionBudget`). */
const once = (give: () => Promise<void>): (() => Promise<void>) => {
  let given: Promise<void> | null = null;
  return () => (given ??= give());
};

const NOTHING_TO_GIVE_BACK = async (): Promise<void> => undefined;

const refused = (scope: MessageRateLimitScope, resetInMs: number): UndoableMessageSendBudget => ({
  refusal: { scope, resetInMs },
  rendre: NOTHING_TO_GIVE_BACK,
});

/**
 * La clé du seau par conversation. Elle était composée en ligne dans les deux
 * transports, sous deux noms de variable (`convRateLimitKey`,
 * `convRateLimitKeyWA`) : une clé retapée à chaque site est une clé qu'un site
 * finira par composer autrement.
 */
export const messageSendConversationKey = (actorKey: string, conversationId: string): string =>
  `${actorKey}:${conversationId}`;

/**
 * Dépense les deux budgets d'envoi, dans l'ordre compte puis conversation, et
 * rend de quoi les RENDRE si le serveur répond que c'était un rejeu.
 *
 * `actorKey` est `userId || participantId` — l'identité sous laquelle le
 * limiteur compte, invité de lien compris.
 */
export async function spendMessageSendBudget(input: {
  readonly limiter: MessageSendBudgetLimiter;
  readonly actorKey: string;
  readonly conversationId: string;
}): Promise<UndoableMessageSendBudget> {
  const { limiter, actorKey, conversationId } = input;

  const account = await limiter.spend(actorKey, SOCKET_RATE_LIMITS.MESSAGE_SEND);
  if (!account.allowed) return refused('account', account.resetInMs);

  const conversationKey = messageSendConversationKey(actorKey, conversationId);
  const conversation = await limiter.spend(
    conversationKey,
    SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION
  );
  if (!conversation.allowed) return refused('conversation', conversation.resetInMs);

  return {
    refusal: null,
    rendre: once(async () => {
      const replay = await limiter.spend(actorKey, SOCKET_RATE_LIMITS.MESSAGE_SEND_REPLAY);
      if (!replay.allowed) return;

      await limiter.giveBack(actorKey, SOCKET_RATE_LIMITS.MESSAGE_SEND, account.window);
      await limiter.giveBack(
        conversationKey,
        SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION,
        conversation.window
      );
    }),
  };
}

/**
 * LE RENDU, POSÉ AU SEUL ENDROIT QUI CONNAÎT LE VERDICT (#21945).
 *
 * Le site qui SAIT qu'un envoi est un rejeu — la garde d'idempotence de
 * `MessagingService` — ne peut rien rendre à un seau situé chez son appelant :
 * il ne le connaît pas. Ce qu'il peut faire, et fait déjà, est de POSER le
 * drapeau `isDuplicate` sur la ligne relue, pour les deux chemins de dédup (le
 * précoce et le rattrapage `P2002`). C'est donc la réponse qui porte le verdict,
 * et ce helper est le seul lecteur autorisé à en déduire un rendu.
 *
 * Il vit ici, et non dans `MessageHandler`, parce que les deux transports y
 * portaient déjà la même paire de gardes COPIÉE : une règle retapée à chaque
 * transport est une règle qu'un transport finira par ne pas avoir — et c'est
 * exactement comment le rendu a manqué aux deux à la fois.
 *
 * **Un ÉCHEC ne rend rien, et c'est une décision.** Un envoi refusé plus bas
 * (permissions, mode lent, conversation close) n'écrit pas non plus, mais un
 * geste refusé coûte une unité partout ailleurs dans le dépôt (#20795) : sans
 * quoi sonder une porte fermée redeviendrait gratuit. Seul le REJEU — un
 * message que le serveur possède DÉJÀ et qu'il vient de servir avec succès —
 * est rendu.
 */
export async function giveBackMessageSendBudgetOnReplay(
  budget: UndoableMessageSendBudget,
  response: { readonly success?: boolean; readonly data?: unknown },
): Promise<void> {
  if (!response.success) return;
  if (!(response.data as { isDuplicate?: boolean } | undefined)?.isDuplicate) return;

  // UN RENDU NE REMONTE JAMAIS. Il est appelé APRÈS l'accusé, donc une levée
  // atteindrait le `catch` du transport et ferait partir un SECOND accusé —
  // « Failed to send message » — sur un message que le serveur vient de servir
  // avec succès. Un jeton non rendu est une imprécision de budget ; un envoi
  // livré annoncé comme échoué est une bulle rouge sous un message délivré.
  // Même arbitrage que `givenBackOnFailure` (#20740), qui avale pour la même
  // raison. Sans portée aujourd'hui (le magasin est une `Map`), avec portée dès
  // #21946 (Redis).
  await budget.rendre().catch(() => undefined);
}
