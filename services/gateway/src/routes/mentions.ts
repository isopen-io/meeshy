import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import { FastifyInstance } from 'fastify';
import { createUnifiedAuthMiddleware, UnifiedAuthRequest } from '../middleware/auth.js';
import { MentionService } from '../services/MentionService.js';
import { validateParams, validateQuery } from '../validation/helpers.js';
import { SuggestionsQuerySchema, MessageIdParamSchema, MyMentionsQuerySchema } from '../validation/mentions-schemas.js';
import type { MentionSuggestion } from '../services/MentionService.js';
import { sendSuccess, sendUnauthorized, sendBadRequest, sendForbidden, sendNotFound, sendInternalError } from '../utils/response.js';
import {
  HISTORY_FLOOR_PARTICIPANT_SELECT,
  historyReaderFromAuthContext,
  loadHistoryFloorsFor,
  loadReaderHistoryFloor,
} from '../services/historyFloor.js';
import { withoutDeadShareLinks } from '../services/attachments/fileReaderAdmission.js';
import { readerAdmittedToConversation } from '../services/conversations/conversationReaderAdmission.js';
import { PARTICIPATION_VIVANTE } from './conversations/utils/access-control.js';
import { mapMessageProtectionFields } from './conversations/messageProtectionProjection.js';
import { keepAliveForReaderAcrossConversations, withInheritedExpiry } from '../services/messaging/quoteCascade.js';
import { viewerRequestClause } from '../services/messaging/messageRequests.js';
import { logError } from '../utils/logger.js';
import { captureNoticeWithheldFrom } from '../services/messaging/captureNoticeVisibility';

interface MessageParams {
  messageId: string;
}

interface SuggestionsQuery {
  // New unified params
  contextId?: string;
  contextType?: 'conversation' | 'post';
  // Legacy (backwards compat)
  conversationId?: string;
  query?: string;
}

interface UserMentionsQuery {
  limit?: number;
}

