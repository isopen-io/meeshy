import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';

import { announcesMessageArrival } from './queuedMessageArrival.js';
import {
  broadcastReadStatus,
  type ReadStatusBroadcastDeps,
  type ReadStatusSummarySource,
} from './broadcastReadStatus.js';
import type { ParticipantRoomTarget } from './emitToConversationParticipants.js';
import { oweReceipt } from './owedReceipts.js';

import { enhancedLogger } from '../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'DrainDeliveryReceipt' });

/**
 * Ce que ce chemin ÉCRIT, à côté de ce que l'unité partagée DIFFUSE — nommé par
 * ce qu'il répond plutôt que par la classe qui le porte, comme
 * `ReadStatusSummarySource`. `MarkReceivedScope` n'est pas réimporté : ce qui
 * compte ici est que le périmètre soit NOMMÉ, et c'est la même liste qui part
 * ensuite en `messageIds` à la diffusion.
 */
export interface DrainReceiptWriter {
  markMessagesAsReceived(
    participantId: string,
    conversationId: string,
    latestMessageId?: string,
    options?: { readonly messageIds?: readonly string[] }
  ): Promise<number>;
}

/**
 * Les dépendances de la diffusion, dont le collaborateur de statut sait AUSSI
 * écrire. `MessageReadStatusService` satisfait les deux moitiés
 * structurellement ; un témoin n'a pas à instancier le service entier.
 */
export type DrainDeliveryReceiptDeps = Omit<ReadStatusBroadcastDeps, 'readStatusService'> & {
  readonly readStatusService: ReadStatusSummarySource & DrainReceiptWriter;
};

