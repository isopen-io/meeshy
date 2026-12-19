/**
 * Service de gestion des mentions d'utilisateurs
 *
 * Gère l'extraction, la résolution et la validation des mentions @username
 * dans les messages, ainsi que la suggestion d'utilisateurs pour l'autocomplete.
 */

import { PrismaClient, User } from '@meeshy/shared/prisma/client';
import { getCacheStore } from './CacheStore';
import { enhancedLogger } from '../utils/logger-enhanced';
import { parseMentions, MENTION_HANDLE_CHARS, NAME_BOUNDARY_LEFT, type MentionParticipant } from '@meeshy/shared/utils/mention-parser';
import type { MentionedUser } from '@meeshy/shared/types';
import { MAX_MENTIONS_PER_MESSAGE } from '../validation/mention-list.js';
import { MentionSuggestionFinder, type MentionSuggestion } from './mentions/mentionSuggestions';
import { conversationMentionScope, SALON_COMMUNITY_SELECT } from './mentions/mentionableScope';
// Importé de son module DÉFINISSANT, pas du barrel `messages-list-query` qui le
// ré-exporte : ce dernier tire `attachmentIncludes`, donc `Prisma.validator`, ce
// qui casse au CHARGEMENT toute suite dont le double de `@meeshy/shared/prisma/client`
// est partiel. Le site unique de la règle est ici ; le barrel n'en est qu'un relais.
import { MESSAGE_PROTECTION_SELECT } from '../routes/conversations/messageProtectionProjection';
import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control';
import { USABLE_ACCOUNT_WHERE } from './relations/usableAccount';
import { getBlockedUserIdsAmong } from '../utils/blocking';
import { undiscoverableAmong } from './profile-discoverability';
// Le prédicat PUR vit dans un module FEUILLE, et il est ré-exporté ici pour
// ses importeurs historiques — voir `messaging/pendingMessageRequests.ts`
// pour la raison, qui est un défaut mesuré, pas un goût d'architecture.
export { pendingRequestUserIds } from './messaging/pendingMessageRequests';

// Logger dédié pour MentionService
const logger = enhancedLogger.child({ module: 'MentionService' });

export type { MentionSuggestion } from './mentions/mentionSuggestions';

export interface MentionValidationResult {
  isValid: boolean;
  validUserIds: string[];
  invalidUsernames: string[];
  errors: string[];
}

export class MentionService {
  // Regex pour détecter les mentions @username (lettres, chiffres, underscore, tiret).
  // Charset aligné sur MENTION_HANDLE_CHARS (SSOT) et la validation username /^[a-zA-Z0-9_-]+$/ :
  // `\w` seul tronquait `@marie-claire` en `marie`.
  // Frontière gauche `NAME_BOUNDARY_LEFT` (SSOT `parseMentions`) : un `@` collé après un mot
  // appartient à une adresse e-mail (`john@example.com`) et ne doit PAS être extrait comme
  // mention — sinon `@example` déclenche une fausse notification. Flag `u` requis (classes `\p{...}`).
  private readonly MENTION_REGEX = new RegExp(`${NAME_BOUNDARY_LEFT}@([${MENTION_HANDLE_CHARS}]+)`, 'gu');

  // Regex stricte pour valider les usernames (alphanumeric + underscore + tiret, 1-30 caractères),
  // appliquée après lowercase — parité avec le charset username.
  private readonly USERNAME_VALIDATION_REGEX = /^[a-z0-9_-]{1,30}$/;

  // Le plafond de mentions par message vivait ici, en champ privé. Il vit
  // désormais dans `validation/mention-list.ts` (importé ci-dessus) : il borne
  // AUSSI la liste EXPLICITE du compositeur, l'autre source de la même donnée,
  // et deux déclarations se périmeraient séparément.

  // Limite maximale de longueur de contenu à traiter (10KB)
  private readonly MAX_CONTENT_LENGTH = 10000;

  private readonly suggestions: MentionSuggestionFinder;

  constructor(
    private readonly prisma: PrismaClient,
  ) {
    const cache = getCacheStore();
    this.suggestions = new MentionSuggestionFinder(prisma, cache);

    logger.info(`[MentionService] Cache initialized (available: ${cache.isAvailable()})`);
  }

