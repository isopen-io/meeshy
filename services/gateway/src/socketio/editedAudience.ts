import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

import { enhancedLogger } from '../utils/logger-enhanced.js';
import { translationReaders, type TranslationReaders } from './translationReaders';
import { safeBroadcast } from './serverEmit';
import { PLAN_UNAVAILABLE, type PlanOutcome } from './planOutcome';
import { conversationAudienceRooms, loadLiveAudience } from './conversationAudienceRooms';
import type { ServerEmitIO, ServerEmitTarget } from './serverEmit';
import type { ServerEventPayload } from './serverEmit';

const logger = enhancedLogger.child({ module: 'EditedAudience' });

const EMPTY_KEYS: ReadonlySet<string> = new Set();

export type EditAudiencePrisma = Pick<PrismaClient, 'participant' | 'conversationShareLink' | 'message'>;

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
 * ─── DEUX lectures, et une seule a une valeur de repli ───────────────────────
 *
 * Même discipline qu'en #16965, et pour la même raison : les enfermer dans un
 * seul `try` ferait perdre toute la remise sur la panne de l'une.
 *
 * - **la DATE du message** est récupérable : `null` est une valeur que la loi
 *   traite, et bien — « une date de message inconnue fait lire le plancher de
 *   tous, et exclut quiconque en a un ». Une lecture tombée vaut donc `null`,
 *   et l'audience reste juste, seulement plus étroite ;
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
/**
 * #20824 — ce dépouillement ne garde que `excludedQueueKeys`, et c'est
 * DÉLIBÉRÉ : il répond à « qui ne doit rien recevoir ? ». L'autre moitié de la
 * réponse de la loi — `rooms`, les rooms personnelles des lecteurs ADMIS — a
 * son propre lecteur, `editedAudienceRooms`, qui répond à « où ça part ? ».
 *
 * Les deux questions ont vécu confondues, et c'est le défaut que ce lot ferme :
 * tant que seul ce dépouillement existait, `message:edited` jetait la moitié de
 * ce que la loi lui rendait — pendant que `message:translation`, même loi et
 * même famille de contenu, consommait `rooms` depuis toujours.
 */
export const blockedReaderKeys = (readership: MessageReadership): ReadonlySet<string> =>
  readership.kind === 'readers' ? readership.excludedQueueKeys : EMPTY_KEYS;

export async function messageReadership(
  prisma: EditAudiencePrisma,
  conversationId: string,
  messageId: string,
  onError?: (error: unknown) => void,
): Promise<MessageReadership> {
  // DEUX gardes par lecture, et aucune ne subsume l'autre (§ Critical Gotchas) :
  // le `try/catch` garde l'APPEL — un double de prisma sans la méthode, un
  // `throw` synchrone — et c'est le cas qui est tombé pendant le lot ; `await`
  // dans le même bloc garde la PROMESSE. Un `.then().catch()` ne voyait que la
  // seconde.
  let createdAt: Date | null = null;
  try {
    const row = await prisma.message.findUnique({ where: { id: messageId }, select: { createdAt: true } });
    createdAt = row?.createdAt ?? null;
  } catch (error) {
    logger.warn('edit readership: message date unreadable — every floored reader excluded', { conversationId, messageId, error });
  }
  try {
    return await translationReaders(prisma, conversationId, createdAt);
  } catch (error) {
    logger.warn('edit readership unresolvable — no live emission, no queue entry', { conversationId, messageId, error });
    // L'appelant NOMME la panne chez lui : sans cela, une édition
    // définitivement perdue pour les absents ne laissait qu'un `warn` d'un
    // module que la route ne regarde pas.
    onError?.(error);
    return { kind: 'unknown' };
  }
}

/**
 * La loi `translationReaders`, moins l'ignorance : les deux formes dont une
 * AUDIENCE se dérive. `'unknown'` n'en est pas une — ses appelants se taisent
 * sur les deux canaux avant d'arriver ici, et l'exclure du type rend l'oubli
 * non représentable plutôt que défendu par une convention.
 */
export type KnownMessageReadership = Exclude<MessageReadership, { readonly kind: 'unknown' }>;

