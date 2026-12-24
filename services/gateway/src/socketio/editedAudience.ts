import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { QuoteCascadePrisma } from '../services/messaging/quoteCascade';
import { loadMaskedReaders } from './maskedReaders';
import { withDeadReplyReaders } from './quotedEphemeralAudience';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';

import { enhancedLogger } from '../utils/logger-enhanced.js';
import { translationReaders, type TranslationReaders } from './translationReaders';
import { safeBroadcast } from './serverEmit';
import { PLAN_UNAVAILABLE, type PlanOutcome } from './planOutcome';
import type { ServerEmitIO, ServerEmitTarget } from './serverEmit';
import type { ServerEventPayload } from './serverEmit';

const logger = enhancedLogger.child({ module: 'EditedAudience' });

const EMPTY_KEYS: ReadonlySet<string> = new Set();

export type EditAudiencePrisma = Pick<PrismaClient, 'participant' | 'conversationShareLink' | 'message' | 'userMessageDeletion'>;

/**
 * **QUI a le droit de LIRE ce message** — la loi `translationReaders` (#9709),
 * et le SITE UNIQUE qui la porte.
 *
 * **Elle ne s'appelle plus `editReadership`, et le nom était faux avant de
 * l'être (#18613).** Elle servait DÉJÀ deux familles quand elle portait ce
 * nom — l'édition et la MENTION (`services/messaging/messageMentions.ts`) — et
 * l'enrichissement d'une pièce jointe est la troisième. Un nom qui désigne un
 * seul de ses appelants rend la loi invisible depuis les autres : le quatrième
 * site qui aura besoin d'elle ne la cherchera pas sous « edit ».
 *
 * Elle existait déjà et gouvernait trois autres sorties : `message:translation`
 * (« un invité entré par un lien sans historique recevait donc le TEXTE traduit
 * des messages écrits avant lui »), l'APERÇU de la ligne de liste
 * (`emitConversationPreviewUpdate`, `latestBelowFloor`) et l'extrait de
 * réaction. Elle ne gouvernait pas `message:edited`, dont la charge porte
 * pourtant « le texte APRÈS édition » pour un message que `GET …/messages`,
 * `/sync` et `conversation:updated` refusent tous à ce lecteur.
 *
 * ─── Pourquoi un module, et pas une fonction locale ──────────────────────────
 *
 * Parce que l'édition a DEUX transports, et qu'un audit adversarial a mesuré
 * que la première version de cette garde n'en couvrait qu'un. `message:edited`
 * part aussi de `MessageHandler.handleMessageEdit` (le transport socket, que
 * deux doc-comments du dépôt nomment « primaire »), qui n'appelle pas
 * `broadcastMessageMutation` — la garde y était donc contournable par toute
 * socket authentifiée, l'événement client étant enregistré, validé et
 * rate-limité.
 *
 * **Une règle qui doit être retapée à chaque site est une règle qu'un site
 * finira par ne pas avoir** : ce module est l'endroit où elle n'est écrite
 * qu'une fois.
 *
 * ─── Ce que le transport SOCKET apprend d'ici, et n'a plus à redire ──────────
 *
 * Son site d'appel portait ces trois raisons en commentaire ; elles valent de
 * TOUS ses appelants, donc elles vivent ici (rapatriées le 2026-11-20, quand le
 * merge de `dev` a poussé `MessageHandler.ts` hors de son budget de taille —
 * deux branches chacune SOUS le plafond, et leur somme au-dessus) :
 *
 * - **#9646** — un message protégé se sert par destinataire, adresses signées ;
 * - **cycle 147** — et sous le PLANCHER D'HISTORIQUE. Le transport socket est le
 *   SECOND de l'édition, et la garde posée sur `broadcastMessageMutation` ne le
 *   couvrait pas : toute socket authentifiée pouvait servir le texte édité d'un
 *   message écrit avant l'arrivée d'un invité sans historique ;
 * - **#17026, 5e site** — l'édition est déjà PERSISTÉE quand on émet, et le
 *   `catch` de fin de méthode du handler rend en plus « échec » au client :
 *   l'émission s'enrobe donc (`safeBroadcast`), faute de quoi une panne
 *   d'adaptateur ferait échouer une édition qui a eu lieu.
 *
 * ─── TROIS lectures, et une seule a une valeur de repli ──────────────────────
 *
 * Même discipline qu'en #16965, et pour la même raison : les enfermer dans un
 * seul `try` ferait perdre toute la remise sur la panne de l'une.
 *
 * - **la DATE du message** est récupérable : `null` est une valeur que la loi
 *   traite, et bien — « une date de message inconnue fait lire le plancher de
 *   tous, et exclut quiconque en a un ». Une lecture tombée vaut donc `null`,
 *   et l'audience reste juste, seulement plus étroite ;
 * - **le MASQUE** (#26042) n'en a aucune : un masque inconnu servirait un texte
 *   libre à la personne qui a bloqué son auteur (`maskedReaders.ts`) ;
 * - **la LOI elle-même** n'en a aucune : si ses lectures de participants
 *   tombent, on ne sait NI qui est bloqué, NI qui est autorisé. Diffuser à la
 *   room servirait le texte à un lecteur peut-être sans droit ; exclure « tout
 *   le monde » n'est pas exprimable par un ensemble de clés. D'où le troisième
 *   état `'unknown'`, où l'appelant se tait sur les DEUX canaux — direct et
 *   file.
 *
 * **Ce que `'unknown'` rend perdable, et c'est écrit parce que ça se décide** :
 * une édition, pour tout lecteur HORS LIGNE, jusqu'à un rechargement complet
 * (le fil web tourne sous `staleTime: Infinity`). Avant cette garde, l'enfilage
 * survivait à une panne de lecture de participants. L'arbitrage est qu'un
 * contenu persisté 48 h chez qui n'y a pas droit coûte plus qu'une remise
 * perdue dont la base garde la vérité — mais le coût est réel, et l'appelant
 * reçoit l'erreur (`onError`) pour que la panne soit NOMMÉE là où il journalise.
 */
