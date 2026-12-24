import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS, type TranslationEvent } from '@meeshy/shared/types/socketio-events';
import { isServerAtRestMode } from '../services/messaging/serverAtRest';
import { isMessageTranslationTarget } from '../services/zmq-translation/utils/zmq-helpers';
import { enhancedLogger } from '../utils/logger-enhanced';
import { buildTranslationEvent } from './buildTranslationEvent';
import { emitConversationPreviewUpdate } from './emitConversationPreviewUpdate';
import { blockedReaderKeys } from './editedAudience';
import { readershipAudienceRooms } from './readershipAudienceRooms';
import type { OfflineParticipantQueueParams } from './offlineParticipantQueue';
import { safeBroadcast, type ServerEmitTarget } from './serverEmit';
import { MASKED_READERS_SELECT, maskedReadersOf } from './maskedReaders';
import { translationReaders, type TranslationReaders } from './translationReaders';
import { withDeadReplyReaders } from './quotedEphemeralAudience';
import type { MeeshyIOServer } from './typed-socket';

const logger = enhancedLogger.child({ module: 'TextTranslationDelivery' });

export type TextTranslationReady = {
  taskId: string;
  result: any;
  targetLanguage: string;
  translationId?: string;
  id?: string;
};

export type TextTranslationDeliveryDeps = {
  readonly prisma: PrismaClient;
  readonly io: MeeshyIOServer;
  readonly normalizeConversationId: (conversationId: string) => Promise<string>;
  readonly enqueueForOfflineParticipants: (params: OfflineParticipantQueueParams) => Promise<void>;
  readonly stats: { translations_sent: number; errors: number };
};

/**
 * Ce que ce site sait de la PROTECTION du message traduit — trois colonnes, et
 * rien de plus (#20846, audit adversarial).
 *
 * **`message:translation` n'est gardé sur AUCUNE de ces trois protections, et ce
 * lot ne le répare pas** : le défaut préexiste sur toute la population restée
 * dans le fil, le corriger veut dire décider si un message ÉPHÉMÈRE a droit à sa
 * traduction — une question de produit, pas d'audience — et il est suivi par
 * **#20892**. Ce qu'il fait, c'est ne pas l'AGGRAVER : la surface que #20846
 * ouvre (les rooms personnelles de lecteurs qui, sur un message protégé, n'ont
 * pas même reçu le `message:new` — `messageNewEmission` n'adresse que la room du
 * fil, celle de l'expéditeur et celles des masqués) reste FERMÉE.
 *
 * C'est la question quadruple du cycle 124 appliquée à un lot d'audience : *le
 * texte qu'il reçoit a-t-il le droit d'être là ?* — et la réponse honnête, quand
 * on ne l'a pas instruite, est de ne pas élargir.
 */
type MessageProtection = {
  readonly isViewOnce: boolean;
  readonly isBlurred: boolean;
  readonly expiresAt: Date | null;
};

/**
 * FAIL-CLOSED : une lecture qui n'a rien prouvé (`null`) vaut « protégé », donc
 * pas d'élargissement. Le résultat observable est l'adresse d'AVANT ce lot —
 * jamais moins.
 *
 * **Et cette branche est INATTEIGNABLE aujourd'hui, ce qui est dit plutôt que
 * compté comme une garde.** `protection` ne vaut `null` que si la ligne est
 * absente ou si la lecture a levé — et `conversationIdForBroadcast` sort de la
 * MÊME lecture, donc le site retourne bien avant d'arriver ici. Ce n'est donc
 * pas une protection active : c'est le défaut qui reste juste le jour où les
 * deux valeurs cesseraient de venir de la même requête. Un témoin l'exerce et
 * DIT qu'il atteste la garde amont, pas celle-ci — « un témoin dont la limite
 * n'est pas écrite se lit comme une garde complète ».
 */
const protectedMessage = (protection: MessageProtection | null): boolean =>
  protection === null || protection.isViewOnce || protection.isBlurred || protection.expiresAt !== null;

