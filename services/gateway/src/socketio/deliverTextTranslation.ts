import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS, type TranslationEvent } from '@meeshy/shared/types/socketio-events';
import { isServerAtRestMode } from '../services/messaging/serverAtRest';
import { isMessageTranslationTarget } from '../services/zmq-translation/utils/zmq-helpers';
import { enhancedLogger } from '../utils/logger-enhanced';
import { buildTranslationEvent } from './buildTranslationEvent';
import { emitConversationPreviewUpdate } from './emitConversationPreviewUpdate';
import { readershipAudienceRooms } from './readershipAudienceRooms';
import type { OfflineParticipantQueueParams } from './offlineParticipantQueue';
import { safeBroadcast } from './serverEmit';
import { translationReaders, type TranslationReaders } from './translationReaders';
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
function connectedSocketsIn(io: MeeshyIOServer, rooms: string | readonly string[]): number {
  const map = io.sockets?.adapter?.rooms;
  if (!map) return 0;
  const addressed = typeof rooms === 'string' ? [rooms] : rooms;
  const seen = new Set<string>();
  for (const room of addressed) {
    for (const socketId of map.get(room) ?? []) seen.add(socketId);
  }
  return seen.size;
}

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
    // #12822 — une traduction d'une conversation chiffrée au repos ne se range
    // pas en clair dans la file hors ligne (Redis) : elle y part scellée.
    let atRest = false;
    try {
      const msg = await deps.prisma.message.findUnique({
        where: { id: result.messageId },
        select: { conversationId: true, senderId: true, createdAt: true, encryptionMode: true }
      });
      conversationIdForBroadcast = msg?.conversationId || null;
      messageCreatedAt = msg?.createdAt ?? null;
      senderIdForPreview = msg?.senderId ?? '';
      atRest = isServerAtRestMode(msg?.encryptionMode);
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
      const readers = await translationReadersOrUnknown(deps, conversationIdForBroadcast, messageCreatedAt, result.messageId);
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
      // Et la TROISIÈME audience de ce site ne le rattrape pas : la file hors
      // ligne tient pour joignable tout compte présent dans `connectedUsers`
      // dont la room de cette conversation n'a pas ÉCHOUÉ à être rejointe
      // (`allConversationRoomsUnreachable`, `unreachableConversations`). Un
      // départ VOLONTAIRE vers la liste ne pose aucun de ces drapeaux : rien
      // n'était émis, rien n'était enfilé, et le Prisme redevenait fonction de
      // l'écran où se trouve le lecteur. C'est la question que #20846 demandait
      // d'instruire avant d'élargir ; sa réponse est écrite dans le témoin du
      // lot, et c'est elle qui rend l'élargissement nécessaire.
      //
      // Lue APRÈS la garde `unknown`, et SEULEMENT pour la branche de room
      // (`roomBranchServes`) : sur le verdict restreint l'adresse vient de la
      // loi elle-même, et une lecture de plus serait une dépense pure sur le
      // chemin qui en paie déjà trois.
      const audienceRooms = await readershipAudienceRooms({
        prisma: deps.prisma,
        conversationId: normalizedId,
        roomBranchServes: readers.kind === 'room',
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
            deps.io.to(audienceRooms).emit(SERVER_EVENTS.MESSAGE_TRANSLATION, translationData);
            servedClients = connectedSocketsIn(deps.io, audienceRooms);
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
  messageId: string,
): Promise<TranslationReaders | { readonly kind: 'unknown' }> {
  try {
    return await translationReaders(deps.prisma, conversationId, messageCreatedAt);
  } catch (error) {
    logger.warn('translation audience unresolvable — translation withheld on both channels', {
      conversationId,
      messageId,
      error,
    });
    return { kind: 'unknown' };
  }
}