export type MessageReadership = TranslationReaders | { readonly kind: 'unknown' };

/**
 * Les clés de file que le plancher écarte — vide dès que la room entière peut
 * lire.
 *
 * **L'ensemble est plus LARGE que le plancher, et par héritage de la loi, pas
 * par choix de ce site.** `translationReaders` le compose comme « actifs moins
 * admis » : un participant actif mais BANNI, ou un invité dont le lien a
 * expiré, en fait donc partie — ce qui est plus strict, jamais plus permissif.
 * Mais il ne le fait QUE lorsqu'un TIERS se trouve sous plancher, puisque sinon
 * la loi rend `{ kind: 'room' }` et toute la room est servie : l'audience d'une
 * édition dépend alors du `joinedAt` de quelqu'un d'autre. Ce n'est pas une
 * fuite ; c'est un couplage qui rendrait la prochaine régression illisible, et
 * il est écrit ici pour qu'on ne le redécouvre pas comme un défaut.
 */
export const blockedReaderKeys = (readership: MessageReadership): ReadonlySet<string> =>
  readership.kind === 'readers' ? readership.excludedQueueKeys : EMPTY_KEYS;

export async function messageReadership(
  prisma: EditAudiencePrisma,
  conversationId: string,
  messageId: string,
  onError?: (error: unknown) => void,
  now: Date = new Date(),
): Promise<MessageReadership> {
  return resolveReadership(prisma, conversationId, messageId, onError, now, (excluded) => Promise.resolve(excluded));
}

/**
 * #26183 — le lectorat d'une sortie qui porte le TEXTE d'une réponse sans savoir
 * la sceller : transcription, traduction audio, pièce enrichie. Ceux pour qui le
 * message cité est échu en sont retirés ; citation illisible ⇒ `unknown`.
 * `message:edited` garde {@link messageReadership} : il leur sert la réponse vide.
 */