/**
 * Au-delà de ce nombre de rooms adressées, le compteur cesse de dédoublonner et
 * se replie sur la taille de la room du fil — un SOUS-compte, nommé (#20846,
 * audit adversarial F4).
 *
 * Mesuré sur un modèle `Map`/`Set` isolé à 50 000 participants : la somme des
 * tailles coûte 3,5 ms, l'union 12,5 ms, **par message ET par langue cible** —
 * soit ~125 ms de boucle d'événements bloquée pour une conversation à dix
 * langues, pour alimenter une STATISTIQUE. L'émission parcourt déjà les mêmes
 * rooms, donc le surcoût est un facteur, pas un ordre ; il n'en reste pas moins
 * payé deux fois.
 *
 * Le repli va dans le sens CONSERVATEUR, et c'est le même que celui que ce
 * compteur a déjà : `io.sockets.adapter.rooms` est NODE-LOCAL alors que
 * l'émission traverse l'adaptateur Redis, donc `translations_sent` sous-compte
 * déjà en multi-nœuds. Sur-compter aurait été la seule dérive inacceptable —
 * annoncer qu'on sert plus de monde en corrigeant une portée.
 */
const DISTINCT_COUNT_ROOM_BOUND = 1_000;

/**
 * Combien de sockets DISTINCTES les rooms ADRESSÉES portent — la mesure de ce
 * qu'une remise a vraiment servi (#20222).
 *
 * **Elle compte des sockets, pas des tailles de rooms, et c'est #20846 qui l'a
 * exigé.** Tant que l'audience était soit la room du fil SEULE, soit des rooms
 * personnelles — DISJOINTES par lecteur (`userId ?? id`) — une somme de tailles
 * suffisait. L'audience nominale porte désormais les DEUX ensemble : une socket
 * restée dans le fil est dans `conversation:<id>` **et** dans sa propre
 * `user:<id>`. Socket.IO ne lui remet l'événement qu'UNE fois par émission
 * (c'est la raison de n'en faire qu'une, `conversationAudienceRooms` le dit) ;
 * une somme l'aurait comptée deux fois, et aurait donc fait dire au compteur
 * qu'on a servi plus de monde EN CORRIGEANT un défaut de portée. Un lecteur à
 * trois appareils compte toujours trois fois : ce sont trois sockets.
 *
 * Elle ne LÈVE jamais : la carte de l'adaptateur est en mémoire, et le site
 * d'appel est le `try` dont dépend l'enfilage des absents. Une lecture de
 * mesure n'a pas le droit d'emporter une durabilité (règle du cycle 116).
 */
function connectedSocketsIn(
  io: MeeshyIOServer,
  rooms: string | readonly string[],
  /**
   * Les clés TAIRES (#20855). Leurs sockets sont retirées de la remise par
   * `except`, donc les compter serait affirmer avoir servi quelqu'un qu'on
   * vient explicitement d'exclure — la dérive de sur-compte que ce lot a
   * justement fermée sur le dédoublonnage.
   */
  blocked?: ReadonlySet<string>,
): number {
  const map = io.sockets?.adapter?.rooms;
  if (!map) return 0;
  const addressed = typeof rooms === 'string' ? [rooms] : rooms;
  if (addressed.length > DISTINCT_COUNT_ROOM_BOUND) {
    return map.get(addressed[0])?.size ?? 0;
  }
  const excluded = new Set<string>();
  for (const key of blocked ?? []) {
    for (const socketId of map.get(ROOMS.user(key)) ?? []) excluded.add(socketId);
  }
  const seen = new Set<string>();
  for (const room of addressed) {
    for (const socketId of map.get(room) ?? []) {
      if (!excluded.has(socketId)) seen.add(socketId);
    }
  }
  return seen.size;
}

