import { PrismaClient } from '@meeshy/shared/prisma/client';
import { ensureIndexesByCommand, ensureSocialEventIndexesByCommand, type IndexSpec } from './social/socialEventIndexes';
import { ensureMessageDedupIndexes as ensureMessageDedupIndexesByCommand } from './messaging/messageDedupIndex';
import { AuthService } from './AuthService';
import { CASELESS } from '../utils/account-lookup';
import { UserRoleEnum } from '@meeshy/shared/types';
import type { MemberRoleType } from '@meeshy/shared/types/role-types';
import { generateCompactConversationIdentifier } from '@meeshy/shared/utils/conversation-helpers';
import { enhancedLogger } from '../utils/logger-enhanced';
import { ensureGlobalConversationMembership } from './conversations/ensureGlobalConversationMembership';
import { getJwtSecret, requireStrongSecret } from '../utils/secrets';
import { PASSWORD_MIN_LENGTH } from '@meeshy/shared/utils/validation-primitives';
import { UserAuditAction } from '@meeshy/shared/types';
import { maySeedEmailVerification, seedAccountEmail, seedAccounts, type SeedAccount } from './seed-accounts';
import { ensureWorldConversation } from './world/worldConversation';
import { ensureOfficialAgentAccount } from './official-agent/seed';
import { isWorldSeedEnabled, worldReservedIdentitiesFromEnv } from './world/worldReservedMembers';

/**
 * Les trois comptes de bootstrap (#3623) — `bigboss123`/`admin123` étaient un
 * défaut public COMMITTÉ, utilisable par quiconque lit le dépôt. Même garde
 * que `getJwtSecret()` : refus au boot en production/staging sans l'env var
 * dédiée, tolérance avec avertissement en dev/test.
 */
const requireSeedPassword = (envVar: string, insecureDefault: string): string =>
  requireStrongSecret({ envVar, insecureDefault, minLength: PASSWORD_MIN_LENGTH });

// Logger dédié pour InitService
const logger = enhancedLogger.child({ module: 'InitService' });

/**
 * Le rôle DANS LE SALON GLOBAL réservé aux trois comptes de bootstrap —
 * `meeshy` (créateur), `admin` (administrateur), tout le reste (membre
 * ordinaire, y compris `atabeth`). Distinct du rôle PLATEFORME
 * (`User.role`, BIGBOSS/ADMIN/…) : un compte peut être BIGBOSS globalement
 * sans être `creator` de CE salon précis si un jour le seed change de nom.
 */
export function reservedGlobalMemberRole(username: string): MemberRoleType {
  if (username === 'meeshy') return 'creator';
  if (username === 'admin') return 'admin';
  return 'member';
}