  /**
   * Invalide le cache pour une conversation (appelé quand les membres changent)
   */
  async invalidateCacheForConversation(conversationId: string): Promise<void> {
    await this.suggestions.invalidateConversation(conversationId);
  }

  /**
   * Valide qu'un username respecte le format requis
   * @param username - Username à valider (sans @)
   * @returns true si valide, false sinon
   */
  private isValidUsername(username: string): boolean {
    return this.USERNAME_VALIDATION_REGEX.test(username);
  }

  /**
   * Extrait tous les usernames mentionnés (@username) d'un contenu de message
   * SÉCURITÉ: Filtre les mentions invalides et limite le nombre total
   *
   * @param content - Le contenu du message
   * @returns Array des usernames uniques ET VALIDES (sans le @)
   */
  extractMentions(content: string): string[] {
    // Protection: contenu vide ou trop long
    if (!content || content.length > this.MAX_CONTENT_LENGTH) {
      logger.warn(`[MentionService] Content too long or empty: ${content?.length || 0} bytes`);
      return [];
    }

    const mentions = new Set<string>();
    const matches = content.matchAll(this.MENTION_REGEX);

    for (const match of matches) {
      if (match[1]) {
        const username = match[1].toLowerCase(); // Normaliser en minuscules

        // SÉCURITÉ: Valider le format du username
        if (!this.isValidUsername(username)) {
          logger.warn(`[MentionService] Invalid username format ignored: @${username}`);
          continue; // Ignorer silencieusement les mentions invalides
        }

        mentions.add(username);

        // SÉCURITÉ: Limiter le nombre de mentions
        if (mentions.size >= MAX_MENTIONS_PER_MESSAGE) {
          logger.warn(`[MentionService] Max mentions limit reached (${MAX_MENTIONS_PER_MESSAGE}), truncating`);
          break;
        }
      }
    }

    if (mentions.size > 0) {
      logger.info(`[MentionService] Extracted ${mentions.size} valid mention(s)`);
    }

    return Array.from(mentions);
  }

  /**
   * Extrait les mentions avec connaissance des participants.
   * Supporte @DisplayName (avec espaces) et @username.
   * @returns Liste de usernames (strings) résolus
   */
  extractMentionsWithParticipants(
    content: string,
    participants: MentionParticipant[]
  ): string[] {
    if (!content || content.length > this.MAX_CONTENT_LENGTH) return [];

    const results = parseMentions(content, participants);

    const usernames: string[] = [];
    const seen = new Set<string>();

    for (const result of results) {
      if (result.startsWith('@')) {
        // Handle brut non résolu → extraire le username sans @ et valider
        const raw = result.replace(/^@/, '').toLowerCase();
        if (this.isValidUsername(raw) && !seen.has(raw)) {
          usernames.push(raw);
          seen.add(raw);
        }
      } else {
        // userId résolu → trouver le username correspondant
        const p = participants.find((x) => x.userId === result);
        if (p && !seen.has(p.username)) {
          usernames.push(p.username);
          seen.add(p.username);
        }
      }

      if (usernames.length >= MAX_MENTIONS_PER_MESSAGE) break;
    }

    return usernames;
  }