/**
 * La cible sait-elle exclure ? Même garde que `editedAudience.ts` (#17026), et
 * **dérivée du contrat, jamais redéclarée.**
 *
 * La première rédaction de ce prédicat écrivait sa cible à la main —
 * `{ except(rooms: string[]): { emit(event: string, payload: unknown): unknown } }`
 * — et `server-emit-door-sweep` l'a rendue ROUGE sur le champ : c'est la
 * signature abrégée `emit(event: string, …)` que le dépôt a consolidée huit
 * fois, obtenue ici par une ASSERTION DE TYPE, c'est-à-dire la forme la plus
 * discrète (elle ne crée aucun type nommé qu'on puisse chercher). Le cliquet a
 * fait exactement ce pour quoi il existe, et la réparation est de dériver —
 * jamais d'ajouter une ligne à un inventaire : « il n'y a pas de porte non
 * typée légitime à porter ».
 */
type ExceptingTarget = ServerEmitTarget & { except(rooms: string[]): ServerEmitTarget };

const canExcept = (target: ServerEmitTarget): target is ExceptingTarget =>
  typeof (target as { except?: unknown }).except === 'function';

/**
 * Livre la traduction TEXTE d'un message que le traducteur vient de rendre :
 * la room de conversation (ou ses seuls lecteurs autorisés), la file hors
 * ligne, puis l'aperçu de liste. Extrait de `MeeshySocketIOManager`
 * (`_handleTextTranslationReady`), qui y délègue.
 */