export class InitService {
  private prisma: PrismaClient;
  private authService: AuthService;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
    this.authService = new AuthService(prisma, getJwtSecret());
  }

  /**
   * Initialise la base de données avec les données par défaut
   */
  async initializeDatabase(): Promise<void> {
    const forceReset = process.env.FORCE_DB_RESET === 'true';
    const isProduction = process.env.NODE_ENV === 'production';

    // GARDE-FOU CRITIQUE: Empêcher FORCE_DB_RESET=true en production
    if (forceReset && isProduction) {
      const errorMessage = '🚨 ERREUR CRITIQUE: FORCE_DB_RESET=true détecté en PRODUCTION! Ceci supprimerait TOUTES les données!';
      logger.error(`[INIT] ${errorMessage}`);
      logger.error('[INIT] 🛡️ Protection activée: Réinitialisation bloquée pour protéger les données de production');
      logger.error('[INIT] 💡 Si vous devez vraiment réinitialiser en production, contactez un administrateur');
      throw new Error('FORCE_DB_RESET=true est interdit en production pour protéger les données');
    }

    if (forceReset) {
      await this.resetDatabase();
    } else {
    }

    try {
      // 1. Créer la conversation globale "meeshy"
      await this.createGlobalConversation();

      // 2. Créer les utilisateurs par défaut
      await this.createDefaultUsers();

      // 3. Créer l'utilisateur André Tabeth
      await this.createAndreTabethUser();

      // 4. Créer les conversations supplémentaires
      await this.createAdditionalConversations();

      // 5. S'assurer que tous les utilisateurs sont membres de la conversation meeshy
      await this.ensureAllUsersInMeeshyConversation();

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de l\'initialisation:', error);
      logger.error('[INIT] 💡 Détails de l\'erreur:', error.message);

      // En mode développement, on ne fait pas échouer le serveur
      if (process.env.NODE_ENV === 'development') {
        return;
      }

      throw error;
    }
  }

  /**
   * Crée la conversation globale "meeshy"
   */
  private async createGlobalConversation(): Promise<void> {

    try {
      let existingConversation = await this.prisma.conversation.findFirst({
        where: { identifier: 'meeshy' }
      });

      if (existingConversation) {
        return;
      }


      await this.prisma.conversation.create({
        data: {
          identifier: 'meeshy',
          title: 'Meeshy Global',
          description: 'Conversation globale de la communauté Meeshy',
          type: 'global',
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      });

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la création de la conversation globale', error);
      throw error;
    }
  }

  /**
   * Crée les utilisateurs par défaut
   */
  private async createDefaultUsers(): Promise<void> {

    try {
      // 1. Créer l'utilisateur Bigboss (Meeshy Sama)
      await this.createBigbossUser();

      // 2. Créer l'utilisateur Admin Manager
      await this.createAdminUser();

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la création des utilisateurs par défaut', error);
      throw error;
    }
  }

  /**
   * Crée l'utilisateur Bigboss (Meeshy Sama) - Partiellement configurable
   */
  private async createBigbossUser(): Promise<void> {
    // Utilisateur fixe avec certains champs configurables
    const username = 'meeshy'; // FIXE
    const password = requireSeedPassword('MEESHY_PASSWORD', 'bigboss123'); // CONFIGURABLE
    const firstName = 'Meeshy'; // FIXE
    const lastName = 'Sama'; // FIXE
    const email = seedAccountEmail('meeshy'); // CONFIGURABLE (`seed-accounts.ts`)
    const systemLanguage = process.env.MEESHY_SYSTEM_LANGUAGE || 'en'; // CONFIGURABLE
    const regionalLanguage = process.env.MEESHY_REGIONAL_LANGUAGE || 'fr'; // CONFIGURABLE
    const customDestinationLanguage = process.env.MEESHY_CUSTOM_DESTINATION_LANGUAGE || 'pt'; // CONFIGURABLE


    try {
      const existingUser = await this.prisma.user.findFirst({
        where: { username }
      });

      if (existingUser) {
        return;
      }


      // Créer l'utilisateur via l'API de création de compte
      const userData = {
        username,
        password,
        firstName,
        lastName,
        email,
        systemLanguage,
        regionalLanguage,
        customDestinationLanguage
      };

      const result = await this.authService.register(userData);

      if (!result || !result.user) {
        throw new Error('Échec de la création de l\'utilisateur Bigboss');
      }

      const user = result.user;

      // Mettre à jour le rôle vers BIGBOSS (fixe). La vérification d'e-mail du
      // seed n'est PAS posée ici : `ensureSeedAccountsVerified()` la pose à
      // CHAQUE boot, hors de la porte `shouldInitialize()` (#6581).
      await this.prisma.user.update({
        where: { id: user.id },
        data: { role: UserRoleEnum.BIGBOSS }
      });

      // Ajouter l'utilisateur comme CREATOR de la conversation meeshy —
      // `ensureGlobalConversationMembership` (#3876) est la SOURCE UNIQUE de
      // cet ajout. Trouvé pendant ce lot : `register()` ci-dessus a DÉJÀ
      // rejoint le salon global en `member` (rôle par défaut) puisque
      // `createGlobalConversation()` s'exécute avant ce point — un second
      // `participant.create` direct pour la MÊME paire
      // `(conversationId, userId)` violait l'index unique et laissait BIGBOSS
      // coincé à `member`. La fonction partagée MET À NIVEAU une
      // participation déjà existante quand un rôle explicite est demandé.
      await ensureGlobalConversationMembership(
        { prisma: this.prisma },
        { userId: user.id, displayName: user.displayName || user.username, role: 'creator' }
      );

    } catch (error) {
      logger.error(`[INIT] ❌ Erreur lors de la création de l'utilisateur Bigboss "${username}":`, error);
      throw error;
    }
  }

  /**
   * Crée l'utilisateur Admin Manager - Partiellement configurable
   */
  private async createAdminUser(): Promise<void> {
    // Utilisateur fixe avec certains champs configurables
    const username = 'admin'; // FIXE
    const password = requireSeedPassword('ADMIN_PASSWORD', 'admin123'); // CONFIGURABLE
    const firstName = 'Admin'; // FIXE
    const lastName = 'Manager'; // FIXE
    const email = seedAccountEmail('admin'); // CONFIGURABLE (`seed-accounts.ts`)
    const systemLanguage = process.env.ADMIN_SYSTEM_LANGUAGE || 'en'; // CONFIGURABLE - Default: English
    const regionalLanguage = process.env.ADMIN_REGIONAL_LANGUAGE || 'fr'; // CONFIGURABLE - Default: French
    const customDestinationLanguage = process.env.ADMIN_CUSTOM_DESTINATION_LANGUAGE || 'es'; // CONFIGURABLE - Default: Spanish


    try {
      const existingUser = await this.prisma.user.findFirst({
        where: { username }
      });

      if (existingUser) {

        // Mettre à jour le rôle vers ADMIN et les langues configurables
        await this.prisma.user.update({
          where: { id: existingUser.id },
          data: {
            role: UserRoleEnum.ADMIN,
            systemLanguage,
            regionalLanguage,
            customDestinationLanguage
          }
        });

      } else {

        // Créer l'utilisateur via l'API de création de compte
        const userData = {
          username,
          password,
          firstName,
          lastName,
          email,
          systemLanguage,
          regionalLanguage,
          customDestinationLanguage
        };

        const result = await this.authService.register(userData);

        if (!result || !result.user) {
          throw new Error('Échec de la création de l\'utilisateur Admin');
        }

        // Mettre à jour le rôle vers ADMIN (fixe) — cf. `ensureSeedAccountsVerified()`
        // pour la vérification d'e-mail du seed (#6581).
        await this.prisma.user.update({
          where: { id: result.user.id },
          data: { role: UserRoleEnum.ADMIN }
        });
      }

      // Ajouter l'utilisateur à la conversation globale meeshy
      const userId = existingUser ? existingUser.id : (await this.prisma.user.findFirst({ where: { username } }))!.id;
      await ensureGlobalConversationMembership(
        { prisma: this.prisma },
        { userId, displayName: username, role: reservedGlobalMemberRole(username) }
      );

    } catch (error) {
      logger.error(`[INIT] ❌ Erreur lors de la configuration de l'utilisateur Admin "${username}":`, error);
      throw error;
    }
  }

  /**
   * Garantit l'existence d'un index MongoDB `2dsphere` sur `Post.geoPoint`
   * (recherche de posts/reels/stories/status par proximité géographique).
   * Prisma ne sait pas déclarer ce type d'index sur MongoDB — `$runCommandRaw`
   * est le seul chemin, au même titre que les autres commandes brutes de ce
   * service (`resetDatabase`) et de `PostTranslationService`/`NotificationService`.
   * `createIndexes` est nativement idempotent côté MongoDB : rejouer la même
   * spec sur un index déjà existant réussit sans erreur (pas de code à
   * ignorer ici) — toute erreur qui remonte est donc réelle : `bootstrapDatabase`
   * la nomme au journal et poursuit les étapes suivantes (#26452).
   *
   * Invariant de CHAQUE boot, pas du premier : `server.ts` l'appelle AVANT la
   * porte `shouldInitialize()`, base vide ou non. Il vivait dans
   * `initializeDatabase()`, que cette porte ne laisse passer que sur une base
   * VIDE — une base déjà peuplée ne recevait donc jamais l'index, et
   * `/posts/nearby` rendait 500 en production (`$geoNear requires a 2d or
   * 2dsphere index`, 2026-08-25) alors que le commentaire ci-dessus disait
   * « à chaque boot ».
   */
  async ensurePostGeoIndex(): Promise<void> {
    await this.ensureBootIndexes('géospatial Post.geoPoint', [
      { collection: 'Post', name: 'Post_geoPoint_2dsphere', key: { geoPoint: '2dsphere' } },
    ]);
  }

  /**
   * Un index déjà posé sous un autre nom est un index posé ; un VRAI conflit
   * d'options est signalé et laissé en place ; toute autre erreur remonte
   * (`ensureIndexesByCommand`).
   */
  private async ensureBootIndexes(label: string, specs: readonly IndexSpec[]): Promise<void> {
    try {
      const outcomes = Object.entries(await ensureIndexesByCommand(this.prisma, specs));
      const conflicts = outcomes.flatMap(([name, probe]) => probe.outcome === 'conflict' ? [`${name} (${probe.reason})`] : []);
      if (conflicts.length > 0) logger.error(`[INIT] ❌ Index ${label} en CONFLIT, laissé en place : ${conflicts.join(', ')}`);
    } catch (error) {
      logger.error(`[INIT] ❌ Index ${label} non posé`, error);
      throw error;
    }
  }

  /**
   * Garantit les deux index composés de `FriendRequest` (#4162).
   *
   * La collection n'en portait AUCUN — ni `senderId`, ni `receiverId`, ni
   * `status`. Les trois listings de demandes d'amitié, appelés à chaque
   * ouverture de l'écran contacts sur iOS comme sur le web, étaient des
   * balayages complets.
   *
   * Le `schema.prisma` les déclare, et cela ne suffit PAS : sur le connecteur
   * MongoDB, une déclaration d'index ne devient réelle qu'au `prisma db push`,
   * que le déploiement n'exécute pas. Un index déclaré et jamais créé se lit
   * pourtant comme un index posé — c'est exactement la forme du piège que
   * `ensurePostGeoIndex` a payé, et pour lequel `/posts/nearby` rendait 500
   * en production.
   *
   * Invariant de CHAQUE boot, jamais derrière `shouldInitialize()` : cette
   * porte ne s'ouvre que sur une base VIDE, et un rattrapage d'index s'applique
   * par définition à une base qui contient déjà des données.
   *
   * `createIndexes` est nativement idempotent : rejouer la même spec sur un
   * index existant réussit sans erreur.
   */
  async ensureFriendRequestIndexes(): Promise<void> {
    await this.ensureBootIndexes('FriendRequest', [
      { collection: 'FriendRequest', name: 'FriendRequest_receiver_status_createdAt', key: { receiverId: 1, status: 1, createdAt: -1 } },
      { collection: 'FriendRequest', name: 'FriendRequest_sender_status_createdAt', key: { senderId: 1, status: 1, createdAt: -1 } },
    ]);
  }

  /**
   * Garantit l'index de DELTA de `UserContact` (#4163).
   *
   * Même raison que ses voisins : sur le connecteur MongoDB, une déclaration
   * `@@index` du `schema.prisma` ne devient réelle qu'au `prisma db push`, que
   * le déploiement n'exécute pas. Sans cet index, `?updatedSince=` balaie tout
   * le carnet du propriétaire — exactement ce que le delta évite de
   * retélécharger.
   */
  async ensureContactDeltaIndex(): Promise<void> {
    await this.ensureBootIndexes('delta UserContact', [
      { collection: 'UserContact', name: 'UserContact_owner_updatedAt', key: { ownerId: 1, updatedAt: 1 } },
    ]);
  }

  /**
   * Un compte se cherche par son nom ou son adresse sans tenir compte de la casse (`utils/account-lookup.ts`) : l'index
   * unique de Prisma, sensible à la casse, ne sert pas cette lecture. Sans ceux-ci elle reste juste, et lit tout.
   */
  async ensureAccountLookupIndexes(): Promise<void> {
    await this.ensureBootIndexes('recherche de compte', [
      { collection: 'User', name: 'User_username_ci', key: { username: 1 }, collation: CASELESS },
      { collection: 'User', name: 'User_email_ci', key: { email: 1 }, collation: CASELESS },
    ]);
  }

  /**
   * Les index de la télémétrie v2 (#10510) : unique PARTIEL de la clé
   * d'événement et TTL de `expiresAt` sur `ContentEvent` et `PostImpression`.
   * Idempotent (`ensureSocialEventIndexes`). Un échec est JOURNALISÉ sans
   * arrêter le démarrage : la télémétrie ne doit jamais empêcher la
   * messagerie de servir — mais sans ces index un rejeu compterait deux fois
   * et rien n'expirerait, d'où le niveau `error`.
   */
  async ensureSocialEventIndexes(): Promise<void> {
    try {
      const outcomes = Object.entries(await ensureSocialEventIndexesByCommand(this.prisma));
      const created = outcomes.filter(([, probe]) => probe.outcome === 'created').map(([name]) => name);
      const conflicts = outcomes.flatMap(([name, probe]) => probe.outcome === 'conflict' ? [`${name} (${probe.reason})`] : []);
      logger.info(`[INIT] index de télémétrie v2 posés : ${outcomes.length - conflicts.length}/${outcomes.length}${created.length > 0 ? ` — créés : ${created.join(', ')}` : ''}`);
      if (conflicts.length > 0) logger.error(`[INIT] ❌ Index de télémétrie v2 en conflit, laissés en place : ${conflicts.join(', ')}`);
    } catch (error) {
      logger.error('[INIT] ❌ Index de télémétrie v2 non posés', error);
    }
  }

  /**
   * L'index unique PARTIEL `(conversationId, clientMessageId)` (#18621) — la
   * SEULE chose qui ferme la fenêtre de concurrence du dedup d'envoi.
   *
   * Même raison que ses voisins, et un antécédent plus lourd : le
   * `schema.prisma` décline `@@unique` à dessein (le connecteur MongoDB poserait
   * un index NON partiel, cassant l'envoi pour les lignes historiques), l'index
   * vit donc dans une migration `.mongodb.js` qu'AUCUN déploiement ne joue. Il
   * a manqué deux mois en production sans que rien ne le détecte.
   *
   * Invariant de CHAQUE boot, jamais derrière `shouldInitialize()` : cette
   * porte ne s'ouvre que sur une base VIDE, et la base qui porte les messages à
   * ne pas dupliquer est par définition peuplée.
   *
   * Un conflit 85/86 est JOURNALISÉ et laissé en place — droper un index unique
   * sous une base vivante est l'affaire d'une migration nommée. Toute autre
   * erreur REMONTE, comme chez les trois voisins : un `E11000` dit
   * que des doublons existent déjà, c'est-à-dire exactement ce que l'index
   * devait empêcher, et le taire ferait du démarrage le complice du défaut.
   */
  async ensureMessageDedupIndexes(): Promise<void> {
    try {
      const outcomes = Object.entries(await ensureMessageDedupIndexesByCommand(this.prisma));
      const conflicts = outcomes.flatMap(([name, probe]) => probe.outcome === 'conflict' ? [`${name} (${probe.reason})`] : []);
      const created = outcomes.filter(([, probe]) => probe.outcome === 'created').map(([name]) => name);
      if (created.length > 0) logger.info(`[INIT] index de dedup d'envoi créé : ${created.join(', ')}`);
      if (conflicts.length > 0) {
        logger.error(`[INIT] ❌ Index de dedup d'envoi en CONFLIT, laissé en place — le dedup concurrent ne protège rien : ${conflicts.join(', ')}`);
      }
    } catch (error) {
      logger.error('[INIT] ❌ Index de dedup d\'envoi non posé', error);
      throw error;
    }
  }

  /**
   * Les trois comptes SEMÉS peuvent publier — à CHAQUE boot (#6581).
   *
   * Leurs adresses ne reçoivent aucun courrier (`seed-accounts.ts`), donc
   * personne ne peut cliquer le lien de vérification. Depuis #6437,
   * `requireEmailVerification` garde `POST /posts` : sans `emailVerifiedAt`,
   * le compte de démonstration que ce service vient de créer prend
   * `403 EMAIL_NOT_VERIFIED` à sa première publication — il lit, il écrit en
   * conversation, et il n'alimente jamais la bibliothèque de sons, qui ne naît
   * QUE d'une publication publique.
   *
   * INCONDITIONNELLE, comme ses trois voisines et pour la MÊME raison : la
   * porte `shouldInitialize()` ne s'ouvre que sur une base VIDE (ses six
   * lectures rendent toutes une ligne sur une base saine). Un rattrapage
   * derrière elle est du code MORT — c'est exactement ce que
   * `ensurePostGeoIndex` a payé d'un 500 en production le 2026-08-25, et le
   * premier jet de ce lot l'avait rejoué. `server.ts` l'appelle APRÈS
   * `initializeDatabase()` pour que la base fraîchement semée passe par le
   * MÊME site que la base héritée : une seule écriture de `emailVerifiedAt`
   * dans tout le service.
   *
   * Idempotente : `maySeedEmailVerification` refuse un compte déjà vérifié,
   * un compte dont l'adresse a été REPURPOSÉE (production, 2026-09-15 :
   * `atabeth` porte `zuymanto@gmail.com`) et un compte sur lequel un
   * administrateur a tranché.
   */
  async ensureSeedAccountsVerified(): Promise<void> {
    try {
      await Promise.all(seedAccounts().map((account) => this.ensureSeedAccountVerified(account)));
    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la vérification d\'e-mail des comptes semés', error);
      throw error;
    }
  }

  /**
   * World Wide (#10000) — la conversation publique et son lien `mshy_world`
   * (`world/worldConversation.ts` en porte la loi).
   *
   * Derrière un interrupteur EXPLICITE, `WORLD_SEED_ENABLED=true` : promouvoir
   * le code ne doit pas écrire en production. Le porteur l'active après le
   * pré-vol en lecture seule (`scripts/world-seed-preflight.ts`) et une
   * sauvegarde vérifiée ; toute autre valeur laisse la base intacte.
   *
   * NON FATALE, à l'inverse des index ci-dessus : un index manquant casse des
   * routes existantes, alors qu'un World Wide absent ne retire que la porte
   * publique — `GET /world` répond 404 et la landing n'offre pas d'entrée.
   * L'échec est journalisé avec sa conséquence, et le démarrage suivant
   * réessaie (le seed est idempotent).
   */
  async ensureWorldConversation(): Promise<void> {
    if (!isWorldSeedEnabled()) {
      logger.info('[INIT] World Wide non semée — WORLD_SEED_ENABLED≠true, aucune écriture');
      return;
    }
    try {
      await ensureWorldConversation({ prisma: this.prisma, logger, identities: worldReservedIdentitiesFromEnv() });
    } catch (error) {
      logger.error(
        '[INIT] ❌ World Wide non semée — la landing n\'offrira aucune entrée invité tant qu\'un démarrage ne l\'aura pas posée',
        error,
      );
    }
  }

  /** NON FATALE : sans ce compte, l'agent est annoncé indisponible, et rien d'autre ne change. */
  async ensureOfficialAgentAccount(): Promise<void> {
    try {
      await ensureOfficialAgentAccount(this.prisma, logger);
    } catch (error) {
      logger.error('[INIT] ❌ Compte officiel de l\'agent non semé — l\'agent Meeshy reste indisponible', error);
    }
  }

  private async ensureSeedAccountVerified(account: SeedAccount): Promise<void> {
    const existing = await this.prisma.user.findFirst({
      where: { username: account.username },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!existing) return;

    const eligible = maySeedEmailVerification({
      emailVerifiedAt: existing.emailVerifiedAt,
      email: existing.email,
      seedEmail: account.email,
    });
    if (!eligible) return;

    // TROISIÈME refus, et le seul qui ne se lise pas sur la ligne : la décision
    // d'un administrateur PRIME, dans les deux sens. `verifyEmail(userId, false)`
    // exige un motif et laisse une trace ; la réécrire au boot suivant
    // l'annulerait EN SILENCE. Lue seulement maintenant — les deux refus bon
    // marché ci-dessus épargnent cette requête sur le cas nominal (compte déjà
    // vérifié), qui est celui de chaque boot d'une base saine.
    const decided = await this.prisma.adminAuditLog.findFirst({
      where: { userId: existing.id, action: UserAuditAction.VERIFY_EMAIL },
      select: { id: true },
    });
    if (decided) return;

    await this.prisma.user.update({
      where: { id: existing.id },
      data: { emailVerifiedAt: new Date() },
    });
    logger.info(`[INIT] ✅ Compte semé "${account.username}" vérifié d'office (adresse sans boîte réelle)`);
  }

  /**
   * Réinitialise complètement la base de données
   */
  private async resetDatabase(): Promise<void> {

    try {
      // Utiliser $runCommandRaw pour drop les collections directement
      // Ceci évite les problèmes de contraintes de clés étrangères avec les auto-relations
      const collections = [
        'MessageTranslation',
        'MessageStatus',
        'Message',
        'ConversationMember',
        'Conversation',
        'User'
      ];

      for (const collection of collections) {
        try {
          await this.prisma.$runCommandRaw({
            drop: collection
          });
        } catch (error: any) {
          // Ignorer l'erreur si la collection n'existe pas (code 26)
          if (error.code !== 26 && error.code !== 'P2010') {
          }
        }
      }

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la réinitialisation de la base de données', error);
      throw error;
    }
  }

  /**
   * Crée l'utilisateur André Tabeth - Entièrement configurable
   * Default: ADMIN role with English as primary language
   */
  private async createAndreTabethUser(): Promise<void> {
    // Utilisateur entièrement configurable - Default: ADMIN with English
    const username = process.env.ATABETH_USERNAME || 'atabeth';
    const password = requireSeedPassword('ATABETH_PASSWORD', 'admin123');
    const firstName = process.env.ATABETH_FIRST_NAME || 'André';
    const lastName = process.env.ATABETH_LAST_NAME || 'Tabeth';
    const email = seedAccountEmail('atabeth');
    const role = process.env.ATABETH_ROLE || 'ADMIN';  // Default: ADMIN (can manage translations)
    const systemLanguage = process.env.ATABETH_SYSTEM_LANGUAGE || 'en';  // Default: English
    const regionalLanguage = process.env.ATABETH_REGIONAL_LANGUAGE || 'fr';  // Default: French
    const customDestinationLanguage = process.env.ATABETH_CUSTOM_DESTINATION_LANGUAGE || 'es';  // Default: Spanish


    try {
      const existingUser = await this.prisma.user.findFirst({
        where: { username }
      });

      if (existingUser) {
        return;
      }


      // Créer l'utilisateur via l'API de création de compte
      const userData = {
        username,
        password,
        firstName,
        lastName,
        email,
        systemLanguage,
        regionalLanguage,
        customDestinationLanguage
      };

      const result = await this.authService.register(userData);

      if (!result || !result.user) {
        throw new Error('Échec de la création de l\'utilisateur André Tabeth');
      }

      const user = result.user;

      // Mettre à jour le rôle vers la valeur configurée — cf.
      // `ensureSeedAccountsVerified()` pour la vérification d'e-mail (#6581).
      await this.prisma.user.update({
        where: { id: user.id },
        data: { role: role as any }
      });

      // Ajouter l'utilisateur à la conversation globale meeshy —
      // `ensureGlobalConversationMembership` (#3876) est la SOURCE UNIQUE.
      await ensureGlobalConversationMembership(
        { prisma: this.prisma },
        { userId: user.id, displayName: username, role: reservedGlobalMemberRole(username) }
      );

    } catch (error) {
      logger.error(`[INIT] ❌ Erreur lors de la création de l'utilisateur André Tabeth "${username}":`, error);
      throw error;
    }
  }

  /**
   * S'assure que tous les utilisateurs existants sont membres de la conversation meeshy
   */
  private async ensureAllUsersInMeeshyConversation(): Promise<void> {

    try {
      // Récupérer tous les utilisateurs actifs
      const users = await this.prisma.user.findMany({
        where: { isActive: true }
      });

      for (const user of users) {
        await ensureGlobalConversationMembership(
          { prisma: this.prisma },
          { userId: user.id, displayName: user.displayName || user.username, role: reservedGlobalMemberRole(user.username) }
        );
      }

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la vérification des membres de la conversation meeshy', error);
      throw error;
    }
  }

  /**
   * Crée les conversations supplémentaires (directe et de groupe)
   */
  private async createAdditionalConversations(): Promise<void> {

    try {
      // Récupérer les utilisateurs
      const adminUser = await this.prisma.user.findFirst({ where: { username: 'admin' } });
      const atabethUser = await this.prisma.user.findFirst({ where: { username: 'atabeth' } });
      const meeshyUser = await this.prisma.user.findFirst({ where: { username: 'meeshy' } });

      if (!adminUser || !atabethUser || !meeshyUser) {
        return;
      }

      // 1. Créer la conversation directe entre atabeth et admin
      await this.createDirectConversation(atabethUser.id, adminUser.id);

      // 2. Créer la conversation de groupe entre atabeth, admin et meeshy
      await this.createGroupConversation([atabethUser.id, adminUser.id, meeshyUser.id]);

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la création des conversations supplémentaires', error);
      throw error;
    }
  }

  /**
   * Crée une conversation directe entre deux utilisateurs
   */
  private async createDirectConversation(userId1: string, userId2: string): Promise<void> {

    try {
      // Idempotence par les PARTICIPANTS, pas par l'identifiant.
      //
      // L'ancien code cherchait `where: { identifier }` avec un identifiant
      // DERIVE des deux userId (`mshy_<id1>_<id2>`) : la clé d'idempotence et
      // l'identifiant public étaient le même objet. Rendre l'identifiant
      // opaque casse ce couplage — un identifiant aléatoire ne se retrouve
      // pas — il faut donc porter l'idempotence là où elle appartient : sur
      // les membres de la conversation. C'est déjà le motif retenu par
      // `routes/conversations/core.ts` pour dédupliquer les DM.
      const existingConversation = await this.prisma.conversation.findFirst({
        where: {
          type: 'direct',
          AND: [
            { participants: { some: { userId: userId1, isActive: true } } },
            { participants: { some: { userId: userId2, isActive: true } } }
          ]
        }
      });

      // Identifiant COMPACT — voir routes/friends.ts, meme raison.
      const identifier = generateCompactConversationIdentifier();

      if (existingConversation) {
        return;
      }

      // Créer la conversation directe
      const conversation = await this.prisma.conversation.create({
        data: {
          identifier,
          title: 'Conversation directe',
          description: 'Conversation privée entre utilisateurs',
          type: 'direct',
          isActive: true,
          createdAt: new Date()
        }
      });

      // Ajouter les deux utilisateurs comme membres
      await this.prisma.participant.createMany({
        data: [
          {
            conversationId: conversation.id,
            userId: userId1,
            type: 'user',
            displayName: 'User 1',
            role: 'admin',
            joinedAt: new Date(),
            isActive: true,
            permissions: { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true }
          },
          {
            conversationId: conversation.id,
            userId: userId2,
            type: 'user',
            displayName: 'User 2',
            role: 'admin',
            joinedAt: new Date(),
            isActive: true,
            permissions: { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true }
          }
        ]
      });

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la création de la conversation directe', error);
      throw error;
    }
  }

  /**
   * Crée une conversation de groupe entre plusieurs utilisateurs
   */
  private async createGroupConversation(userIds: string[]): Promise<void> {

    try {
      // Générer un identifiant unique pour la conversation de groupe
      const identifier = `mshy_meeshy-infrastructure-team-one`;

      // Vérifier si la conversation existe déjà
      const existingConversation = await this.prisma.conversation.findFirst({
        where: { identifier }
      });

      if (existingConversation) {
        return;
      }

      // Créer la conversation de groupe
      const conversation = await this.prisma.conversation.create({
        data: {
          identifier,
          title: 'Meeshy Infrastructure Team One',
          description: 'The initial group of the Meeshy Infrastructure Team',
          type: 'group',
          isActive: true,
          createdAt: new Date()
        }
      });

      // Ajouter tous les utilisateurs comme membres
      const membersData = userIds.map((userId, index) => ({
        conversationId: conversation.id,
        userId,
        type: 'user' as const,
        displayName: `User ${index + 1}`,
        role: index === 0 ? 'creator' : 'admin',
        joinedAt: new Date(),
        isActive: true,
        permissions: { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true }
      }));

      await this.prisma.participant.createMany({
        data: membersData
      });

    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la création de la conversation de groupe', error);
      throw error;
    }
  }

  /**
   * Vérifie si l'initialisation est nécessaire
   */
  async shouldInitialize(): Promise<boolean> {
    const forceReset = process.env.FORCE_DB_RESET === 'true';
    const isProduction = process.env.NODE_ENV === 'production';

    // GARDE-FOU CRITIQUE: Bloquer FORCE_DB_RESET=true en production
    if (forceReset && isProduction) {
      logger.error('[INIT] 🚨 FORCE_DB_RESET=true détecté en PRODUCTION - BLOQUÉ pour protection des données');
      return false;
    }

    if (forceReset) {
      return true;
    }

    try {
      // Vérifier si la conversation globale existe
      const globalConversation = await this.prisma.conversation.findFirst({
        where: { identifier: 'meeshy' }
      });

      // Vérifier si les utilisateurs par défaut existent
      const bigbossUser = await this.prisma.user.findFirst({
        where: { username: 'meeshy' }
      });

      const adminUser = await this.prisma.user.findFirst({
        where: { username: 'admin' }
      });

      const atabethUser = await this.prisma.user.findFirst({
        where: { username: 'atabeth' }
      });

      // Vérifier si les utilisateurs sont membres de la conversation
      let bigbossMember = null;
      let adminMember = null;

      if (globalConversation && bigbossUser) {
        bigbossMember = await this.prisma.participant.findFirst({
          where: {
            conversationId: globalConversation.id,
            userId: bigbossUser.id
          }
        });
      }

      if (globalConversation && adminUser) {
        adminMember = await this.prisma.participant.findFirst({
          where: {
            conversationId: globalConversation.id,
            userId: adminUser.id
          }
        });
      }

      // Si la conversation globale, les utilisateurs ou leurs appartenances n'existent pas, initialisation nécessaire
      const needsInit = !globalConversation || !bigbossUser || !adminUser || !atabethUser || !bigbossMember || !adminMember;

      if (needsInit) {
      } else {
      }

      return needsInit;
    } catch (error) {
      logger.error('[INIT] ❌ Erreur lors de la vérification de l\'initialisation:', error);
      // En cas d'erreur, on considère qu'une initialisation est nécessaire
      return true;
    }
  }
}