  /**
   * Résout les usernames en utilisateurs réels
   * @param usernames - Liste des usernames à résoudre
   * @returns Map des usernames vers les utilisateurs trouvés
   */
  async resolveUsernames(usernames: string[]): Promise<Map<string, User>> {
    if (usernames.length === 0) return new Map();

    // Règle unique écriture/lecture : `deletedAt` exclut, `isActive` n'exclut
    // pas. Un compte supprimé n'est pas référençable ; un compte inactif l'est
    // — c'est déjà le choix assumé de l'autocomplete, et quelqu'un qui apparaît
    // dans le sélecteur doit pouvoir être nommé. Sans le premier filtre,
    // l'écriture persistait des références que la lecture n'affichait jamais.
    //
    // `isSet: false` et non `null` : sous MongoDB, un compte jamais supprimé ne
    // porte pas la clé du tout, et `{ deletedAt: null }` ne le matcherait pas.
    //
    // Note: mode: 'insensitive' ne fonctionne PAS avec 'in' dans Prisma + MongoDB
    // On doit utiliser $or avec equals pour chaque username
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: { isSet: false },
        OR: usernames.map(username => ({
          username: {
            equals: username,
            mode: 'insensitive'
          }
        }))
      },
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        displayName: true,
        avatar: true
      }
    });

    logger.info('[MentionService] resolveUsernames:', {
      requestedUsernames: usernames,
      foundCount: users.length,
      foundUsernames: users.map(u => u.username)
    });

    const userMap = new Map<string, User>();
    users.forEach(user => {
      // Map avec le username normalisé pour correspondre à l'extraction
      userMap.set(user.username.toLowerCase(), user as User);
    });

    return userMap;
  }

  /**
   * Suggestions d'autocomplete dans une conversation — la portée est celle de
   * `mentionableScope`, partagée avec `validateMentionPermissions` (#7852).
   */
  async getUserSuggestionsForConversation(
    conversationId: string,
    currentUserId: string,
    query: string = ''
  ): Promise<MentionSuggestion[]> {
    return this.suggestions.forConversation(conversationId, currentUserId, query);
  }

  /**
   * Suggestions d'autocomplete sous un post : connaissances, intervenants,
   * contacts de tout cercle, puis l'annuaire (#14052, #14057).
   *
   * @throws Error('Post non trouvé ou accès refusé') si le post n'existe pas ou est supprimé
   */
  async getUserSuggestionsForPost(
    postId: string,
    currentUserId: string,
    query: string = ''
  ): Promise<MentionSuggestion[]> {
    return this.suggestions.forPost(postId, currentUserId, query);
  }

  /**
   * Valide les permissions de mention selon le type de conversation
   *
   * @param conversationId - ID de la conversation
   * @param mentionedUserIds - `User.id` des utilisateurs à mentionner
   * @param senderId - `User.id` de l'expéditeur — le MÊME espace que
   *   `mentionedUserIds`, puisque la règle des conversations directes les
   *   compare entre eux. `null` pour un expéditeur anonyme : il ne possède
   *   aucun `User.id`, donc ne peut être aucun des mentionnés.
   * @returns Résultat de validation avec les userIds valides et invalides
   */
  async validateMentionPermissions(
    conversationId: string,
    mentionedUserIds: string[],
    senderId: string | null
  ): Promise<MentionValidationResult> {
    if (mentionedUserIds.length === 0) {
      return {
        isValid: true,
        validUserIds: [],
        invalidUsernames: [],
        errors: []
      };
    }

    // Récupérer la conversation et ses membres
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        ...SALON_COMMUNITY_SELECT,
        participants: {
          // #14066 — une participation VIVANTE (active ET non bannie) : un banni
          // ne cite personne et ne se cite pas.
          where: PARTICIPATION_VIVANTE,
          select: { userId: true }
        }
      }
    });

    if (!conversation) {
      return {
        isValid: false,
        validUserIds: [],
        invalidUsernames: [],
        errors: ['Conversation non trouvée']
      };
    }

    const memberIds = conversation.participants.map(m => m.userId).filter(Boolean) as string[];

    // #14066 — un expéditeur inscrit qui n'est pas membre actif ne cite
    // personne, quelle que soit la portée. Un anonyme (`null`) n'a pas de
    // `User.id` : son appartenance se vérifie par son `Participant.id`, chez le
    // transport (`resolveMessageMentions`).
    if (senderId !== null && !memberIds.includes(senderId)) {
      return {
        isValid: false,
        validUserIds: [],
        invalidUsernames: [],
        errors: ['Seul un membre de la conversation peut mentionner']
      };
    }

    const validUserIds: string[] = [];
    const invalidUserIds: string[] = [];
    const errors: string[] = [];

    // Même portée que la recherche (`conversationMentionScope`, #24377) : une suggestion n'est
    // jamais refusée à l'envoi (#7852).
    switch (conversationMentionScope(conversation)) {
      case 'interlocutor':
        for (const userId of mentionedUserIds) {
          if (memberIds.includes(userId) && userId !== senderId) {
            validUserIds.push(userId);
          } else {
            invalidUserIds.push(userId);
          }
        }
        if (invalidUserIds.length > 0) {
          errors.push('Dans une conversation directe, vous ne pouvez mentionner que votre interlocuteur');
        }
        break;

      case 'members':
        for (const userId of mentionedUserIds) {
          if (memberIds.includes(userId)) {
            validUserIds.push(userId);
          } else {
            invalidUserIds.push(userId);
          }
        }
        if (invalidUserIds.length > 0) {
          errors.push('Vous ne pouvez mentionner que les membres de la conversation');
        }
        break;

      case 'directory': {
        const reachable = await this.reachableInDirectory(mentionedUserIds, memberIds, senderId);

        for (const userId of mentionedUserIds) {
          if (reachable.has(userId)) {
            validUserIds.push(userId);
          } else {
            invalidUserIds.push(userId);
          }
        }

        if (invalidUserIds.length > 0) {
          errors.push('Certains utilisateurs mentionnés n\'existent pas');
        }
        break;
      }

      default:
        errors.push('Type de conversation non reconnu');
        return {
          isValid: false,
          validUserIds: [],
          invalidUsernames: [],
          errors
        };
    }

    return {
      isValid: errors.length === 0,
      validUserIds,
      invalidUsernames: [], // Sera rempli par le service appelant si nécessaire
      errors
    };
  }

  /**
   * La portée annuaire, telle que la recherche la propose (#24602) : un compte
   * existant, sans relation de blocage avec l'expéditeur (deux sens), et
   * découvrable par lui (#8104) s'il n'est pas membre du salon — un membre est
   * proposé dans le contexte, caché ou non. Pas de filtre isActive/deletedAt :
   * la validation reste plus large que la recherche, jamais plus étroite. Le
   * refus ne distingue pas bloqué, caché et inexistant. Une lecture en échec
   * LÈVE : l'appelant s'abstient, aucune mention ne part.
   */
  private async reachableInDirectory(
    candidateIds: readonly string[],
    memberIds: readonly string[],
    senderId: string | null
  ): Promise<ReadonlySet<string>> {
    const ids = [...candidateIds];
    const [existing, blocked, hidden] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } }),
      senderId === null ? Promise.resolve(new Set<string>()) : getBlockedUserIdsAmong(this.prisma, senderId, ids),
      undiscoverableAmong(this.prisma, senderId ?? '', ids.filter(id => !memberIds.includes(id)))
    ]);
    return new Set(existing.map(u => u.id).filter(id => !blocked.has(id) && !hidden.has(id)));
  }

  /**
   * Crée les entrées de mention dans la base de données
   *
   * @param messageId - ID du message
   * @param mentionedUserIds - IDs des utilisateurs mentionnés
   */
  async createMentions(messageId: string, mentionedUserIds: string[]): Promise<void> {
    if (mentionedUserIds.length === 0) return;

    // Créer les mentions en parallèle pour de meilleures performances
    // MongoDB avec Prisma ne supporte pas skipDuplicates dans createMany
    await Promise.allSettled(
      mentionedUserIds.map(userId =>
        this.prisma.mention.create({
          data: {
            messageId,
            mentionedUserId: userId
          }
        }).catch((error: any) => {
          // Ignorer les erreurs de doublons (code P2002)
          if (error.code !== 'P2002') {
            logger.error(`Error creating mention for user ${userId}:`, error);
          }
        })
      )
    );
  }

  /**
   * Récupère les mentions pour un message donné
   *
   * @param messageId - ID du message
   * @returns Liste des utilisateurs mentionnés avec leurs informations
   */
  async getMentionsForMessage(messageId: string): Promise<User[]> {
    const mentions = await this.prisma.mention.findMany({
      where: { messageId },
      include: {
        mentionedUser: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            displayName: true,
            avatar: true
          }
        }
      }
    });

    return mentions.map(m => m.mentionedUser).filter(Boolean) as User[];
  }

  /**
   * Récupère les mentions récentes pour un utilisateur.
   *
   * L'admission est celle de `GET /mentions/messages/:messageId`, la route
   * soeur du même fichier : le message ne doit pas avoir été retiré, et
   * l'appelant doit être un participant TOUJOURS actif de sa conversation.
   *
   * La garde vit ici plutôt que dans la route parce que la ligne `Mention`
   * n'est atteignable QUE par cette fonction — c'est le seul endroit qu'un
   * futur lecteur ne peut pas oublier. Sans elle, l'inbox était le seul chemin
   * du gateway qui rendait `Message.content` sans vérifier `deletedAt` :
   *
   *  - un message RAPPELÉ par son auteur disparaissait de la conversation pour
   *    tout le monde (`MESSAGE_DELETED` diffusé, `translations` vidées) mais
   *    restait lisible en clair, avec son auteur et le titre de la
   *    conversation, dans l'inbox de chaque personne qu'il nommait —
   *    définitivement : aucun écrivain ne supprime jamais la ligne `Mention`
   *    (l'unique `mention.deleteMany` du dépôt est la réconciliation
   *    d'édition), et le `onDelete: Cascade` du schéma ne se déclenche que sur
   *    une suppression PHYSIQUE, que le retrait doux ne fait jamais ;
   *  - une personne retirée d'un groupe continuait d'y lire une entrée dont le
   *    titre de conversation est relu LIVE à chaque appel.
   *
   * Filtrage à la LECTURE, et non purge des lignes au retrait du message : il
   * couvre du même coup les lignes déjà en base (aucun script de réparation) et
   * le cas appartenance, qu'aucun nettoyage à l'écriture ne pourrait voir.
   *
   * @param userId - ID de l'utilisateur
   * @param limit - Nombre maximum de mentions à retourner
   * @returns Liste des mentions récentes
   */
  async getRecentMentionsForUser(userId: string, limit: number = 50) {
    const mentions = await this.prisma.mention.findMany({
      where: {
        mentionedUserId: userId,
        message: {
          deletedAt: null,
          conversation: {
            participants: {
              // #20969 — la LOI, pas `isActive` nu : un banni-mais-actif lisait
              // ici le texte intégral de chaque message qui le nomme, alors
              // qu'il est exclu de `conversation:<id>`, du REST et des trois
              // éventails (#20100). La route pose en plus le PLANCHER et le
              // LIEN sur sa lecture de lecteur ; cette clause-ci ferme le
              // bannissement À LA SOURCE, et les deux ne se subsument pas —
              // celle-là borne les LIGNES lues, celle-ci ce que la page SERT.
              some: { ...PARTICIPATION_VIVANTE, userId }
            }
          }
        }
      },
      include: {
        message: {
          select: {
            id: true,
            content: true,
            conversationId: true,
            senderId: true,
            createdAt: true,
            // #16583 — la coupure de CITATION (#8630) remonte la chaîne par
            // `replyToId` : sans lui, une mention qui RÉPOND à un éphémère mort
            // pour ce lecteur survit à ce qu'elle cite.
            replyToId: true,
            // #16558 — cette lecture alimente `GET /mentions/me`, qui SERT
            // `Message.content` : elle doit donc le bloc de protection, source
            // UNIQUE du `select` et de la projection servie (#4885 critère 4,
            // énoncé par `messageProtectionProjection.ts`). Sans lui, un message
            // à vue unique ou flouté arrivait en clair au mentionné, sans un seul
            // drapeau — et la garde cliente lit `isViewOnce`.
            ...MESSAGE_PROTECTION_SELECT,
            sender: {
              select: {
                id: true,
                userId: true,
                displayName: true,
                avatar: true,
                user: {
                  select: {
                    username: true
                  }
                }
              }
            },
            conversation: {
              select: {
                id: true,
                title: true,
                type: true
              }
            }
          }
        }
      },
      orderBy: {
        mentionedAt: 'desc'
      },
      take: limit
    });

    return mentions;
  }

  /**
   * Crée les entrées CommentMention dans la base de données
   *
   * @param commentId - ID du commentaire
   * @param mentionedUserIds - IDs des utilisateurs mentionnés
   */
  async createCommentMentions(commentId: string, mentionedUserIds: string[]): Promise<void> {
    if (mentionedUserIds.length === 0) return;

    await Promise.allSettled(
      mentionedUserIds.map(userId =>
        this.prisma.commentMention.create({
          data: {
            commentId,
            mentionedUserId: userId,
          },
        }).catch((error: any) => {
          if (error.code !== 'P2002') {
            logger.error(`Error creating comment mention for user ${userId}:`, error);
          }
        })
      )
    );
  }

  /**
   * Crée les entrées PostMention dans la base de données.
   * Idempotent: les doublons (P2002) sont ignorés silencieusement.
   *
   * @param postId - ID du post
   * @param mentionedUserIds - IDs des utilisateurs mentionnés
   */
  /**
   * `display` dit comment la référence se MONTRE — dans le texte, en badge sur
   * le canevas, en note sous le contenu, ou nulle part. Optionnel et défaillant
   * vers `INLINE` : c'était la seule voie avant que le canal déclaré existe, et
   * les appelants d'alors ne passent rien.
   */
  async createPostMentions(
    postId: string,
    mentionedUserIds: string[],
    display: 'INLINE' | 'PINNED' | 'NOTE' | 'SILENT' = 'INLINE'
  ): Promise<void> {
    if (mentionedUserIds.length === 0) return;

    await Promise.allSettled(
      mentionedUserIds.map(userId =>
        this.prisma.postMention.create({
          data: {
            postId,
            mentionedUserId: userId,
            display,
          },
        }).catch((error: any) => {
          if (error.code !== 'P2002') {
            logger.error(`Error creating post mention for user ${userId}:`, error);
          }
        })
      )
    );
  }

  /**
   * Vérifie si un utilisateur peut être mentionné dans une conversation
   *
   * @param conversationId - ID de la conversation
   * @param userId - ID de l'utilisateur à mentionner
   * @returns true si l'utilisateur peut être mentionné
   */
  async canMentionUser(conversationId: string, userId: string): Promise<boolean> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { type: true, ...SALON_COMMUNITY_SELECT }
    });

    if (!conversation) return false;

    if (conversationMentionScope(conversation) === 'directory') {
      // Un compte VIVANT seulement, et par la loi NOMMÉE : composé à la main
      // (`deletedAt: null`), ce filtre n'appariait AUCUN compte, la colonne
      // n'étant écrite par aucune création (#19799). La loi y ajoute en plus
      // `deactivatedAt`, que `isAddableUser` lit déjà : un compte désactivé ne se
      // mentionne pas.
      //
      // **Aucun symptôme de production n'a été observé, et il ne pouvait pas
      // l'être : `canMentionUser` n'a AUCUN appelant de production** (mesuré le
      // 2026-11-19 — ses seules occurrences du dépôt sont sa définition et ses
      // témoins). Ce qui est réparé ici est donc une FORME, pas une panne : une
      // forme morte est un patron qui se recopie (règle du dépôt sur
      // `messageResponseSchema`), et c'est à ce titre qu'elle est corrigée. Le
      // sort de la méthode elle-même — la rendre vivante ou la retirer — est
      // #19814.
      const user = await this.prisma.user.findUnique({
        where: { id: userId, ...USABLE_ACCOUNT_WHERE },
        select: { id: true }
      });
      return !!user;
    }

    // Pour les autres types, vérifier l'appartenance à la conversation
    const member = await this.prisma.participant.findFirst({
      where: {
        conversationId,
        userId,
        isActive: true
      }
    });

    return !!member;
  }
}