export async function messageTextReadership(
  prisma: EditAudiencePrisma & QuoteCascadePrisma,
  conversationId: string,
  messageId: string,
  onError?: (error: unknown) => void,
  now: Date = new Date(),
): Promise<MessageReadership> {
  return resolveReadership(prisma, conversationId, messageId, onError, now, async (excluded, replyToId) => {
    if (replyToId === undefined) throw new Error('quoted message unreadable');
    return withDeadReplyReaders(prisma, replyToId, excluded, now);
  });
}

async function resolveReadership(
  prisma: EditAudiencePrisma,
  conversationId: string,
  messageId: string,
  onError: ((error: unknown) => void) | undefined,
  now: Date,
  excluding: (masked: ReadonlySet<string>, replyToId: string | null | undefined) => Promise<ReadonlySet<string>>,
): Promise<MessageReadership> {
  // DEUX gardes par lecture, et aucune ne subsume l'autre (§ Critical Gotchas) :
  // le `try/catch` garde l'APPEL — un double de prisma sans la méthode, un
  // `throw` synchrone — et c'est le cas qui est tombé pendant le lot ; `await`
  // dans le même bloc garde la PROMESSE. Un `.then().catch()` ne voyait que la
  // seconde.
  let createdAt: Date | null = null;
  // `undefined` : la ligne n'a pas pu se lire, on ne sait pas ce qu'elle cite.
  let replyToId: string | null | undefined;
  try {
    const row = await prisma.message.findUnique({ where: { id: messageId }, select: { createdAt: true, replyToId: true, lifetimeEndsAt: true } });
    // #26334 — échu, il n'a plus aucun lecteur : ni en direct, ni en file. Une
    // lecture ratée ne prouve pas une échéance, et suit la loi ci-dessous.
    if (row && !isWithinMessageLifetime(row, now)) return { kind: 'unknown' };
    createdAt = row?.createdAt ?? null;
    replyToId = row?.replyToId ?? null;
  } catch (error) {
    logger.warn('edit readership: message date unreadable — every floored reader excluded', { conversationId, messageId, error });
  }
  try {
    return await translationReaders(prisma, conversationId, createdAt, now, { maskedReaders: await excluding(await loadMaskedReaders(prisma, messageId), replyToId) });
  } catch (error) {
    logger.warn('edit readership unresolvable — no live emission, no queue entry', { conversationId, messageId, error });
    // L'appelant NOMME la panne chez lui : sans cela, une édition
    // définitivement perdue pour les absents ne laissait qu'un `warn` d'un
    // module que la route ne regarde pas.
    onError?.(error);
    return { kind: 'unknown' };
  }
}

type ExceptingTarget = ServerEmitTarget & { except(rooms: string[]): ServerEmitTarget };

const canExcept = (target: ServerEmitTarget): target is ExceptingTarget =>
  typeof (target as { except?: unknown }).except === 'function';

/** Le plan de remise par lecteur, réduit à ce que cette unité en consomme. */
export type EditedReaderPlan = {
  readonly targets: ReadonlyArray<{ readonly room: string; readonly key: string; readonly participantId: string }>;
  readonly signFor: <P extends object>(payload: P, participantId: string) => P;
};

/**
 * Les TROIS sorties de `message:edited`, gardées ENSEMBLE — et c'est le point :
 * une garde posée sur le chemin le plus fréquenté se lit comme posée sur le
 * SUJET, et ne l'est que sur son CHEMIN (cycle 127).
 *
 * 1. **le plan signé par lecteur** saute les lecteurs bloqués. Il s'autorise sur
 *    l'admission de lecture de FICHIER (actif, non banni, lien non échu), qui ne
 *    regarde NI `joinedAt` NI `historyVisibleFrom` : elle ne dispense pas du
 *    plancher ;
 * 2. **la citation scellée** exclut leurs rooms de la diffusion et ne leur sert
 *    AUCUNE variante — sceller une citation n'autorise pas à lire le message
 *    porteur ;
 * 3. **la diffusion de room** passe par la même exclusion, et quand la cible ne
 *    sait pas exclure, rien ne part : la porte échoue en montrant moins.
 */