/**
 * L'accusé de REMISE du rejeu hors ligne — sorti de `MeeshySocketIOManager`
 * par #20978, qui devait y ÉCRIRE et a trouvé le fichier hors budget
 * (3 722 lignes ; « ajouter à un fichier déjà hors budget est interdit : on
 * extrait d'abord, on ajoute ensuite », directive 2026-09-02). Le manager garde
 * la méthode comme COUTURE — les témoins existants l'appellent et la doublent
 * par ce nom — et ne fait plus que déléguer.
 *
 * ## Ce que ce chemin fait, et dans quel ordre
 *
 * 1. il ne retient que les entrées qui annoncent une ARRIVÉE
 *    (`announcesMessageArrival`) : une mutation rejouée n'attendait aucune coche ;
 * 2. il GRAVE l'état par message (`markMessagesAsReceived` + le périmètre exact
 *    de ce qui est réellement parti — #18614, #20084) ;
 * 3. il DIFFUSE par l'unité partagée `broadcastReadStatus`, à qui il déclare ce
 *    périmètre (`messageIds`) et l'audience qu'il a déjà lue (`participants`).
 *
 * ## L'écart que #20978 a fermé, et pourquoi il a survécu
 *
 * L'étape 3 n'existait pas sous cette forme : ce site composait son accusé
 * lui-même — `getLatestMessageSummary`, le résumé du DERNIER message non
 * supprimé du fil — dans un événement UNIQUE. Les clients appliquent le résumé
 * PAR message (le web résout `findCachedThreadMessage(…, summary.messageId)` et
 * ne patche que cette ligne) : cinq messages remis par le drain ne faisaient
 * donc avancer la coche de l'expéditeur que sur le dernier. L'état en base était
 * juste depuis #20084 ; c'est l'accusé qui ne le disait pas.
 *
 * Il vivait ainsi sur le repli LEGACY que le doc-comment de
 * `ReadStatusBroadcastArgs.messageIds` décrit comme un choix d'appelant — non
 * par configuration, mais parce qu'il n'appelait pas `broadcastReadStatus` du
 * tout.
 *
 * **Le compte des émetteurs, mesuré plutôt qu'affirmé** — l'audit adversarial du
 * lot a réfuté le « cinquième » de ma première rédaction. Le compte n'est pas
 * écrit ici : il est tenu par un témoin
 * (`__tests__/read-status-emitter-convergence.test.ts`), parce qu'un compte
 * recopié dans un doc-comment dérive au premier émetteur ajouté — ce qui est
 * arrivé à CE paragraphe en moins d'un jour.
 *
 * **Et l'exonération qu'il portait était fausse** (#21006). Il affirmait
 * d'`autoDeliverToOnlineRecipients` que « son agrégat EST le message qui vient
 * d'arriver, donc il décrit exactement ce qu'il a figé ». Mesuré : son repli
 * agrégé (`getLatestMessageSummary`) ne reçoit PAS l'id du message livré, il lit
 * le DERNIER message non supprimé du fil — deux messages dans la même fenêtre,
 * et l'accusé du premier nommait le second. Le site CONSOMME l'unité depuis
 * #21006, en lui déclarant le message livré.
 *
 * > **Une exonération est une affirmation, et c'est celle que personne ne
 * > revérifie** — elle dispense justement de regarder. Celle-ci était
 * > vraisemblable, vraie du cas nominal (un seul message en vol), et fausse dès
 * > qu'il y en avait deux. La vérification tenait en une ouverture : le
 * > producteur du résumé ne reçoit pas l'id du message.
 *
 * > **Un repli LEGACY nommé dans un doc-comment ne dit pas QUI est encore
 * > dessus.** La question à poser à tout champ facultatif qui dégrade est :
 * > *lesquels de mes appelants sont sur le repli, et est-ce un choix ?*
 *
 * Et le témoin dédié ne pouvait pas le voir : les cinq assertions de
 * `__tests__/drain-delivery-receipt-scope.test.ts` portaient toutes sur le
 * `messageIds` remis au service, c'est-à-dire sur le périmètre de l'ÉCRITURE.
 * **Un témoin de périmètre d'écriture n'atteste rien de la DIFFUSION de ce
 * périmètre** — trois témoins de plus y lisent désormais le FIL.
 *
 * ## Ce qu'il ne réimplémente PAS, et c'est le but
 *
 * Les trois issues de la résolution par message (carte non vide ⇒ un résumé par
 * message ; carte incomplète ⇒ les rendus seulement ; carte vide ou lecture qui
 * LÈVE ⇒ repli agrégé, fail-OPEN parce qu'il s'agit d'une livraison), la lecture
 * UNIQUE de la préférence d'accusé, et la dérivation des deux identités
 * (`userId` du CONTRAT — `null` pour un lecteur sans ligne `User` — et la clé de
 * room, qui vaut `userId ?? participantId`) vivent toutes dans l'unité partagée.
 *
 * ## L'audience ne change pas, et il faut le dire
 *
 * L'issue supposait que l'adoption de l'unité « resserrerait l'audience au
 * passage, la liste du drain étant construite sans la loi ». **Mesuré faux** :
 * la lecture ci-dessous épelle `PARTICIPATION_VIVANTE`, exactement comme celle
 * de l'unité. On lui PASSE donc la liste qu'on tient, parce que ce site lit
 * l'audience de TOUTES les conversations du lot en UNE requête : la faire relire
 * par conversation échangerait 1 requête contre K sur le chemin que chaque
 * retour au premier plan emprunte.
 */