export default async function mentionRoutes(fastify: FastifyInstance) {
  // Récupérer prisma décoré par le serveur
  const prisma = fastify.prisma;

  // Instancier le service de mentions
  const mentionService = new MentionService(prisma);

  // Middleware d'authentification requis pour les mentions
  const requiredAuth = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: false
  });

  /**
   * GET /mentions/suggestions
   * Obtenir des suggestions d'utilisateurs pour l'autocomplete de mention
   */
  fastify.get<{
    Querystring: SuggestionsQuery;
  }>('/mentions/suggestions', {
    preValidation: [requiredAuth],
    preHandler: [validateQuery(SuggestionsQuerySchema)]
  }, async (request, reply) => {
    try {
      const { contextId, contextType, conversationId, query } = request.query;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      /* istanbul ignore next -- requireAuth:true rejects before handler; userId always set */
      if (!userId) {
        return sendUnauthorized(reply, 'Authentification requise');
      }

      // Resolve unified params: prefer contextId+contextType, fallback to legacy conversationId
      const resolvedContextType = contextType ?? 'conversation';
      const resolvedContextId = contextId ?? conversationId;

      /* istanbul ignore next -- SuggestionsQuerySchema.refine() enforces (contextId+contextType)|conversationId; reached only if validation is bypassed */
      if (!resolvedContextId) {
        return sendBadRequest(reply, 'Either (contextId + contextType) or conversationId is required');
      }

      let suggestions: MentionSuggestion[];

      if (resolvedContextType === 'post') {
        suggestions = await mentionService.getUserSuggestionsForPost(
          resolvedContextId,
          userId,
          query || ''
        );
      } else {
        suggestions = await mentionService.getUserSuggestionsForConversation(
          resolvedContextId,
          userId,
          query || ''
        );
      }

      return sendSuccess(reply, suggestions);
    } catch (error) {
      // Post/conversation not found or access denied
      if (error instanceof Error && error.message.includes('accès refusé')) {
        return sendForbidden(reply, error.message);
      }

      // Log détaillé de l'erreur pour debug
      logError(
        fastify.log,
        `Error getting mention suggestions (contextId=${request.query.contextId}, contextType=${request.query.contextType}, conversationId=${request.query.conversationId}, query=${request.query.query}, userId=${(request as UnifiedAuthRequest).authContext.userId})`,
        error
      );

      return sendInternalError(reply, 'Erreur lors de la récupération des suggestions');
    }
  });

  /**
   * GET /mentions/messages/:messageId
   * Obtenir la liste des utilisateurs mentionnés dans un message
   */
  fastify.get<{
    Params: MessageParams;
  }>('/mentions/messages/:messageId', {
    preValidation: [requiredAuth],
    preHandler: [validateParams(MessageIdParamSchema)]
  }, async (request, reply) => {
    try {
      const { messageId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      /* istanbul ignore next -- requireAuth:true rejects before handler; userId always set */
      if (!userId) {
        return sendUnauthorized(reply, 'Authentification requise');
      }

      // La LOI, pas `isActive` nu (#21029). Cette clause portait la forme exacte
      // que #20969 a retirée dix-huit lignes plus bas, et un banni-mais-actif
      // obtenait donc d'ici l'EXISTENCE du message et l'IDENTITÉ de chaque
      // personne qu'il nomme — la liste nominative d'une conversation dont
      // `conversation:<id>`, le REST, les trois éventails et les six émetteurs
      // de `mention:created` l'ont exclu.
      const message = await prisma.message.findFirst({
        where: {
          id: messageId,
          deletedAt: null, AND: [messageLifetimeOpen()],
          conversation: {
            participants: {
              some: { ...PARTICIPATION_VIVANTE, userId }
            }
          }
        }
      });

      if (!message) {
        return sendNotFound(reply, 'Message non trouvé ou accès refusé');
      }

      // La porte des LIENS, par l'UNITÉ PARTAGÉE (#21037) — elle tient la
      // lecture, les deux lois, et la PORTÉE qu'un paramètre requis rend
      // impossible à oublier. Elle remplace la lecture inline que #21029 avait
      // écrite ici : trois expressions de la même admission vivaient dans ce
      // fichier, ce qui est exactement la forme que l'unité existe pour retirer.
      //
      // Elle reste DISTINCTE de `loadReaderHistoryFloor` juste en dessous, qui
      // possède sa propre lecture ET sa propre projection — voir sa note : lui
      // faire partager celle-ci rendrait son verdict dégradable par un lot qui
      // touche cette route.
      if (!(await readerAdmittedToConversation(prisma, { conversationId: message.conversationId, userId }))) {
        return sendNotFound(reply, 'Message non trouvé ou accès refusé');
      }

      // Cette route révèle DEUX choses d'un message : qu'il existe, et qui y est
      // mentionné. Sous le plancher d'historique du lecteur, ni l'une ni l'autre
      // ne lui appartiennent. 404 et non 403 — même réponse que le fil
      // (`threads.ts`) et que l'épinglé : un message d'avant l'arrivée n'est pas
      // interdit, il n'existe pas pour ce lecteur, et un 403 confirmerait
      // exactement ce qu'on lui cache. Le plancher se lit APRÈS le message,
      // parce qu'il faut sa conversation pour le connaître.
      // **Le plancher garde sa PROPRE lecture, et c'est un choix, pas un
      // oubli.** L'audit adversarial de #21029 a relevé que la lecture
      // ci-dessus en est un doublon et proposé de calculer le plancher sur
      // `admitted[0]` — un aller-retour de moins. Essayé, puis écarté : le
      // plancher dépendrait alors de MA projection, donc une colonne perdue
      // dans le `select` ci-dessus (`historyVisibleFrom`, `joinedAt`) rendrait
      // un plancher NUL, c'est-à-dire PLUS permissif, en silence. Mesuré : un
      // témoin de plancher existant est passé de 404 à 200 sous cette forme.
      //
      // `loadReaderHistoryFloor` possède sa lecture ET sa projection, donc son
      // verdict ne peut pas être dégradé par un lot qui touche cette route.
      // Deux allers-retours sur un chemin FROID (le détail d'un message, pas
      // une liste) contre un fail-OPEN silencieux : le choix n'est pas serré.
      const historyFloor = await loadReaderHistoryFloor(prisma, {
        conversationId: message.conversationId,
        reader: historyReaderFromAuthContext(authRequest.authContext)
      });
      if (historyFloor && message.createdAt < historyFloor) {
        return sendNotFound(reply, 'Message non trouvé ou accès refusé');
      }
      if (await captureNoticeWithheldFrom(prisma, { row: message, reader: historyReaderFromAuthContext(authRequest.authContext) })) {
        return sendNotFound(reply, 'Message non trouvé ou accès refusé');
      }

      // Récupérer les mentions
      const mentions = await mentionService.getMentionsForMessage(messageId);

      return sendSuccess(reply, mentions.map(user => ({
        id: user.id,
        messageId,
        mentionedUserId: user.id,
        mentionedAt: new Date(),
        mentionedUser: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatar: user.avatar
        }
      })));
    } catch (error) {
      logError(fastify.log, 'Error getting message mentions', error);
      return sendInternalError(reply, 'Erreur lors de la récupération des mentions');
    }
  });

  /**
   * GET /mentions/me
   * Obtenir les mentions récentes de l'utilisateur actuel
   */
  fastify.get<{
    Querystring: UserMentionsQuery;
  }>('/mentions/me', {
    preValidation: [requiredAuth],
    preHandler: [validateQuery(MyMentionsQuerySchema)]
  }, async (request, reply) => {
    try {
      const { limit } = request.query;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      /* istanbul ignore next -- requireAuth:true rejects before handler; userId always set */
      if (!userId) {
        return sendUnauthorized(reply, 'Authentification requise');
      }

      const mentions = await mentionService.getRecentMentionsForUser(
        userId,
        limit || 50
      );

      // #16583 — LES DEUX COUPURES DE SERVICE, SUR UNE LISTE QUI TRAVERSE LES
      // CONVERSATIONS.
      //
      // #16558 a doté cette porte des drapeaux de protection et a tranché, à
      // raison, de servir `expiresAt: null` faute d'échéances de lecteur
      // résolues. Il n'a pas posé la COUPURE — ce sont deux questions, et seule
      // la première avait été instruite : « quelle échéance servir ? » puis
      // « ce message a-t-il le droit d'être servi à ce lecteur ? ».
      //
      // Et c'est leur COMPOSITION qui aggravait. Un éphémère échu arrivait avec
      // `expiresAt: null`, `isViewOnce: false`, `isBlurred: false` : le client
      // n'avait AUCUN drapeau à lire, donc rendait une bulle ORDINAIRE. Le
      // choix fail-closed sur le décompte est juste pris seul ; combiné à
      // l'absence de coupure, il retirait au client le dernier indice qui lui
      // aurait fait masquer la bulle.
      //
      // La clé de lecteur est PAR CONVERSATION (`MessageStatusEntry` est indexé
      // par `Participant.id`, lui-même scopé par conversation), d'où la forme
      // `…AcrossConversations` — une clé unique ferait paraître « décompte pas
      // démarré » tout message d'une autre conversation, donc servirait PLUS.
      // Une liste vide ne coûte aucune requête.
      const mentionRows = mentions.map((mention) => mention.message);
      const mentionConversationIds = [...new Set(mentionRows.map((row) => row.conversationId))];
      // #20969 — **LE PLANCHER ET LE LIEN, sur la porte qui sert le TEXTE.**
      //
      // Cette lecture existait pour résoudre les clés de lecteur de la coupure
      // éphémère. Elle est désormais aussi la PORTE : sa clause épelle la
      // participation VIVANTE (un banni n'a plus de ligne) et sa projection
      // porte les colonnes des deux lois.
      //
      // **Le coût n'est PAS nul, et le lot l'a d'abord écrit à tort.**
      // `permissions` et `anonymousSession` sont des types COMPOSITES, donc
      // gratuits sur un document déjà lu ; `user` est une RELATION
      // (`User? @relation(fields: [userId])`), et le connecteur MongoDB de
      // Prisma ne joint pas nativement — il ouvre une seconde lecture, bornée
      // par la page. Une requête de plus, pas zéro, et la colonne est
      // NÉCESSAIRE (le plancher lit le rôle plateforme, #3892/#11217).
      //
      // > Mesuré par l'audit adversarial du lot, qui a refusé l'affirmation
      // > « c'est une projection, pas une requête » : un COÛT est une
      // > affirmation comme un compte.
      //
      // Ce que cette porte ouvrait, mesuré par l'audit adversarial de #20897
      // contre une affirmation de #20897 lui-même : `GET /mentions/me` sert
      // `Message.content` sous `isActive: true` NU — ni plancher, ni
      // bannissement, ni lien. Elle est donc STRICTEMENT plus ouverte que les
      // six portes de #20916, qui jugent au moins l'échéance du lien.
      //
      // Sa SŒUR du même fichier est gardée, elle : `GET /mentions/:messageId`
      // applique `loadReaderHistoryFloor` — et ne sert que la LISTE des nommés,
      // pas le texte. **La route qui sert le TEXTE était la seule des deux sans
      // plancher**, et c'est l'asymétrie qui doit alerter : on garde ce qu'on
      // vient d'instruire, pas ce qui porte le secret.
      const mentionReaderRows = mentionConversationIds.length === 0
        ? []
        : await prisma.participant.findMany({
            where: {
              ...PARTICIPATION_VIVANTE,
              userId,
              conversationId: { in: mentionConversationIds },
              // #20971 — **LA DEMANDE EN ATTENTE, quatrième canal de la même
              // mention.** La loi de #14107 est qu'une demande non acceptée ne
              // s'ANNONCE pas : « ni bannière, ni mention, ni réponse ne la lui
              // annoncent » (`pendingRequestUserIds`). Les trois canaux PUSH
              // la taisent ; celui-ci, en PULL, la sortait de sa boîte pour la
              // poser dans la liste des choses qui réclament l'attention du
              // destinataire. Pour une demande CONTENUE (RG-21, vers un
              // mineur), la règle écrite est littéralement « aucune
              // notification ni mention ».
              //
              // Ce n'est PAS une fuite de texte, et l'issue le disait : la
              // boîte de demandes existe pour que le destinataire LISE la
              // conversation (médias floutés) et puisse répondre, ce qui vaut
              // accord (#16053). C'est une incohérence de CANAL.
              //
              // **`AND`, pas un étalement, et c'est obligatoire** :
              // `viewerRequestClause` porte une clé `OR`, et
              // `PARTICIPATION_VIVANTE` aussi (`unsetOrNull('bannedAt')`).
              // Côte à côte, la seconde gagnerait en SILENCE et retirerait la
              // garde de bannissement que #20969 vient de poser ici.
              //
              // Et c'est la CLAUSE partagée, pas `pendingRequestUserIds` : ce
              // prédicat répond « quels utilisateurs taire dans UNE
              // conversation », quand ce lecteur est UN sur PLUSIEURS — son
              // `User.id` entrerait dans l'ensemble dès qu'une SEULE de ses
              // conversations porte une demande, et toutes ses mentions
              // tomberaient. La bonne règle, la mauvaise granularité.
              AND: [viewerRequestClause('exclude')],
            },
            select: { id: true, conversationId: true, userId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
            // #4165 — borné, et la borne est EXACTE, pas un plafond arbitraire :
            // un utilisateur n'a au plus qu'UNE participation active par
            // conversation, donc le nombre de conversations distinctes de la
            // page est le maximum de lignes que cette lecture peut rendre.
            take: mentionConversationIds.length,
          });

      // La loi du LIEN, partagée — jamais une copie. **Le compte n'est pas
      // écrit ici, et c'est délibéré** : la version précédente disait « cinq
      // autres sites », mesuré onze au 2026-11-29, et un compte recopié d'un
      // cycle à l'autre vieillit sans que personne ne le remesure (relevé par
      // l'audit adversarial de #21029). `grep -rln withoutDeadShareLinks
      // src --include=*.ts | grep -v __tests__` le rend en une commande.
      const admittedReaderRows = await withoutDeadShareLinks(prisma, mentionReaderRows, new Date());
      // Le PLANCHER de ce lecteur, par conversation. `loadHistoryFloorsFor`
      // rend les planchers ALIGNÉS sur les lignes passées.
      const readerFloors = await loadHistoryFloorsFor(prisma, admittedReaderRows);
      const floorByConversation = new Map(
        admittedReaderRows.map((row, index) => [row.conversationId, readerFloors[index] ?? null] as const),
      );

      // FAIL-CLOSED, et c'est la polarité qui ferme aussi le bannissement : une
      // conversation dont le lecteur n'a AUCUNE ligne admise ne sert rien.
      // Lue dans l'autre sens, « pas de ligne » voudrait dire « rien ne
      // s'oppose », donc servirait PLUS — c'est exactement ce que cette porte
      // faisait.
      const admittedMentions = mentions.filter((mention) => {
        if (!floorByConversation.has(mention.message.conversationId)) return false;
        const floor = floorByConversation.get(mention.message.conversationId) ?? null;
        return floor === null || mention.message.createdAt >= floor;
      });

      const mentionReaderKeys = admittedReaderRows;
      // #18556 — une flamme consommée (ou un éphémère échu pour ce lecteur,
      // encore dans sa grâce) QUITTE la liste : une mention n'a de sens que
      // par son texte, et sa pierre tombale servirait encore l'existence du
      // message, son expéditeur et sa date.
      const mentionReaderPage = await keepAliveForReaderAcrossConversations(
        prisma,
        admittedMentions.map((mention) => mention.message),
        new Map(mentionReaderKeys.map((row) => [row.conversationId, row.id])),
        new Date(),
        { lapsed: 'drop' },
      );
      const aliveMentionRows = new Map(mentionReaderPage.alive.map((row) => [row.id, row]));
      const servableMentions = admittedMentions.filter((mention) => aliveMentionRows.has(mention.message.id));

      /**
       * La protection servie d'une mention : l'échéance de CE lecteur, puis
       * raccourcie par ce que la mention cite. `withInheritedExpiry` s'adresse
       * à une ligne qui porte son `id` — on le lui donne et on ne le réémet
       * pas, l'objet servi le posant déjà lui-même.
       */
      const servedProtection = (row: (typeof mentionRows)[number]) => {
        const { id: _addressedById, ...protection } = withInheritedExpiry(
          { id: row.id, ...mapMessageProtectionFields(row, mentionReaderPage.deadlines.get(row.id), mentionReaderPage.readsDeadline(row)) },
          mentionReaderPage.inherited,
        );
        return protection;
      };

      return sendSuccess(reply, servableMentions.map(mention => ({
        id: mention.id,
        messageId: mention.messageId,
        mentionedAt: mention.mentionedAt,
        message: {
          id: mention.message.id,
          // La ligne SERVIE par la coupure, jamais la ligne d'origine.
          content: (aliveMentionRows.get(mention.message.id) ?? mention.message).content,
          conversationId: mention.message.conversationId,
          senderId: mention.message.senderId,
          createdAt: mention.message.createdAt,
          // #16558 — les drapeaux que le client lit pour VOILER la bulle et
          // refuser son transfert. #16583 — et depuis que les échéances du
          // lecteur sont résolues ci-dessus, l'`expiresAt` servi est LE SIEN,
          // plus le `null` prudent d'alors ni la colonne interne. L'échéance
          // héritée d'une citation la raccourcit encore, jamais ne l'allonge.
          ...servedProtection(mention.message),
          sender: mention.message.sender ? {
            id: mention.message.sender.id,
            username: mention.message.sender.user?.username,
            displayName: mention.message.sender.displayName,
            avatar: mention.message.sender.avatar
          } : null,
          conversation: {
            id: mention.message.conversation.id,
            title: mention.message.conversation.title,
            type: mention.message.conversation.type
          }
        }
      })));
    } catch (error) {
      logError(fastify.log, 'Error getting user mentions', error);
      return sendInternalError(reply, 'Erreur lors de la récupération des mentions');
    }
  });
}