/**
 * **OÙ part `message:edited`** — la room du fil ET les rooms personnelles de
 * ceux qui peuvent lire (#20824).
 *
 * ─── Pourquoi cette question est SÉPARÉE de celle du plan signé ─────────────
 *
 * Elle ne l'était pas, et c'est le défaut. `emitEditedToReaders` adressait
 * `ROOMS.conversation(id)` seule sur ses trois branches de room, si bien que le
 * plan signé décidait DEUX choses : la signature des URL *et* les rooms de
 * destination. Le plan sortant `null` dès qu'une charge ne porte aucune pièce,
 * et les trois routes REST d'édition ne chargeant pas `attachments` quand le
 * transport socket les charge, **l'audience d'une édition dépendait du
 * TRANSPORT qui la portait** — un lecteur revenu sur la liste, donc sorti de
 * `conversation:<id>` et resté dans `user:<id>`, recevait l'édition faite au
 * socket et jamais celle faite en REST.
 *
 * C'est le défaut que les QUATRE familles d'ids ont fait réparer avant elle
 * (#18556, #19943, #20007). `edited` en est restée dehors sur une phrase vraie
 * et hors sujet — « gardée par `readership` » : `readership` garde QUI A LE
 * DROIT de lire, jamais QUELLES ROOMS sont adressées.
 *
 * ─── Les deux branches ne coûtent pas la même chose, et c'est la loi qui décide
 *
 * | la loi rend | l'audience | lectures |
 * |---|---|---|
 * | `{kind:'readers'}` | `rooms`, que la loi a DÉJÀ nommées | **aucune** |
 * | `{kind:'room'}` | les participants VIVANTS (`loadLiveAudience`) | un balayage borné |
 *
 * La première branche ne relit rien parce qu'il n'y a rien à relire :
 * `translationReaders` compose `rooms` comme « admis moins sous-plancher », et
 * `message:translation` — même loi, même famille de contenu — les consomme
 * depuis toujours (`deliverTextTranslation.ts`). `message:edited` était le seul
 * consommateur de cette loi à jeter la moitié de sa réponse. Les redemander à
 * `loadLiveAudience` serait un balayage de plus par édition, pour un ensemble
 * PLUS LARGE que celui que la loi vient d'autoriser.
 *
 * La seconde n'a pas ce luxe : `{kind:'room'}` est un COURT-CIRCUIT — la loi
 * rend ce verdict avant de nommer personne, précisément parce que personne
 * n'est sous plancher. Il n'y a donc aucune liste à hériter, et l'audience se
 * lit comme celle des quatre familles voisines.
 *
 * ─── Ce qui rend l'élargissement sûr, et il se MESURE ────────────────────────
 *
 * `except()` soustrait par **id de socket** sur l'union des rooms de `to()`
 * (`computeExceptSids` puis `if (ids.has(id) || except.has(id)) continue`,
 * `socket.io-adapter`) : nommer la room personnelle d'un lecteur n'annule pas
 * son exclusion, et le `ids.add(id)` du même parcours garantit UNE remise par
 * socket même quand deux rooms de l'émission le contiennent. Ajouter des rooms
 * ne peut donc ni servir un lecteur que `sealed`/`blocked` retire, ni livrer
 * deux fois. Cette propriété n'est vraie que **par ÉMISSION** — d'où une seule,
 * avec le tableau entier.
 *
 * Une lecture tombée rend `{ targets: [] }`, donc la room de conversation
 * SEULE : le comportement d'avant ce lot, jamais rien.
 *
 * ─── Le seul ÉLARGISSEMENT net, mesuré et borné ──────────────────────────────
 *
 * Sur `{kind:'room'}`, `loadLiveAudience` lit `PARTICIPATION_VIVANTE` — la loi
 * d'audience du dépôt, celle des quatre familles d'ids — qui **ne filtre pas
 * l'échéance d'un lien de partage** (`withoutExpiredShareLinks` ne vit que sur
 * le chemin `readers` de la loi, qui compose `admitted`). Un invité dont le
 * lien vient d'expirer peut donc être NOMMÉ ici.
 *
 * Ce n'est pas une classe que ce lot ouvre : le court-circuit `{kind:'room'}`
 * servait déjà la room ENTIÈRE, invité à lien échu compris, et son socket y est.
 * Le delta exact est **une socket du même invité qui a quitté la room pour la
 * liste**, et seulement pendant la fenêtre de révocation — bornée à
 * `GUEST_LINK_RECHECK_MS` (5 min, gigue ±20 %, `handlers/guestLinkWatch.ts`),
 * le REST relisant le lien à CHAQUE requête et révoquant sur-le-champ.
 *
 * Resserrer ce site seul coûterait la lecture de liens que le court-circuit
 * existe pour éviter, et le ferait DIVERGER des quatre familles voisines sur la
 * même conversation. C'est écrit ici pour que ce soit une décision relisable, et
 * non une autorisation héritée d'un silence.
 */
export async function editedAudienceRooms(
  prisma: Pick<PrismaClient, 'participant'>,
  conversationId: string,
  readership: KnownMessageReadership,
  onError?: (error: unknown) => void,
): Promise<string | string[]> {
  const room = ROOMS.conversation(conversationId);
  if (readership.kind === 'readers') {
    return [...new Set([room, ...readership.rooms])];
  }
  return conversationAudienceRooms(conversationId, await loadLiveAudience(prisma, conversationId, { onError }));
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
  /**
   * OÙ la charge COMMUNE part — `editedAudienceRooms`, jamais la room du fil
   * toute seule (#20824).
   *
   * **Requis, et non pas « optionnel, par défaut la room du fil »** : un défaut
   * aurait rendu l'oubli silencieux, et c'est exactement l'oubli que ce lot
   * répare. Ici c'est `tsc` qui oblige chaque transport à répondre.
   */
  readonly rooms: string | string[];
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
  readonly sealed: ReadonlyMap<string, Date>;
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
  const { io, conversationId, rooms, payload, plan, sealed, blocked } = params;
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
      `message:edited (audience ${conversationId})`,
      () => io.to(rooms).emit(SERVER_EVENTS.MESSAGE_EDITED, payload),
      report,
    );
    return;
  }

  const room = io.to(rooms);
  if (!canExcept(room)) {
    if (blocked.size > 0) return;
    safeBroadcast(
      `message:edited (audience ${conversationId}, sealed for all)`,
      () => room.emit(SERVER_EVENTS.MESSAGE_EDITED, params.sealedForAll(payload)),
      report,
    );
    return;
  }
  safeBroadcast(
    `message:edited (audience ${conversationId}, except ${sealed.size + blocked.size})`,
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