export async function deliverTextTranslation(
  deps: TextTranslationDeliveryDeps,
  data: TextTranslationReady,
): Promise<void> {
  try {
    const { result, targetLanguage} = data;

    // Une traduction de post/commentaire/story emprunte le même bus que celle
    // d'un message, sous un identifiant namespacé (`post:<id>`) : elle n'a ni
    // ligne `Message`, ni room de conversation. La chercher ici envoyait
    // `post:<24-hex>` à Prisma comme ObjectId (P2023) puis loggait un « No
    // conversation found » alarmant pour un cas parfaitement normal — le
    // broadcast social est fait par `SocialEventsHandler`.
    if (!isMessageTranslationTarget(result?.messageId ?? '')) {
      return;
    }

    // Récupérer la conversation du message pour broadcast
    let conversationIdForBroadcast: string | null = null;
    // `senderId` ne sert qu'à remplir `updatedBy`, OBLIGATOIRE dans
    // ConversationUpdatedEventData, sur le rafraîchissement d'aperçu ci-dessous.
    // Une traduction n'a pas d'acteur humain : l'auteur du message traduit est
    // la seule identité honnête à porter là, et c'est déjà le repli que le
    // chemin d'envoi utilise (`senderUserId ?? message.senderId`). La colonne
    // est non-nullable et la ligne a forcément été lue quand on arrive au
    // rafraîchissement — `conversationIdForBroadcast` sort du MÊME `msg`.
    let senderIdForPreview = '';
    let messageCreatedAt: Date | null = null;
    // #26042 — qui a masqué ce message n'en reçoit pas la traduction.
    let maskedReaders: ReadonlySet<string> = new Set();
    let replyToId: string | null = null;
    // #12822 — une traduction d'une conversation chiffrée au repos ne se range
    // pas en clair dans la file hors ligne (Redis) : elle y part scellée.
    let atRest = false;
    // #20846, audit adversarial — la PROTECTION du message, et elle ne gouverne
    // QUE la surface que ce lot a ouverte. Voir `protectedMessage` ci-dessous :
    // le canal entier n'est pas gardé (#20892), et un lot d'audience n'a pas à
    // trancher ce qu'un lot de protection doit trancher. `null` ⇒ la lecture
    // n'a rien prouvé, et une surface NEUVE ne s'ouvre pas sur une ignorance.
    let protection: MessageProtection | null = null;
    try {
      const msg = await deps.prisma.message.findUnique({
        where: { id: result.messageId },
        select: {
          conversationId: true, senderId: true, createdAt: true, encryptionMode: true,
          // Trois colonnes de plus sur une lecture DÉJÀ payée — « avant de
          // conclure qu'une garde coûterait une requête, regarder ce que le
          // site lit déjà » (§ Une garde d'admission se pose sur CHAQUE chemin).
          isViewOnce: true, isBlurred: true, expiresAt: true, lifetimeEndsAt: true, replyToId: true,
          ...MASKED_READERS_SELECT,
        }
      });
      // #26334 — un message que sa conversation ne sert plus n'a plus de traduction à livrer.
      if (msg && !isWithinMessageLifetime(msg, new Date())) return;
      conversationIdForBroadcast = msg?.conversationId || null;
      messageCreatedAt = msg?.createdAt ?? null;
      maskedReaders = maskedReadersOf(msg);
      replyToId = msg?.replyToId ?? null;
      senderIdForPreview = msg?.senderId ?? '';
      atRest = isServerAtRestMode(msg?.encryptionMode);
      protection = msg
        ? { isViewOnce: msg.isViewOnce === true, isBlurred: msg.isBlurred === true, expiresAt: msg.expiresAt ?? null }
        : null;
    } catch (error) {
      logger.error(`❌ [SocketIOManager] Erreur récupération conversation:`, error);
    }
    
    // Préparer les données de traduction au format correct pour le frontend
    // FORMAT: TranslationEvent avec un tableau de traductions
    const translationData: TranslationEvent = buildTranslationEvent({
      messageId: result.messageId,
      targetLanguage,
      translatedText: result.translatedText,
      sourceLanguage: result.sourceLanguage,
      translationModel: result.translationModel || result.modelType,
      confidenceScore: result.confidenceScore,
      cached: false,
      translationId: data.translationId || data.id,
    });
    
    
    // Diffuser dans la room de conversation (méthode principale et UNIQUE)
    if (conversationIdForBroadcast) {
      // Normaliser l'ID de conversation
      const normalizedId = await deps.normalizeConversationId(conversationIdForBroadcast);
      
      // #9709 — la room entière, ou ses seuls lecteurs autorisés : un
      // participant dont le plancher d'historique est postérieur au message
      // ne reçoit pas sa traduction (`translationReaders`, fail-closed).
      // #17026 — la loi du plancher répond TROIS choses, pas deux : la room
      // entière, ses seuls lecteurs autorisés, ou RIEN DE PROUVÉ. Ses deux
      // `findMany` étaient nus dans le `try` de fin de méthode.
      //
      // ─── Ce que ce guard change, et ce qu'il NE change pas ────────────────
      //
      // Le RÉSULTAT observable sur `'unknown'` est le même qu'avant : rien en
      // direct, rien en file. C'est voulu, et c'est un arbitrage —
      // `excludedQueueKeys` nomme les lecteurs SOUS le plancher, donc enfiler
      // sans cette liste déposerait le texte traduit 48 h dans Redis sous la
      // clé d'un invité qu'aucune route n'autorise à le lire. Entre une
      // traduction perdue et un contenu persisté chez qui n'y a pas droit, on
      // choisit la première ; le recours est bon marché (`GET …/messages` sert
      // les traductions sous le plancher appliqué côté serveur, donc ouvrir la
      // conversation les retrouve). C'est l'inverse de `message:new`, dont la
      // file est la SEULE voie — et c'est pourquoi les deux s'arbitrent à
      // l'opposé.
      //
      // Ce qui change est le DIAGNOSTIC, et il faut le dire franchement pour ne
      // pas se créditer d'une perte réparée : la panne sortait par un `catch`
      // de fin de méthode qui journalise « Erreur envoi traduction » et
      // incrémente `stats.errors`, indistinguable d'une charge malformée ou
      // d'un encodeur en défaut. Elle est désormais une DÉCISION nommée, avec
      // son propre avertissement et sans compteur d'erreur. Le témoin
      // pré-existant (« une lecture des participants qui tombe n'émet RIEN »)
      // était vert des deux côtés : il ne pouvait pas distinguer « retenu à
      // dessein » de « la méthode a explosé ».
      //
      // La durabilité, dans ce fichier, c'est le `try` autour de l'émission
      // vivante ci-dessous — pas celui-ci.
      const readers = await translationReadersOrUnknown(deps, conversationIdForBroadcast, messageCreatedAt, { maskedReaders, replyToId }, result.messageId);
      if (readers.kind === 'unknown') return;

      // #20846 — L'AUDIENCE DE LA BRANCHE NOMINALE, et c'est le cas ORDINAIRE.
      //
      // `{kind:'room'}` est ce que la loi rend dès que personne n'est sous
      // plancher d'historique. Cette branche adressait `conversation:<id>`
      // SEULE, et un lecteur revenu sur la LISTE a quitté cette room en gardant
      // `user:<id>` : il ne recevait donc pas la traduction d'un message dans
      // une conversation sans invité tardif — alors qu'il la recevait dans une
      // conversation qui en a un. **L'audience était plus large quand la loi
      // était plus restrictive.**
      //
      // ─── CE QUE L'ÉLARGISSEMENT RÉPARE, EXACTEMENT ──────────────────────
      //
      // Pas la ligne de LISTE : `emitConversationPreviewUpdate`, soixante
      // lignes plus bas, adresse déjà la room PERSONNELLE de chaque
      // participant servi, et le web la consomme (#7547). Ce qui manquait est
      // plus étroit, et c'est ça qu'il faut écrire (audit adversarial F3) :
      // la BULLE du fil d'un lecteur parti dont le fil est encore en cache,
      // **et** toute traduction d'un message qui n'est plus le DERNIER —
      // retraduction après édition, traduction à la demande, langue qui
      // atterrit après un message plus récent — où `onlyIfLatestIs` abandonne
      // tout le fan-out d'aperçu.
      //
      // ─── POURQUOI ÉLARGIR NE FUIT PAS. L'ARGUMENT EST MESURÉ, PAS DÉDUIT ─
      //
      // Ne PAS écrire « le verdict `{kind:'room'}` affirme que la room entière
      // peut lire » : il n'affirme QUE l'absence de plancher d'historique
      // (`translationReaders` sort sur `suspects.length === 0` puis
      // `blocked.length === 0`, sans rien regarder d'autre), et la branche
      // RESTREINTE de la même loi applique ensuite DEUX filtres que celle-ci
      // n'a jamais — `PARTICIPATION_VIVANTE` et `withoutDeadShareLinks`.
      //
      // Ce qui rend l'élargissement sûr est une MESURE, refaite site par site
      // par l'audit adversarial : **la loi d'appartenance de
      // `conversation:<id>` EST `PARTICIPATION_VIVANTE`**. Les sites de
      // jonction (`join-user-conversations`) la portent, et les six sites
      // d'éviction y coïncident — `endConversationMembership` écrit
      // `isActive:false` ou `bannedAt` sur ses cinq portes, les deux handlers
      // de vue et de statut ne partent que sur une non-appartenance PROUVÉE,
      // et `guestLinkWatch` (lien échu ou révoqué) coupe la SOCKET.
      //
      // **Le SECOND filtre, lui, n'est plus une asymétrie** : #20868 a fait
      // passer `readershipAudienceRooms` de `loadLiveAudience` à
      // `loadAdmittedAudience`, qui applique `withoutDeadShareLinks`. Ce
      // site en hérite, et la première rédaction de ce commentaire — qui
      // tenait l'écart pour inoffensif par une propriété de `guestLinkWatch`
      // plutôt que du site — est devenue fausse dans l'heure où elle a été
      // écrite, par un lot fusionné en parallèle. C'est dit parce que c'est
      // exactement le mode de panne que ce lot documente par ailleurs : une
      // prose juste par accident se périme sans prévenir.
      //
      // **Et ce qui CHANGE DE NATURE, qu'il faut dire** : avant ce lot
      // l'audience nominale était décidée par QUI A REJOINT la room — une
      // autorisation MISE EN CACHE, qu'une non-appartenance prouvée expire
      // (#5947) ; elle est désormais décidée par une lecture Prisma qui ignore
      // chacune de ces évictions. Les deux ensembles coïncident aujourd'hui.
      // La prochaine éviction adossée à autre chose qu'`isActive`/`bannedAt`
      // serait une fuite sans témoin, et c'est la garde de source que **#20893**
      // porte.
      //
      // ─── LA FILE HORS LIGNE NE RATTRAPE PAS LE PARTANT VOLONTAIRE ───────
      //
      // Elle tient pour joignable tout compte présent dans `connectedUsers`
      // dont la room de cette conversation n'a pas ÉCHOUÉ à être rejointe
      // (`allConversationRoomsUnreachable`, `unreachableConversations`). Un
      // départ VOLONTAIRE ne pose aucun de ces drapeaux : rien n'était émis,
      // rien n'était enfilé. **Du lecteur à jonction ÉCHOUÉE, l'inverse est
      // vrai** — il est enfilé ET sa room personnelle est désormais adressée,
      // donc les deux audiences se recouvrent pour cette population (les trois
      // clients dédoublonnent ; audit adversarial F6).
      //
      // Lue APRÈS la garde `unknown`, et SEULEMENT pour la branche de room
      // (`roomBranchServes`) : sur le verdict restreint l'adresse vient de la
      // loi elle-même, et une lecture de plus serait une dépense pure sur le
      // chemin qui en paie déjà trois. Un message PROTÉGÉ n'élargit pas non
      // plus (`protectedMessage`, #20892).
      //
      // ─── #20855 — L'ADRESSE NE SUFFIT PAS : IL FAUT AUSSI QUI TAIRE ─────
      //
      // La composition rend DEUX moitiés depuis #20855, et le compilateur a
      // nommé ce site dès que `readerBlocked` est devenu REQUIS — la forme du
      // correctif décide de ce qu'il attrape (leçon de #20824).
      //
      // Rétrécir la seule liste de rooms ne ferme PAS la room de conversation,
      // qui est toujours amorcée et qui est jointe sans regarder les liens :
      // un invité au lien ÉCHU recevait donc la traduction dès qu'il avait le
      // fil OUVERT — le cas le plus probable. C'est le volet TRADUCTION du
      // défaut que #20855 a fermé sur l'édition, et il se ferme ici par le
      // MÊME mécanisme, sur la MÊME lecture.
      //
      // `readerBlocked` est ce que le LECTORAT tait déjà. Sur le verdict
      // `{kind:'room'}` il est VIDE par construction — c'est ce que le verdict
      // affirme — mais il est passé depuis la loi plutôt que fabriqué vide :
      // un site qui code en dur l'ensemble vide d'une loi cesse de suivre la
      // loi le jour où elle change d'avis.
      // #23892 — l'expression UNIQUE dont dépendent à la fois l'adresse servie
      // et sa DÉCLARATION à la file. Les deux se dérivant du même booléen, elles
      // ne peuvent pas diverger : le jour où la restriction des messages protégés
      // est levée (#20892), la déclaration suit sans qu'on y pense.
      const roomBranchServes = readers.kind === 'room' && !protectedMessage(protection);
      const audience = await readershipAudienceRooms({
        prisma: deps.prisma,
        conversationId: normalizedId,
        roomBranchServes,
        readerBlocked: blockedReaderKeys(readers),
        onError: (error) => logger.warn('translation live audience failed — conversation room only', {
          messageId: result.messageId,
          targetLanguage,
          error,
        }),
      });

      // L'émission vivante ne peut pas emporter l'enfilage qui la SUIT : c'est
      // la règle du cycle 116 (charger → enfiler → cosmétique), et elle valait
      // ici contre la seule étape que personne n'avait gardée.
      // Le compteur ne s'incrémente QUE si l'émission a eu lieu : sinon il
      // affirmerait avoir servi des clients qui n'ont rien reçu. Avant
      // ce lot, le `catch` de fin de méthode l'en empêchait par accident ; le
      // garder juste est à notre charge depuis qu'on le court-circuite.
      // #20222 — le compteur porte un NOMBRE, jamais un booléen. Un drapeau
      // posé après la branche ne peut pas dire laquelle a émis : il valait
      // `true` quand `readers.rooms` était VIDE (aucune émission), et faisait
      // créditer la room entière à une remise restreinte à un seul lecteur.
      // #20846 — et les DEUX branches le dérivent désormais des rooms
      // ADRESSÉES : la taille de `conversation:<id>` ne décrit plus l'audience
      // nominale, qui porte aussi les rooms personnelles.
      // « Rien émis ⇒ rien compté » est désormais une propriété de la forme,
      // pas une intention écrite au-dessus d'un drapeau qui la démentait.
      let servedClients = 0;
      safeBroadcast(
        'message:translation',
        () => {
          if (readers.kind === 'room') {
            // #20855 — l'exclusion par NOM DE ROOM, et elle échoue en montrant
            // MOINS : quand la cible ne sait pas exclure (un double de test,
            // un adaptateur en défaut) et qu'il y a quelqu'un à taire, RIEN ne
            // part. Retomber sur l'adresse nue servirait le texte à l'invité
            // au lien échu, ce que cette branche existe pour empêcher.
            const target: ServerEmitTarget = deps.io.to(audience.rooms as string | string[]);
            if (audience.blocked.size === 0) {
              target.emit(SERVER_EVENTS.MESSAGE_TRANSLATION, translationData);
              servedClients = connectedSocketsIn(deps.io, audience.rooms);
            } else if (canExcept(target)) {
              target
                .except([...audience.blocked].map((key) => ROOMS.user(key)))
                .emit(SERVER_EVENTS.MESSAGE_TRANSLATION, translationData);
              servedClients = connectedSocketsIn(deps.io, audience.rooms, audience.blocked);
            } else {
              logger.warn('message:translation withheld — target cannot exclude non-admitted readers', {
                messageId: result.messageId,
                targetLanguage,
                blocked: audience.blocked.size,
              });
            }
          } else if (readers.rooms.length > 0) {
            deps.io.to([...readers.rooms]).emit(SERVER_EVENTS.MESSAGE_TRANSLATION, translationData);
            servedClients = connectedSocketsIn(deps.io, readers.rooms);
          }
        },
        (error) => logger.warn('message:translation live emission failed — offline replay unaffected', {
          messageId: result.messageId,
          targetLanguage,
          error,
        }),
      );
      deps.stats.translations_sent += servedClients;

      // Troisième audience, la seule que rien ne servait : les participants
      // HORS LIGNE à l'instant où NLLB répond. La room ne contient que des
      // sockets connectées, et le `message:new` mis en file à l'ENVOI porte
      // `translations: []` — la traduction atterrit une seconde plus tard, par
      // ZMQ. Sans cette entrée, le message rejoué au reconnect reste
      // définitivement dans la langue de l'expéditeur : aucun client ne
      // refetch spontanément. Le Prisme devenait fonction de la CONNECTIVITÉ
      // du lecteur — exactement le défaut que `emitAttachmentUpdated` ferme
      // pour la transcription d'une note vocale, ici pour le texte.
      //
      // Aucun acteur à exclure : NLLB n'est pas une personne, et l'auteur du
      // message est précisément un participant dont la copie ne porte aucune
      // traduction à l'envoi.
      //
      // `dedupKey` scopé à la LANGUE CIBLE : un message se traduit vers autant
      // de langues que la conversation compte de langues de lecture, et
      // l'identité de dédup par défaut (messageId, eventType) les écraserait
      // l'une après l'autre — le lecteur hors ligne ne convergerait que sur la
      // dernière arrivée.
      // Borné aux lecteurs dont le Prisme porte CETTE langue — la même règle
      // que `emitConversationPreviewUpdate` applique juste en dessous avec
      // `onlyIfPreviewCarriesLanguage`. Sans ce bornage, un message d'une
      // conversation à L langues déposait L entrées chez CHAQUE absent, dont
      // L−1 dans des langues qu'il ne peut pas afficher : la file qui porte
      // les vrais messages était diluée d'autant, et le repli mémoire
      // (plafonné à 50 entrées par utilisateur) évinçait des messages réels
      // au profit de traductions illisibles.
      await deps.enqueueForOfflineParticipants({
        conversationId: normalizedId,
        eventType: 'translation',
        messageId: result.messageId,
        payload: translationData,
        dedupKey: `${result.messageId}:${targetLanguage}`,
        restrictToReadersOfLanguage: targetLanguage,
        atRest,
        ...(readers.kind === 'readers' ? { excludedQueueKeys: readers.excludedQueueKeys } : {}),
        // #23892 — la branche PAR LECTEUR n'adresse que des rooms personnelles,
        // et la branche de room ne les porte que si `roomBranchServes`. Un
        // message PROTÉGÉ (vue unique, flouté, éphémère — ou une lecture de
        // protection nulle) rend l'adresse de room INERTE par décision
        // (#20892) : là, et là seulement, c'est la file qui doit servir le pair
        // connecté qui a fermé le fil.
        liveAudience: readers.kind === 'readers' || roomBranchServes ? 'participant-rooms' : 'conversation-room',
      });

      // `message:translation` ne porte QUE la room de conversation. Un lecteur
      // resté sur l'écran de liste n'y apprend rien : sa ligne garde l'aperçu
      // servi à l'ENVOI, quand aucune traduction n'existait encore, et rien ne
      // repasse jamais. Le Prisme devenait donc fonction de l'ordre d'arrivée —
      // ouvrir la conversation traduisait la ligne, ne pas l'ouvrir la laissait
      // dans la langue de l'expéditeur, indéfiniment.
      //
      // Borné aux deux seuls cas où la ligne change VRAIMENT : le message
      // traduit est encore le dernier de la conversation, et le destinataire
      // lit la langue qui vient d'atterrir (cf. `PreviewUpdateScope`).
      await emitConversationPreviewUpdate(
        deps.prisma,
        deps.io,
        normalizedId,
        senderIdForPreview,
        (error) => logger.warn('preview refresh after translation failed (best-effort)', {
          messageId: result.messageId,
          targetLanguage,
          error,
        }),
        { onlyIfLatestIs: result.messageId, onlyIfPreviewCarriesLanguage: targetLanguage },
      );
    } else {
      logger.warn(`⚠️ [SocketIOManager] No conversation found for message ${result.messageId} — translation dropped (no room to broadcast to)`);
    }

  } catch (error) {
    logger.error(`❌ Erreur envoi traduction: ${error}`);
    deps.stats.errors++;
  }
}