/**
 * Résout les @username trouvés dans un ou plusieurs contenus texte
 * en utilisateurs avec displayName, avatar, userId.
 *
 * Batch-query unique sur la collection User — performant pour les listes.
 * Retourne un tableau dédupliqué de MentionedUser.
 *
 * `scope.validated` borne la résolution aux pseudos que la validation a RETENUS
 * (`Message.validatedMentions`) : sans lui, taper « @pseudo » servait id, nom
 * et avatar de tout compte actif, caché ou en relation de blocage compris —
 * un oracle d'existence et de nom (#24656). Les messages passent leur liste ;
 * les commentaires de publication n'en ont pas encore (#24762).
 */
/**
 * Ce que `resolveMentionedUsers` a le droit de décrire. Obligatoire : un appelant
 * qui l'oublierait rouvrirait l'oracle sans qu'aucun témoin ne rougisse.
 * `UNVALIDATED_POST_TEXT` est la dette nommée des commentaires (#24762).
 */
export type MentionedUsersScope =
  | { readonly validated: readonly string[] }
  | { readonly unvalidatedText: 'comments-24762' };

export const UNVALIDATED_POST_TEXT: MentionedUsersScope = { unvalidatedText: 'comments-24762' };

export async function resolveMentionedUsers(
  prisma: PrismaClient,
  contents: readonly string[],
  scope: MentionedUsersScope
): Promise<MentionedUser[]> {
  const usernames = new Set<string>();
  // Charset aligné sur MENTION_HANDLE_CHARS (SSOT) : inclut le tiret, sinon `@marie-claire`
  // était résolu comme `marie` et l'utilisateur à tiret ne remontait jamais.
  // Frontière gauche `NAME_BOUNDARY_LEFT` (SSOT `parseMentions`, flag `u` requis) : un `@`
  // collé après un caractère de nom appartient à une adresse e-mail (`john@example.com`) et
  // ne doit PAS être extrait — sinon un tiers nommé `example` est faussement mentionné/notifié.
  const mentionRegex = new RegExp(`${NAME_BOUNDARY_LEFT}@([${MENTION_HANDLE_CHARS}]{1,30})`, 'gu');

  for (const content of contents) {
    if (!content) continue;
    for (const match of content.matchAll(mentionRegex)) {
      if (match[1]) usernames.add(match[1].toLowerCase());
    }
  }

  const allowed = 'validated' in scope
    ? new Set(scope.validated.map((username) => username.toLowerCase()))
    : null;
  const handles = allowed === null ? [...usernames] : [...usernames].filter((username) => allowed.has(username));

  if (handles.length === 0) return [];

  // MongoDB ignores `mode: 'insensitive'` when combined with `in` (see the note
  // in `MentionService.resolveUsernames`), so an `in` list matches case-SENSITIVELY.
  // Parsed handles are lowercased above while stored usernames preserve case
  // (e.g. `Alice_B`), so an `in` query silently dropped every mixed-case mention.
  // Use OR + case-insensitive `equals`, one clause per handle — the pattern that
  // actually resolves case-insensitively on Prisma + MongoDB.
  const users = await prisma.user.findMany({
    where: {
      OR: handles.map((username) => ({
        username: { equals: username, mode: 'insensitive' as const }
      })),
      isActive: true
    },
    select: { id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true }
  });

  return users.map((u) => {
    const displayName = u.displayName ?? ([u.firstName, u.lastName].filter(Boolean).join(' ') || null);
    return {
      userId: u.id,
      username: u.username,
      displayName,
      avatar: u.avatar
    };
  });
}