export async function emitDrainDeliveryReceipts(
  deps: DrainDeliveryReceiptDeps,
  params: {
    /**
     * La CLÉ DE FILE, pas un `User.id` : `userId` pour un inscrit,
     * `Participant.id` pour un invité de lien partagé — la convention exacte
     * qu'`enqueueForOfflineParticipants` applique en enfilant (`p.userId ?? p.id`).
     * Le paramètre porte ce nom-là parce que le supposer utilisateur est
     * PRÉCISÉMENT ce qui a fait sauter l'accusé pour la moitié anonyme.
     */
    readonly readerKey: string;
    readonly pending: QueuedMessagePayload[];
    readonly isAnonymous: boolean;
  }
): Promise<void> {
  const { readerKey, pending, isAnonymous } = params;
  // Delivery receipts only make sense for entries that announce a message
  // ARRIVING — a mutation entry (edit, delete, reaction, pin, attachment
  // enrichment, translation) replays its own event (see `drainedEventName`)
  // but was never awaiting a "delivered" checkmark in the first place.
  //
  // Le prédicat est NOMMÉ et vit avec le vocabulaire (`queuedMessageArrival`)
  // plutôt qu'écrit ici en égalité littérale : la forme `=== 'new'` disait
  // moins que le commentaire au-dessus d'elle, et `link-message` — une
  // création, rejouée sous `message:new` comme la nominale — est tombée dans
  // l'écart. Cf. la doc du module pour ce que ça coûtait à l'auteur.
  const arrivals = pending.filter((entry) => announcesMessageArrival(entry.eventType));
  if (arrivals.length === 0) return;

  // La préférence d'accusé N'EST PLUS LUE ICI (#20978). Ce chemin la lisait
  // par `getPreferencesForUsers([{ id: readerKey, isAnonymous }])` et en
  // tirait un `mayBroadcastReceipt` ; `broadcastReadStatus` interroge
  // `shouldShowReadReceipts(userId, isAnonymous)`, qui descend au MÊME
  // `getPreferences(id, isAnonymous)`, donc au même cache et aux mêmes
  // défauts pour un lecteur sans compte. Les deux verdicts COÏNCIDENT —
  // mesuré, pas supposé — et le doublon est retiré plutôt qu'empilé : un
  // second verrou sur la même valeur ne protège rien et donne deux endroits
  // où la règle peut dériver.
  //
  // La règle elle-même est inchangée, et c'est elle qui compte : la préférence
  // tait la DIFFUSION, elle n'annule jamais l'ENREGISTREMENT — même contrat
  // que les trois portes REST, et `broadcastReadStatus` en porte la doc.
  // Sortir avant l'écriture, comme ce chemin le faisait avant #18701, faisait
  // dépendre l'ÉTAT du transport : la livraison du même message laissait une
  // trace par REST et aucune par le drain de reconnexion. `showReadReceipts`
  // étant RÉVERSIBLE et le gate réel étant à la lecture
  // (`_loadReadReceiptOptOuts`), l'arriéré ressortait « jamais livré » dès la
  // réactivation, faisant régresser les coches de l'expéditeur.

  // Group by conversationId, keeping the last (newest) messageId per conv
  // so we call markMessagesAsReceived once per conversation.
  //
  // #18614 — et la LISTE de ce qui est parti, à côté du plus récent. Les deux
  // disent deux choses : le dernier id avance le CURSEUR (monotone, par
  // conversation), la liste borne le GEL par message. Ne garder que le
  // premier laissait `freezeMessageStatus` résoudre une PLAGE `createdAt`,
  // c'est-à-dire estampiller `deliveredAt` sur tout message créé depuis le
  // curseur précédent — y compris ceux que ce drain vient de REFUSER, et ceux
  // que le plafond de 500 de la file a évincés sans qu'ils soient jamais
  // drainés. L'écriture est write-once : rien ne la défait.
  //
  // `arrivals` est déjà le bon ensemble : il descend de `delivered`, qui ne
  // retient que ce qui est RÉELLEMENT parti, et il est cadré par
  // `announcesMessageArrival` — une mutation rejouée n'attendait aucune coche.
  const convLatest = new Map<string, string>();
  const convDelivered = new Map<string, Set<string>>();
  for (const entry of arrivals) {
    // `messageId` sort d'un `JSON.parse(…) as QueuedMessagePayload` NON
    // validé, sur des octets vieux de 48 h — et rien ne le garde sur ce
    // chemin, à la différence de `conversationId`
    // (`isAddressableConversationId`). Une entrée sans id ferait partir
    // `id: { in: [undefined, …] }` à Prisma, dont la levée est avalée par le
    // `catch` de `freezeMessageStatus` qui rend 0 : **plus aucun gel pour
    // tout le lot**, y compris les entrées saines.
    //
    // C'est l'isolation que `parseRawEntries` PROMET (« so one corrupt entry
    // can never poison a whole drain/peek ») reprise d'une main et rendue de
    // l'autre, une couche plus haut — le défaut que le drain documente déjà
    // sur son tri d'adressabilité. L'id non conforme ne prive que LUI-MÊME
    // de son gel.
    if (typeof entry.messageId !== 'string' || entry.messageId.length === 0) continue;
    // La garde est en TÊTE de boucle, avant `convLatest` : posée après, une
    // entrée corrompue arrivée en DERNIER devenait le « plus récent » id de
    // sa conversation, `latestMessageId` sortait `undefined`, et le `return`
    // qui suit privait d'accusé TOUTES les entrées saines du lot. L'ordre
    // n'est pas cosmétique — mesuré par le témoin de ce fichier.
    convLatest.set(entry.conversationId, entry.messageId);
    const named = convDelivered.get(entry.conversationId) ?? new Set<string>();
    // Un ENSEMBLE, pas un tableau (#20978, audit adversarial). L'invariant de la
    // file est `(dedupKey ?? messageId, eventType)` : deux eventTypes distincts
    // qui annoncent la MÊME arrivée — `new` et `link-message`, tous deux admis
    // par `announcesMessageArrival` — peuvent donc coexister. Le doublon était
    // idempotent tant que cette liste n'alimentait qu'une ÉCRITURE ; depuis
    // qu'elle part aussi en `messageIds`, il devient un accusé ÉMIS DEUX FOIS
    // pour un message, c'est-à-dire deux réveils radio par socket pour rien.
    //
    // Aucun chemin de production ne le produit aujourd'hui — les deux sites
    // d'enfilage sont disjoints par transport : c'est l'invariant de la FILE qui
    // n'est pas celui dont le FIL a besoin (« un événement par messageId »), et
    // c'est ici qu'il se dit.
    named.add(entry.messageId);
    convDelivered.set(entry.conversationId, named);
  }

  // Batch-resolve ALL active participants for the affected conversations in a
  // single query. We need two things from it: (a) the reconnecting reader's own
  // participant row per conversation (to mark received), and (b) every
  // participant's userId, so the receipt fans out to each sender's user room —
  // a sender who left the conversation view (socket dropped `conversation:<id>`
  // but stays in `user:<id>`) must still see their checkmark advance.
  const participantRows = await deps.prisma.participant.findMany({
    where: { conversationId: { in: [...convLatest.keys()] }, ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true, conversationId: true },
  });

  // conversationId → the reconnecting reader's OWN row (drives markReceived
  // and the actor identity of the payload).
  //
  // La colonne interrogée suit la nature du lecteur, et le branchement reste
  // STRICT dans les deux sens : un `row.id === readerKey || row.userId ===
  // readerKey` adopterait, pour un inscrit, la ligne d'un participant SANS
  // COMPTE dont l'id coïncide — accusant réception au nom d'un tiers.
  const ownParticipant = new Map<string, ParticipantRoomTarget>();
  // conversationId → every participant, room-addressable (drives the fanout).
  // Accountless rows are KEPT: `emitToConversationParticipants` names their
  // room after `Participant.id`. Filtering on `userId` here left an anonymous
  // sender stuck on a single "sent" tick forever, since the receipt for the
  // message they sent never reached the only room they are in.
  const convParticipants = new Map<string, ParticipantRoomTarget[]>();
  for (const row of participantRows) {
    const isOwnRow = isAnonymous ? row.id === readerKey : row.userId === readerKey;
    if (isOwnRow) ownParticipant.set(row.conversationId, { id: row.id, userId: row.userId });
    const list = convParticipants.get(row.conversationId) ?? [];
    list.push({ id: row.id, userId: row.userId });
    convParticipants.set(row.conversationId, list);
  }

  // #21008 — l'ATTÉNUATION de #20978 est RETIRÉE, parce que ce qu'elle
  // compensait est corrigé à la source.
  //
  // Ce site lisait la préférence UNE fois avant l'éventail et JETAIT son
  // résultat : pas un second verdict, un ORDRE. `loadPrivacyPreferencesCached`
  // n'avait aucune déduplication en vol, donc les K diffusions parallèles
  // payaient K allers-retours en base pour la même ligne, et cette lecture-ci
  // les sérialisait derrière une seule. La carte de promesses EN VOL du cache
  // partagé les joint désormais, et elle le fait pour TOUS ses appelants —
  // `grep -rn 'loadPrivacyPreferencesCached(' src | grep -v __tests__` les
  // relève — et non pour ce seul chemin : **une défense posée chez un appelant
  // ne protège que cet appelant-là.** (Le compte n'est pas écrit ici : ce lot
  // l'a d'abord estimé à sept et mesuré vingt-et-un, et un compte recopié
  // dérive au premier appelant ajouté.)
  //
  // Mesuré dans les deux sens (`drain-delivery-receipt-scope.test.ts` § « le
  // drain ne paie qu'UNE lecture de préférence pour K conversations ») : la
  // prémisse de l'atténuation était juste (sans déduplication et sans elle, 3
  // conversations ⇒ 3 lectures), et elle est désormais sans objet (avec la
  // déduplication et sans elle, 3 conversations ⇒ 1 lecture).

  await Promise.allSettled(
    [...ownParticipant].map(async ([conversationId, own]) => {
      const latestMessageId = convLatest.get(conversationId);
      if (!latestMessageId) return;

      const frozen = [...(convDelivered.get(conversationId) ?? [])];
      const since = new Date();
      await deps.readStatusService.markMessagesAsReceived(own.id, conversationId, latestMessageId, {
        messageIds: frozen,
      }).catch((error: unknown) => {
        oweReceipt({ conversationId, participantId: own.id }, 'failed', since);
        throw error;
      });

      // #20978 — la DIFFUSION passe par l'unité partagée, et elle lui déclare
      // le lot EXACT que l'écriture ci-dessus vient de graver.
      //
      // Ce site composait son accusé lui-même : `getLatestMessageSummary`,
      // c'est-à-dire le résumé du DERNIER message non supprimé du fil, dans un
      // événement unique. Les clients appliquent le résumé PAR message (le web
      // résout `findCachedThreadMessage(…, summary.messageId)` et ne patche que
      // cette ligne) : cinq messages remis par le drain faisaient donc avancer
      // la coche de l'expéditeur sur UN seul. L'écriture était exacte depuis
      // #18614 / #20084 ; c'est l'accusé qui ne le disait pas.
      //
      // Il restait ainsi le CINQUIÈME émetteur de `read-status:updated` à ne
      // pas consommer l'unité partagée — non par configuration, mais parce
      // qu'il n'appelait pas `broadcastReadStatus` du tout, donc il vivait sur
      // le repli LEGACY que le doc-comment de `messageIds` décrit comme un
      // choix d'appelant. **Un repli nommé dans un doc-comment ne dit pas QUI
      // est encore dessus** : la question à poser à tout champ facultatif qui
      // dégrade est *lesquels de mes appelants sont sur le repli, et est-ce un
      // choix ?*
      //
      // Ce qu'il GAGNE en passant par l'unité, et qu'il ne réimplémente donc
      // pas : les trois issues de la résolution par message (carte non vide ⇒
      // un résumé par message ; carte incomplète ⇒ les rendus seulement ;
      // carte vide ou lecture qui LÈVE ⇒ repli agrégé, fail-OPEN parce qu'il
      // s'agit d'une livraison), la lecture UNIQUE de la préférence, et la
      // dérivation des deux identités (`userId` du CONTRAT — `null` pour un
      // lecteur sans ligne `User` — et `personalRoomKey`, la clé de room, qui
      // vaut `userId ?? participantId`).
      //
      // L'audience, elle, ne change PAS, et il faut le dire parce que l'issue
      // supposait l'inverse : la lecture de `participantRows` ci-dessus épelle
      // DÉJÀ `PARTICIPATION_VIVANTE`, exactement comme celle de l'unité.
      // Adopter l'unité ne resserre donc rien — et on lui PASSE la liste
      // qu'on tient plutôt que de la lui faire relire, parce que ce site lit
      // l'audience de TOUTES les conversations du lot en UNE requête : la
      // faire relire par conversation échangerait 1 requête contre K sur le
      // chemin que chaque retour au premier plan emprunte.
      await broadcastReadStatus(
        {
          io: deps.io,
          prisma: deps.prisma,
          readStatusService: deps.readStatusService,
          privacyPreferencesService: deps.privacyPreferencesService,
          bridgeService: deps.bridgeService,
        },
        {
          conversationId,
          participantId: own.id,
          userId: readerKey,
          isAnonymous,
          type: 'received',
          messageIds: frozen,
          participants: convParticipants.get(conversationId) ?? [],
          written: { since },
        }
      );
      logger.debug('drain delivery receipt emitted', {
        readerKey,
        isAnonymous,
        conversationId,
        latestMessageId,
        frozen: frozen.length,
      });
    })
  );
}