/**
 * La loi du plancher, avec sa TROISIÈME réponse rendue DISABLE (#17026).
 *
 * `translationReaders` ouvre deux `findMany` nus ; une panne de l'une ou de
 * l'autre ne dit NI qui est bloqué NI qui est autorisé. Un `ReadonlySet` ne
 * peut pas porter cette phrase — c'est la leçon `[]`-vs-`undefined` du
 * cycle 116 — donc elle vit dans le discriminant.
 */
async function translationReadersOrUnknown(
  deps: Pick<TextTranslationDeliveryDeps, 'prisma'>,
  conversationId: string,
  messageCreatedAt: Date | null | undefined,
  excluded: { readonly maskedReaders: ReadonlySet<string>; readonly replyToId: string | null },
  messageId: string,
): Promise<TranslationReaders | { readonly kind: 'unknown' }> {
  try {
    const maskedReaders = await withDeadReplyReaders(deps.prisma, excluded.replyToId, excluded.maskedReaders);
    return await translationReaders(deps.prisma, conversationId, messageCreatedAt, new Date(), { maskedReaders });
  } catch (error) {
    logger.warn('translation audience unresolvable — translation withheld on both channels', {
      conversationId,
      messageId,
      error,
    });
    return { kind: 'unknown' };
  }
}