/**
 * La charge est bornée par ce que le CONTRAT déclare pour cet événement, et non
 * par `object` : un générique libre forçait un `as never` à chaque émission, ce
 * qui aurait rouvert la porte de typage que le dépôt a fermée (l'effacement vit
 * dans `emitServerEvent`, une fois, et nulle part ailleurs).
 */
export function emitEditedToReaders<P extends ServerEventPayload<typeof SERVER_EVENTS.MESSAGE_EDITED>>(params: {
  readonly io: ServerEmitIO | null | undefined;
  readonly conversationId: string;
  readonly payload: P;
  /**
   * Un plan ⇒ remise par lecteur ; `null` ⇒ les trois sorties ordinaires ;
   * `'unavailable'` ⇒ la lecture du plan est tombée, donc RIEN en direct
   * (#17026). La troisième valeur ne se confond pas avec `null` : retomber sur
   * la room servirait l'adresse nue d'une pièce peut-être protégée. Et elle ne
   * se confond pas non plus avec un `throw` chez l'appelant, dont le `catch` de
   * fin de méthode emporterait l'enfilage durable qui SUIT cette émission.
   */
  readonly plan: PlanOutcome<EditedReaderPlan>;
  /**
   * **LES ADRESSES DE LA BRANCHE DE ROOM** — la room de conversation ET les
   * rooms personnelles des lecteurs vivants (#20824).
   *
   * Composées par l'appelant (`conversationAudienceRooms`), parce que c'est lui
   * qui tient le `prisma` qui les lit. La branche de room adressait
   * `ROOMS.conversation(conversationId)` SEULE, et c'est ce qui perdait le
   * lecteur revenu sur la LISTE : `message:new` part en régime par lecteur dès
   * qu'une pièce est protégée, donc vers des rooms PERSONNELLES que leur
   * titulaire GARDE en quittant le fil (`handleConversationLeave` fait
   * `socket.leave`). Les quatre familles d'ids avaient reçu ce correctif
   * (#18556, #19943, #20007) ; l'édition — celle qui porte le TEXTE — était
   * restée dehors.
   *
   * **Élargir ne fuit pas, et ce n'est pas un pari** : les lecteurs bloqués et
   * ceux que le plancher d'historique exclut sortent par `except(ROOMS.user(…))`
   * ci-dessous, donc par NOM DE ROOM — leur room personnelle est retirée de la
   * même diffusion. Et une lecture de `readership` qui ne conclut pas n'arrive
   * jamais ici : l'appelant se tait avant.
   *
   * Une seule adresse ⇒ une chaîne ; plusieurs ⇒ le tableau ENTIER en UN
   * `to()`, parce que Socket.IO ne dédoublonne que par émission.
   */
  readonly audienceRooms: string | readonly string[];
  /** Les clés que la room ne sert pas ; `payload` est ce qu'elle sert aux autres. */
  readonly sealed: Pick<ReadonlySet<string>, 'size' | 'keys'>;
  readonly blocked: ReadonlySet<string>;
  /** La variante d'un lecteur dont la citation est échue (#8562). */
  readonly sealedVariant: (payload: P, key: string) => P;
  /** La variante servie quand la cible ne sait pas exclure : scellée pour TOUS. */
  readonly sealedForAll: (payload: P) => P;
  /**
   * La panne NOMMÉE chez l'appelant (#19977).
   *
   * Les sorties de cette unité sont enrobées ici, et c'est ce qui empêche une
   * émission qui lève d'emporter l'enfilage durable de l'appelant. Mais
   * enrober sans relayer **SUPPRIME un signal** : `broadcastMessageMutation`
   * passe un `onError` que son propre `try` alimentait, et un témoin exigeait
   * déjà qu'il soit appelé quand la room lève. Le relais n'est donc pas une
   * commodité — c'est la moitié de la garde qui reste chez celui qui a le
   * contexte, comme `serverEmit.ts` le prescrit (« un appelant qui a un
   * contexte le passe »).
   */
  readonly onError?: (error: unknown, label: string) => void;
}): void {
  const { io, conversationId, payload, plan, sealed, blocked } = params;
  const audienceRooms = params.audienceRooms as string | string[];
  const report = (error: unknown, label: string): void =>
    params.onError
      ? params.onError(error, label)
      : logger.error('message:edited live emission failed — durable paths unaffected', { conversationId, label, error });
  if (!io) return;
  if (plan === PLAN_UNAVAILABLE) return;

  if (plan) {
    for (const target of plan.targets) {
      if (blocked.has(target.key)) continue;
      // Par CIBLE, jamais autour de la boucle : une cible qui lève priverait
      // toutes les suivantes, que la file hors ligne ne compense pas (elle
      // saute les connectés) — audit adversarial de #17026.
      safeBroadcast(
        `message:edited (per reader ${target.room})`,
        () => io.to(target.room).emit(SERVER_EVENTS.MESSAGE_EDITED, plan.signFor(params.sealedVariant(payload, target.key), target.participantId)),
        report,
      );
    }
    return;
  }

  // Les branches de ROOM sont enrobées comme la boucle par lecteur l'est
  // depuis #17026, et pour la MÊME raison portée un cran plus loin : une
  // émission qui lève — ce que fait `io.to(…).emit` quand l'adaptateur ou
  // l'encodeur est en défaut, le dépôt l'affirme dans `emitWithSeq` —
  // remonterait chez l'appelant AU-DESSUS de son enfilage DURABLE, et la
  // remise hors ligne est la seule voie par laquelle un absent apprend jamais
  // l'édition (#19977).
  //
  // La garde vivait chez DEUX des trois appelants, en enrobage externe
  // (`MessageHandler.ts`), donc pas chez le troisième — « une règle qui doit
  // être retapée à chaque site est une règle qu'un site finira par ne pas
  // avoir », ce que le doc-comment de ce module dit déjà de la LOI qu'il
  // porte. Elle vit ici désormais, une fois, pour les trois.
  if (sealed.size === 0 && blocked.size === 0) {
    safeBroadcast(
      `message:edited (room ${conversationId})`,
      () => io.to(audienceRooms).emit(SERVER_EVENTS.MESSAGE_EDITED, payload),
      report,
    );
    return;
  }

  const room = io.to(audienceRooms);
  if (!canExcept(room)) {
    if (blocked.size > 0) return;
    safeBroadcast(
      `message:edited (room ${conversationId}, sealed for all)`,
      () => room.emit(SERVER_EVENTS.MESSAGE_EDITED, params.sealedForAll(payload)),
      report,
    );
    return;
  }
  safeBroadcast(
    `message:edited (room ${conversationId}, except ${sealed.size + blocked.size})`,
    () => room
      .except([...sealed.keys(), ...blocked].map((key) => ROOMS.user(key)))
      .emit(SERVER_EVENTS.MESSAGE_EDITED, payload),
    report,
  );
  for (const key of sealed.keys()) {
    if (blocked.has(key)) continue;
    // Par CIBLE, même raison que la boucle du plan : une cible qui lève
    // priverait toutes les suivantes de leur variante scellée.
    safeBroadcast(
      `message:edited (sealed quote ${key})`,
      () => io.to(ROOMS.user(key)).emit(SERVER_EVENTS.MESSAGE_EDITED, params.sealedVariant(payload, key)),
      report,
    );
  }
}