/**
 * Résout une liste de @username (déjà extraits/validés) en identifiants
 * utilisateur. Source de vérité unique pour la résolution username→id de la
 * couche temps réel (socket handlers, pipeline de mention agent).
 *
 * Ne filtre PAS sur `isActive`/`deletedAt` — parité avec
 * {@link MentionService.resolveUsernames}, pour cohérence avec l'autocomplete
 * (un utilisateur mentionnable via l'autocomplete doit rester résoluble).
 *
 * MongoDB ignore `mode: 'insensitive'` combiné à `in` (cf. la note dans
 * {@link MentionService.resolveUsernames}), donc un `in` matche de façon
 * SENSIBLE À LA CASSE. Les handles parsés sont lowercased alors que les
 * usernames stockés préservent la casse (`normalizeUsername` ne lowercase
 * jamais, ex. `Alice_B`), si bien qu'un `in` droppait silencieusement toute
 * mention mixed-case — mention perdue, notification jamais émise. On utilise
 * OR + `equals` insensible, une clause par handle — le pattern qui résout
 * réellement de façon insensible à la casse sur Prisma + MongoDB.
 */
export async function resolveUsernamesToIds(
  prisma: PrismaClient,
  usernames: readonly string[]
): Promise<string[]> {
  if (usernames.length === 0) return [];
  const users = await prisma.user.findMany({
    where: {
      OR: usernames.map((username) => ({
        username: { equals: username, mode: 'insensitive' as const }
      }))
    },
    select: { id: true }
  });
  return users.map((u) => u.id);
}

/**
 * #14107 (audit M4) — les mentionnés qui reçoivent `mention:created` (avec le
 * contenu en clair) : sans le destinataire d'une DEMANDE de message en attente
 * dans CETTE conversation — il la découvre dans sa boîte, comme le veut
 * l'éventail des notifications (`messageNotificationFanOut`, même prédicat :
 * `messageRequestAt` posé). Une lecture qui échoue n'émet rien (fail-closed).
 */
export async function withoutPendingMessageRequests(
  prisma: PrismaClient,
  conversationId: string,
  userIds: readonly string[]
): Promise<string[]> {
  if (!userIds || userIds.length === 0) return [];
  try {
    const pending = await prisma.participant.findMany({
      where: { conversationId, userId: { in: [...userIds] }, messageRequestAt: { not: null } },
      select: { userId: true }
    });
    const silenced = new Set(pending.map((row) => row.userId));
    return userIds.filter((id) => !silenced.has(id));
  } catch {
    return [];
  }
}
