/**
 * Gateway Encryption Service
 *
 * Backend encryption service for server-side encryption (AES-256-GCM)
 * and Signal Protocol pre-key bundle management.
 *
 * Encryption Modes:
 * - 'e2ee': End-to-end encryption only (client-side Signal Protocol) - NO translation
 * - 'server': Server-side encryption only (AES-256-GCM) - translation supported
 * - 'hybrid': chiffré AU REPOS comme 'server' (#11374) — jamais de bout en bout - translation supported
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import * as crypto from 'crypto';
import { enhancedLogger } from '../utils/logger-enhanced';
import { guardedInterval, guardedTimeout } from '../utils/guarded-timer';
import type { SealedQueuedPayload } from '@meeshy/shared/types/delivery-queue';
import { AT_REST_AAD_V1, atRestAad, ConversationKeyGenerationFailedError, DELIVERY_QUEUE_AAD_V1, DELIVERY_QUEUE_AAD_V2, deliveryQueueAad, deliveryQueueAadV2, type DeliveryQueueBinding, isServerAtRestUnavailable, isWipedKey, openBytes, sealBytes, ServerAtRestUnavailableError, ServerAtRestUnreadableError, type AtRestEnvelope, type AtRestKeyring } from './messaging/serverAtRest';
import { ServerKeyVault } from './ServerKeyVault';

// Create a child logger for encryption operations
const logger = enhancedLogger.child({ module: 'EncryptionService' });

// Signal Protocol types (loaded dynamically to avoid native module issues)
let SignalLib: {
  IdentityKeyPair: any;
  PrivateKey: any;
  SignedPreKeyRecord: any;
  PreKeyRecord: any;
} | null = null;

// Flag to track if Signal Protocol is available
let signalProtocolAvailable = false;

// Try to load Signal Protocol library
// node-gyp-build resolves the native binary from the package's OWN prebuilds
// directory (node_modules/@signalapp/libsignal-client/prebuilds/<platform>/),
// never from a symlink at the gateway root — measured directly (#4553): the
// module loads correctly with no such symlink present.
try {
  const signalModule = require('@signalapp/libsignal-client');
  SignalLib = {
    IdentityKeyPair: signalModule.IdentityKeyPair,
    PrivateKey: signalModule.PrivateKey,
    SignedPreKeyRecord: signalModule.SignedPreKeyRecord,
    PreKeyRecord: signalModule.PreKeyRecord,
  };
  signalProtocolAvailable = true;
  logger.info('Signal Protocol library loaded successfully');
} catch (error) {
  logger.warn('Signal Protocol library not available - E2EE features will be disabled', {
    error: error instanceof Error ? error.message : 'Unknown error'
  });
}


/** Le chiffré au repos tel que la ligne `Message` le range (`encryptionMetadata`). */
type AtRestSealed = {
  readonly ciphertext: string;
  readonly metadata: {
    readonly protocol: 'aes-256-gcm';
    readonly keyId: string;
    readonly iv: string;
    readonly authTag: string;
    readonly aad: typeof AT_REST_AAD_V1;
  };
};

// Types defined locally to avoid build order issues with shared package
type EncryptionMode = 'e2ee' | 'server' | 'hybrid';

/**
 * Hybrid encrypted payload structure (local definition for build compatibility)
 */
interface HybridEncryptedPayload {
  e2ee: {
    ciphertext: string;
    type: number;
    senderRegistrationId: number;
    recipientRegistrationId: number;
  };
  server: {
    ciphertext: string;
    iv: string;
    authTag: string;
    keyId: string;
  };
  mode: 'hybrid';
  canTranslate: boolean;
  timestamp: number;
}

/**
 * Encrypted payload structure
 */
interface EncryptedPayload {
  ciphertext: string;
  metadata: {
    mode: EncryptionMode;
    protocol: string;
    keyId: string;
    iv: string;
    authTag: string;
    messageType?: number;
    registrationId?: number;
  };
}


/**
 * Pre-Key Bundle interface (compatible with Signal Protocol)
 */
interface PreKeyBundle {
  identityKey: Uint8Array;
  registrationId: number;
  deviceId: number;
  preKeyId: number | null;
  preKeyPublic: Uint8Array | null;
  signedPreKeyId: number;
  signedPreKeyPublic: Uint8Array;
  signedPreKeySignature: Uint8Array;
  kyberPreKeyId: number | null;
  kyberPreKeyPublic: Uint8Array | null;
  kyberPreKeySignature: Uint8Array | null;
}


/**
 * Gateway Encryption Service
 *
 * Provides encryption functionality for the backend:
 * - Server-side encryption (AES-256-GCM) for messages
 * - Key management for conversations
 * - Signal Protocol pre-key bundle generation
 */
export class EncryptionService implements AtRestKeyring {
  private keyVault: ServerKeyVault;
  private signalService: any = null; // Will be initialized when @signalapp/libsignal-client is available
  private initialized = false;
  private cacheCleanupInterval?: NodeJS.Timeout;
  // Lock map for atomic key generation - prevents TOCTOU race condition
  /**
   * #19786 — le verrou porte son `reject` autant que son `resolve`. Sans lui, un
   * appelant entré par `return existingLock.promise` détenait une promesse que
   * l'échec de la génération ne réglait JAMAIS : ni résolue, ni rejetée, aucun
   * minuteur pour la libérer. Sur une requête HTTP, une réponse qui n'arrive pas.
   *
   * Portée exacte, et elle n'est pas totale : le règlement couvre les échecs qui
   * LÈVENT ou REJETTENT. Un `create` qui ne se règle JAMAIS (socket mort, mongos
   * bloqué au-delà de `serverSelectionTimeoutMS`) laisse les attendants pendus
   * comme avant — le minuteur de 100 ms retire l'entrée de la CARTE, il ne RÈGLE
   * pas la promesse déjà détenue. Les deux autres cartes de requêtes en attente
   * de la passerelle (`VoiceProfileService`, `AudioTranslateService`) portent une
   * échéance pour cela ; celle-ci non. Suivi : #19826.
   */
  private keyGenerationLocks: Map<string, {
    promise: Promise<string>;
    resolve: (value: string) => void;
    reject: (reason: unknown) => void;
  }> = new Map();

  constructor(prisma: PrismaClient) {
    this.keyVault = new ServerKeyVault(prisma);
  }

  /**
   * Initialize the encryption service
   */
  async initialize(): Promise<void> {
    if (this.initialized) {
      logger.debug('EncryptionService already initialized');
      return;
    }

    logger.info('Initializing EncryptionService');

    try {
      await this.keyVault.initialize();

      // Setup periodic cache cleanup (every 5 minutes)
      this.cacheCleanupInterval = guardedInterval({ name: 'encryption-key-cache-cleanup', everyMs: 5 * 60 * 1000, logger, run: () => {
        this.keyVault.cleanupCache();
      } });
      this.cacheCleanupInterval.unref?.();

      this.initialized = true;
      logger.info('EncryptionService initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize EncryptionService', error);
      throw error;
    }
  }

  /**
   * Get or create encryption key for a conversation (server mode)
   * Uses atomic lock pattern to prevent TOCTOU race conditions in concurrent key generation
   */
  async getOrCreateConversationKey(conversationId?: string): Promise<string> {
    // Fast path: check for existing key without locking
    if (conversationId) {
      // #19755 — la carte du coffre est un cache read-through : un manque est
      // relu en base avant de forger quoi que ce soit. Tant qu'elle partait vide
      // à chaque démarrage, ce chemin persistait une clé de PLUS pour une
      // conversation qui en avait déjà une.
      const existingKeyId = await this.keyVault.conversationKeyId(conversationId);
      if (existingKeyId) {
        logger.debug('Using existing conversation key', { conversationId, keyId: existingKeyId });
        return existingKeyId;
      }

      // ATOMIC: Check if there's already a pending operation for this conversation
      // This check-and-set must be synchronous to prevent race conditions
      const existingLock = this.keyGenerationLocks.get(conversationId);
      if (existingLock) {
        logger.debug('Waiting for pending key generation', { conversationId });
        return existingLock.promise;
      }

      // ATOMIC: Create lock entry SYNCHRONOUSLY before any await
      // This ensures only one caller can start key generation
      let resolveLock!: (value: string) => void;
      let rejectLock!: (reason: unknown) => void;
      const lockPromise = new Promise<string>((resolve, reject) => {
        resolveLock = resolve;
        rejectLock = reject;
      });
      // #19786 — la promesse du verrou peut n'avoir AUCUN attendant : c'est même
      // le cas nominal, un seul appelant. La rejeter sans écouteur est un rejet
      // NON OBSERVÉ : en production la passerelle enregistre son propre
      // `process.on('unhandledRejection')` (`server.ts`, dont le `process.exit`
      // est explicitement commenté), donc l'effet serait une ligne de journal
      // de crash par échec de génération — pas une chute, et c'est mesuré. Sous
      // jest, en revanche, le worker MEURT : sans ce `catch`, la suite entière
      // rend « Tests: 0 total ». Ce `catch` ne consomme pas le rejet pour les
      // attendants (il en dérive une promesse à part) ; il déclare seulement
      // qu'un rejet non observé est attendu. Règle du dépôt sur `void p`, prise
      // par l'autre bout.
      void lockPromise.catch(() => undefined);
      const lockEntry = { promise: lockPromise, resolve: resolveLock, reject: rejectLock };
      this.keyGenerationLocks.set(conversationId, lockEntry);

      // #19786 (audit adversarial) — le retrait est lié à l'IDENTITÉ de CETTE
      // entrée, pas au seul `conversationId`. Un essai qui échoue arme un
      // minuteur de 100 ms ; sans cette garde, ce minuteur supprimait le verrou
      // d'un essai SUIVANT encore en vol, et le suivant du suivant repartait en
      // génération : mesuré à deux `ServerEncryptionKey` pour une conversation,
      // sous un verrou dont le propos est précisément de l'empêcher. Le lot
      // #19786 a rendu ce danger atteignable en faisant du réessai le cas
      // nominal — avant lui, un échec laissait les attendants PENDUS, donc
      // personne pour arriver après.
      const releaseOwnLock = () => {
        if (this.keyGenerationLocks.get(conversationId) === lockEntry) {
          this.keyGenerationLocks.delete(conversationId);
        }
      };

      try {
        // Double-check after acquiring lock - race window is now closed.
        // La lecture de la CARTE suffit ici : le chemin rapide vient de la
        // remplir si la base portait une clé, et seul un appelant concurrent de
        // CE processus peut l'avoir posée depuis.
        const existingKeyId = this.keyVault.getConversationKeyId(conversationId);
        if (existingKeyId) {
          logger.debug('Key found after lock acquisition', { conversationId, keyId: existingKeyId });
          resolveLock(existingKeyId);
          return existingKeyId;
        }

        // Generate the key
        const { keyId } = await this.keyVault.generateKey(conversationId, 'conversation');
        await this.keyVault.setConversationKey(conversationId, keyId);

        logger.debug('Generated new conversation key', { conversationId, keyId });
        resolveLock(keyId);
        return keyId;
      } catch (error) {
        // #19786 — les attendants reçoivent la MÊME erreur, pas un silence, et
        // le verrou quitte la carte pour qu'un appelant suivant refasse le
        // chemin complet au lieu de s'abonner à un échec déjà consommé. C'est
        // ce RETRAIT qui produit l'effet (son témoin le mesure) : l'ordre des
        // deux instructions est indifférent, aucun code JS ne pouvant
        // s'exécuter entre deux instructions synchrones du même job.
        releaseOwnLock();
        // #19786 (audit adversarial) — l'erreur qui voyage est CLASSÉE. Brute,
        // elle ne passait aucun prédicat de `MessagingService`, finissait dans
        // la branche terminale « erreur interne » et se servait en HTTP 400 —
        // que le client web tient pour PERMANENT, sans rejeu, là où la
        // pendaison d'avant finissait en `TIMEOUT` retryable. Un refus de clé
        // maîtresse (`ServerAtRestUnavailableError`) est DÉJÀ classé et dit
        // autre chose : il traverse tel quel.
        const classified = isServerAtRestUnavailable(error)
          ? error
          : new ConversationKeyGenerationFailedError(conversationId, error);
        rejectLock(classified);
        throw classified;
      } finally {
        // Clean up lock after a small delay to allow late-comers to get the result
        guardedTimeout({ name: 'encryption-key-generation-lock-release', afterMs: 100, logger, run: releaseOwnLock });
      }
    }

    // No conversationId - generate a standalone key (no locking needed)
    const { keyId } = await this.keyVault.generateKey(undefined, 'conversation');
    return keyId;
  }

  /**
   * #11381 — chiffre un texte AU REPOS pour sa conversation, lié à elle
   * (`aad`). La clé est celle que la conversation désigne
   * (`serverEncryptionKeyId`) quand elle en a une — la même que ses
   * traductions — sinon la clé de conversation du coffre.
   */
  async sealAtRest(params: {
    readonly plaintext: string;
    readonly conversationId: string;
    readonly preferredKeyId?: string | null;
  }): Promise<AtRestSealed> {
    if (!this.keyVault.masterKeyAvailable) {
      throw new ServerAtRestUnavailableError('missing');
    }
    const { keyId, key } = await this.writableConversationKey(params.conversationId, params.preferredKeyId ?? null);
    const iv = crypto.randomBytes(12);
    const sealed = sealBytes({ key, iv, plaintext: Buffer.from(params.plaintext, 'utf8'), aad: atRestAad(params.conversationId) });
    return {
      ciphertext: sealed.ciphertext.toString('base64'),
      metadata: {
        protocol: 'aes-256-gcm',
        keyId,
        iv: iv.toString('base64'),
        authTag: sealed.authTag.toString('base64'),
        aad: AT_REST_AAD_V1,
      },
    };
  }

  /**
   * La clé sous laquelle ÉCRIRE dans cette conversation.
   *
   * #12822 — FAIL-CLOSED. Une clé qui EXISTE mais que la clé maîtresse présente
   * ne désenveloppe pas (`unwrap-failed`) ne se remplace JAMAIS : la cause la
   * plus probable est une `ENCRYPTION_MASTER_KEY` erronée au déploiement, et
   * remplacer réécrirait chaque conversation sous une clé que la bonne clé
   * maîtresse n'ouvrira plus, en scellant au passage tout leur historique.
   * L'envoi est refusé (`SERVER_AT_REST_UNAVAILABLE`, 503) et journalisé en
   * ERROR, sans aucun secret. Seule une clé ABSENTE de la base (`missing`) est
   * remplacée par une clé neuve rattachée à la conversation : rien ne pourrait
   * plus l'ouvrir. Une panne (base injoignable) ne remplace rien non plus.
   */
  private async writableConversationKey(conversationId: string, preferredKeyId: string | null): Promise<{ keyId: string; key: Buffer }> {
    const keyId = preferredKeyId || await this.getOrCreateConversationKey(conversationId);
    const loaded = await this.keyVault.loadKey(keyId);
    if (loaded.status === 'ok') {
      if (loaded.owner === null && keyId === preferredKeyId) await this.keyVault.claimDesignatedKey(conversationId, keyId);
      return { keyId, key: loaded.key };
    }
    if (loaded.status === 'unavailable') throw new ServerAtRestUnavailableError('key-unavailable');
    if (loaded.status === 'unwrap-failed') {
      logger.error('clé de conversation illisible sous la clé maîtresse présente : envoi refusé, rien n’est remplacé', undefined, {
        conversationId, keyId, code: 'SERVER_AT_REST_UNAVAILABLE', reason: 'key-unwrap-failed',
      });
      throw new ServerAtRestUnavailableError('key-unwrap-failed');
    }
    const fresh = await this.keyVault.generateKey(conversationId, 'conversation');
    await this.keyVault.setConversationKey(conversationId, fresh.keyId);
    logger.warn('clé de conversation absente remplacée : les messages d’avant restent scellés', {
      conversationId, previousKeyId: keyId, nextKeyId: fresh.keyId, reason: loaded.status,
    });
    if (!preferredKeyId) return fresh;
    const designated = await this.keyVault.redesignate(conversationId, preferredKeyId, fresh.keyId);
    if (designated === fresh.keyId) return fresh;
    const winner = await this.keyVault.getKeyFor(designated, conversationId);
    if (!winner) throw new ServerAtRestUnavailableError('key-unavailable');
    return { keyId: designated, key: winner };
  }

  /**
   * #12822 (M1) — la clé qu'une ACTIVATION `server`/`hybrid` désigne.
   *
   * La conversation qui désigne déjà une clé qui s'ouvre (la sienne, ou une
   * clé sans propriétaire d'avant #11381) la REPREND, rattachée : désactiver
   * puis réactiver ne laisse aucun message scellé sous une clé que plus rien
   * ne désigne. Seule une clé ABSENTE de la base (ou rattachée à une autre
   * conversation) cède la place à une clé neuve. Une clé qui existe mais ne se
   * désenveloppe pas sous la clé maîtresse présente refuse l'activation, comme
   * elle refuse l'envoi : remplacer scellerait l'historique en silence.
   */
  async activationKeyId(conversationId: string, designatedKeyId: string | null): Promise<string> {
    if (!this.keyVault.masterKeyAvailable) throw new ServerAtRestUnavailableError('missing');
    if (!designatedKeyId) return this.getOrCreateConversationKey(conversationId);
    const loaded = await this.keyVault.loadKey(designatedKeyId);
    if (loaded.status === 'unavailable') throw new ServerAtRestUnavailableError('key-unavailable');
    if (loaded.status === 'unwrap-failed') {
      logger.error('clé désignée illisible sous la clé maîtresse présente : activation refusée, rien n’est remplacé', undefined, {
        conversationId, keyId: designatedKeyId, code: 'SERVER_AT_REST_UNAVAILABLE', reason: 'key-unwrap-failed',
      });
      throw new ServerAtRestUnavailableError('key-unwrap-failed');
    }
    if (loaded.status === 'ok' && (loaded.owner === null || loaded.owner === conversationId)) {
      if (loaded.owner === null) await this.keyVault.claimDesignatedKey(conversationId, designatedKeyId);
      return designatedKeyId;
    }
    return this.getOrCreateConversationKey(conversationId);
  }

  /**
   * #13100 — la clé sous laquelle SCELLER un fichier de pièce jointe de cette
   * conversation : la même que son texte (`writableConversationKey`), sous les
   * mêmes refus — clé maîtresse absente, clé illisible, base injoignable.
   */
  async fileSealingKey(conversationId: string): Promise<{ readonly keyId: string; readonly key: Buffer }> {
    if (!this.keyVault.masterKeyAvailable) throw new ServerAtRestUnavailableError('missing');
    const designated = await this.keyVault.designatedKeyId(conversationId);
    return this.writableConversationKey(conversationId, designated);
  }

  /**
   * #13100 — la clé qui OUVRE un fichier scellé, seulement si elle appartient à
   * la conversation inscrite au scellement (`getKeyFor`, pas d'oracle).
   */
  async fileOpeningKey(keyId: string, conversationId: string): Promise<Buffer> {
    if (!this.keyVault.masterKeyAvailable) throw new ServerAtRestUnreadableError('master-key-unavailable');
    const key = await this.keyVault.getKeyFor(keyId, conversationId);
    if (!key) throw new ServerAtRestUnreadableError('data-key-unavailable');
    return key;
  }

  /** Ouvre un chiffré au repos ; tout échec est EXPLICITE (`ServerAtRestUnreadableError`). */
  async openAtRest(envelope: AtRestEnvelope, conversationId: string): Promise<string> {
    return this.openUnder(envelope, conversationId, envelope.aad === AT_REST_AAD_V1 ? atRestAad(conversationId) : undefined);
  }

  /**
   * #12822 — scelle la charge d'une entrée de file hors ligne d'une
   * conversation au repos, sous la clé que la conversation désigne, liée à sa
   * conversation, son message, son destinataire, son événement et sa clé de
   * dédup (`delivery-queue:v2`, L1).
   */
  async sealQueuedPayload(params: DeliveryQueueBinding & { readonly plaintext: string }): Promise<SealedQueuedPayload> {
    if (!this.keyVault.masterKeyAvailable) throw new ServerAtRestUnavailableError('missing');
    const designated = await this.keyVault.designatedKeyId(params.conversationId);
    const { keyId, key } = await this.writableConversationKey(params.conversationId, designated);
    const iv = crypto.randomBytes(12);
    const sealed = sealBytes({
      key,
      iv,
      plaintext: Buffer.from(params.plaintext, 'utf8'),
      aad: deliveryQueueAadV2(params),
    });
    return {
      ciphertext: sealed.ciphertext.toString('base64'),
      keyId,
      iv: iv.toString('base64'),
      authTag: sealed.authTag.toString('base64'),
      aad: DELIVERY_QUEUE_AAD_V2,
    };
  }

  /**
   * Rouvre une charge de file sous la liaison qu'elle déclare : v2 (tout ce qui
   * décide du rejeu), ou v1 (conversation et message) pour une entrée enfilée
   * avant v2. Toute autre liaison est refusée.
   */
  async openQueuedPayload(sealed: SealedQueuedPayload, binding: DeliveryQueueBinding): Promise<string> {
    if (sealed.aad === DELIVERY_QUEUE_AAD_V2) return this.openUnder(sealed, binding.conversationId, deliveryQueueAadV2(binding));
    if (sealed.aad === DELIVERY_QUEUE_AAD_V1) return this.openUnder(sealed, binding.conversationId, deliveryQueueAad(binding.conversationId, binding.messageId));
    throw new ServerAtRestUnreadableError('malformed');
  }

  private async openUnder(envelope: AtRestEnvelope, conversationId: string, aad: Buffer | undefined): Promise<string> {
    if (!this.keyVault.masterKeyAvailable) throw new ServerAtRestUnreadableError('master-key-unavailable');
    const key = await this.keyVault.getKeyFor(envelope.keyId, conversationId);
    if (!key) throw new ServerAtRestUnreadableError('data-key-unavailable');
    if (isWipedKey(key)) throw new ServerAtRestUnreadableError('master-key-unavailable');
    try {
      return openBytes({
        key,
        iv: Buffer.from(envelope.iv, 'base64'),
        ciphertext: Buffer.from(envelope.ciphertext, 'base64'),
        authTag: Buffer.from(envelope.authTag, 'base64'),
        ...(aad ? { aad } : {}),
      }).toString('utf8');
    } catch {
      throw new ServerAtRestUnreadableError('authentication-failed');
    }
  }

  /**
   * Encrypt message content (server mode)
   */
  async encryptMessage(
    plaintext: string,
    mode: EncryptionMode,
    conversationId?: string
  ): Promise<EncryptedPayload> {
    if (mode === 'e2ee') {
      throw new Error('E2EE messages must be encrypted client-side');
    }

    logger.debug('Encrypting message', { mode, conversationId, plaintextLength: plaintext.length });

    // Get or create key for conversation
    const keyId = await this.getOrCreateConversationKey(conversationId);

    const key = await this.keyVault.getKey(keyId);
    if (!key) {
      logger.error('Encryption key not found', undefined, { keyId });
      throw new Error('Encryption key not found');
    }

    // Generate IV
    const iv = crypto.randomBytes(12);

    // Encrypt using AES-256-GCM
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    logger.debug('Message encrypted successfully', { keyId, ciphertextLength: ciphertext.length });

    return {
      ciphertext: ciphertext.toString('base64'),
      metadata: {
        mode: 'server',
        protocol: 'aes-256-gcm',
        keyId,
        iv: iv.toString('base64'),
        authTag: authTag.toString('base64'),
      },
    };
  }

  /**
   * Decrypt message content (server mode only)
   */
  async decryptMessage(payload: EncryptedPayload): Promise<string> {
    const { metadata } = payload;

    if (metadata.mode === 'e2ee') {
      throw new Error('Cannot decrypt E2EE messages on server');
    }

    logger.debug('Decrypting message', { keyId: metadata.keyId });

    const key = await this.keyVault.getKey(metadata.keyId);
    if (!key) {
      logger.error('Decryption key not found', undefined, { keyId: metadata.keyId });
      throw new Error(`Decryption key not found: ${metadata.keyId}`);
    }

    const iv = Buffer.from(metadata.iv, 'base64');
    const authTag = Buffer.from(metadata.authTag, 'base64');
    const ciphertext = Buffer.from(payload.ciphertext, 'base64');

    // Decrypt using AES-256-GCM
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    logger.debug('Message decrypted successfully', { plaintextLength: plaintext.length });

    return plaintext.toString('utf8');
  }

  /**
   * Decrypt, translate, and re-encrypt message (server mode)
   * Used for auto-translation in server-encrypted conversations
   */
  async translateAndReEncrypt(
    payload: EncryptedPayload,
    translatedContent: string
  ): Promise<EncryptedPayload> {
    const { metadata } = payload;

    if (metadata.mode === 'e2ee') {
      throw new Error('Cannot translate E2EE messages');
    }

    logger.debug('Re-encrypting translated message', { keyId: metadata.keyId });

    // Re-encrypt the translated content with the same key
    const key = await this.keyVault.getKey(metadata.keyId);
    if (!key) {
      throw new Error(`Encryption key not found: ${metadata.keyId}`);
    }

    // Generate new IV for the re-encrypted content
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(translatedContent, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return {
      ciphertext: ciphertext.toString('base64'),
      metadata: {
        ...metadata,
        iv: iv.toString('base64'),
        authTag: authTag.toString('base64'),
      },
    };
  }

  /**
   * Encrypt the server layer of a hybrid message
   *
   * This creates the server-accessible encryption layer that allows
   * the server to decrypt for translation while keeping the E2EE layer intact.
   *
   * @param plaintext The plaintext content to encrypt
   * @param conversationId Optional conversation ID for key reuse
   * @returns Server layer encryption data
   */
  async encryptHybridServerLayer(
    plaintext: string,
    conversationId?: string
  ): Promise<HybridEncryptedPayload['server']> {
    const keyId = await this.getOrCreateConversationKey(conversationId);

    const key = await this.keyVault.getKey(keyId);
    if (!key) {
      throw new Error('Encryption key not found');
    }

    // Generate IV
    const iv = crypto.randomBytes(12);

    // Encrypt using AES-256-GCM
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return {
      ciphertext: ciphertext.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      keyId,
    };
  }

  /**
   * Decrypt the server layer of a hybrid message
   *
   * This decrypts only the server-accessible layer. The E2EE layer
   * remains encrypted and must be decrypted client-side.
   *
   * @param serverLayer The server encryption layer data
   * @returns Decrypted plaintext content
   */
  async decryptHybridServerLayer(
    serverLayer: HybridEncryptedPayload['server']
  ): Promise<string> {
    const key = await this.keyVault.getKey(serverLayer.keyId);
    if (!key) {
      throw new Error(`Decryption key not found: ${serverLayer.keyId}`);
    }

    const iv = Buffer.from(serverLayer.iv, 'base64');
    const authTag = Buffer.from(serverLayer.authTag, 'base64');
    const ciphertext = Buffer.from(serverLayer.ciphertext, 'base64');

    // Decrypt using AES-256-GCM
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return plaintext.toString('utf8');
  }

  /**
   * Translate a hybrid encrypted message
   *
   * This decrypts the server layer, replaces it with translated content,
   * and re-encrypts while preserving the E2EE layer.
   *
   * @param payload The hybrid encrypted payload
   * @param translatedContent The translated content to encrypt
   * @returns New hybrid payload with translated server layer
   */
  async translateHybridMessage(
    payload: HybridEncryptedPayload,
    translatedContent: string
  ): Promise<HybridEncryptedPayload> {
    if (payload.mode !== 'hybrid' || !payload.canTranslate) {
      throw new Error('Message does not support server-side translation');
    }

    // Get the key for re-encryption
    const key = await this.keyVault.getKey(payload.server.keyId);
    if (!key) {
      throw new Error(`Encryption key not found: ${payload.server.keyId}`);
    }

    // Generate new IV for the translated content
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(translatedContent, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return {
      // E2EE layer remains unchanged - only client can decrypt
      e2ee: payload.e2ee,
      // Server layer updated with translated content
      server: {
        ciphertext: ciphertext.toString('base64'),
        iv: iv.toString('base64'),
        authTag: authTag.toString('base64'),
        keyId: payload.server.keyId,
      },
      mode: 'hybrid',
      canTranslate: true,
      timestamp: Date.now(),
    };
  }

  /**
   * Create a hybrid encrypted payload
   *
   * This is called by the client after encrypting with Signal Protocol.
   * The server adds its own encryption layer on top.
   *
   * @param e2eeData The E2EE layer data from client
   * @param plaintext The plaintext for server layer
   * @param conversationId Optional conversation ID
   * @returns Complete hybrid encrypted payload
   */
  async createHybridPayload(
    e2eeData: HybridEncryptedPayload['e2ee'],
    plaintext: string,
    conversationId?: string
  ): Promise<HybridEncryptedPayload> {
    const serverLayer = await this.encryptHybridServerLayer(plaintext, conversationId);

    return {
      e2ee: e2eeData,
      server: serverLayer,
      mode: 'hybrid',
      canTranslate: true,
      timestamp: Date.now(),
    };
  }

  /**
   * Validate a hybrid encrypted payload structure
   */
  isValidHybridPayload(payload: unknown): payload is HybridEncryptedPayload {
    if (!payload || typeof payload !== 'object') return false;
    const p = payload as Record<string, unknown>;

    return (
      p.mode === 'hybrid' &&
      typeof p.canTranslate === 'boolean' &&
      typeof p.timestamp === 'number' &&
      p.e2ee !== null &&
      typeof p.e2ee === 'object' &&
      p.server !== null &&
      typeof p.server === 'object'
    );
  }

  /**
   * Generate Signal Protocol pre-key bundle
   */
  async generatePreKeyBundle(): Promise<PreKeyBundle> {
    if (!signalProtocolAvailable || !SignalLib) {
      throw new Error('Signal Protocol is not available on this platform. E2EE features are disabled.');
    }

    logger.debug('Generating Signal Protocol pre-key bundle using libsignal-client');

    // Generate identity key pair using Signal library
    const identityKeyPair = SignalLib.IdentityKeyPair.generate();
    const identityPublicKey = identityKeyPair.publicKey;

    // Generate registration ID (1-16380 as per Signal spec)
    const registrationId = crypto.randomInt(1, 16380);
    const deviceId = 1;

    // Generate pre-key (one-time key)
    const preKeyId = crypto.randomInt(1, 16777215);
    const preKeyPrivate = SignalLib.PrivateKey.generate();
    const preKeyPublic = preKeyPrivate.getPublicKey();
    const preKeyRecord = SignalLib.PreKeyRecord.new(preKeyId, preKeyPublic, preKeyPrivate);

    // Generate signed pre-key (medium-term key, signed by identity key)
    const signedPreKeyId = crypto.randomInt(1, 16777215);
    const signedPreKeyPrivate = SignalLib.PrivateKey.generate();
    const signedPreKeyPublic = signedPreKeyPrivate.getPublicKey();

    // Sign the signed pre-key with identity private key
    const signedPreKeySignature = identityKeyPair.privateKey.sign(
      signedPreKeyPublic.serialize()
    );

    const timestamp = Date.now();
    const signedPreKeyRecord = SignalLib.SignedPreKeyRecord.new(
      signedPreKeyId,
      timestamp,
      signedPreKeyPublic,
      signedPreKeyPrivate,
      signedPreKeySignature
    );

    logger.debug('Generated pre-key bundle with proper Signal keys', {
      registrationId,
      preKeyId,
      signedPreKeyId,
    });

    return {
      identityKey: new Uint8Array(identityPublicKey.getPublicKeyBytes()),
      registrationId,
      deviceId,
      preKeyId,
      preKeyPublic: new Uint8Array(preKeyRecord.publicKey().getPublicKeyBytes()),
      signedPreKeyId,
      signedPreKeyPublic: new Uint8Array(signedPreKeyRecord.publicKey().getPublicKeyBytes()),
      signedPreKeySignature: new Uint8Array(signedPreKeyRecord.signature()),
      kyberPreKeyId: null,
      kyberPreKeyPublic: null,
      kyberPreKeySignature: null,
    };
  }

  /**
   * Get Signal Protocol service (for routes)
   */
  getSignalService(): any {
    return this.signalService;
  }

  /**
   * Check if Signal Protocol is available
   */
  isSignalProtocolAvailable(): boolean {
    return signalProtocolAvailable;
  }

  /**
   * Prepare encrypted payload for database storage
   */
  prepareForStorage(payload: EncryptedPayload): {
    encryptedContent: string;
    encryptionMetadata: Record<string, any>;
    encryptionMode: string;
    isEncrypted: boolean;
  } {
    return {
      encryptedContent: payload.ciphertext,
      encryptionMetadata: payload.metadata,
      encryptionMode: payload.metadata.mode,
      isEncrypted: true,
    };
  }

  /**
   * Reconstruct encrypted payload from storage
   */
  reconstructPayload(
    encryptedContent: string,
    encryptionMetadata: Record<string, any>
  ): EncryptedPayload {
    return {
      ciphertext: encryptedContent,
      metadata: encryptionMetadata as EncryptedPayload['metadata'],
    };
  }

  /**
   * Securely shutdown encryption service
   *
   * SECURITY: This method clears all sensitive cryptographic material from memory
   * Called last during graceful server shutdown, once no work is left: an
   * instance that was shut down refuses to seal or open anything
   */
  async shutdown(): Promise<void> {
    logger.info('Shutting down encryption service - clearing sensitive data');

    // Clear cache cleanup interval
    if (this.cacheCleanupInterval) {
      clearInterval(this.cacheCleanupInterval);
      this.cacheCleanupInterval = undefined;
    }

    // Clear Signal Protocol sensitive data
    if (this.signalService && typeof this.signalService.clearAllSensitiveData === 'function') {
      this.signalService.clearAllSensitiveData();
      logger.info('Signal Protocol sensitive data cleared');
    }

    // Clear key vault
    if (this.keyVault && typeof this.keyVault.clearAllKeys === 'function') {
      this.keyVault.clearAllKeys();
      logger.info('Key vault cleared');
    }

    this.initialized = false;
    logger.info('Encryption service shutdown complete');
  }
}

// Singleton instance (initialized with Prisma client)
let encryptionServiceInstance: EncryptionService | null = null;

/**
 * Get or create the encryption service singleton
 */
export async function getEncryptionService(prisma: PrismaClient): Promise<EncryptionService> {
  if (!encryptionServiceInstance) {
    encryptionServiceInstance = new EncryptionService(prisma);
    await encryptionServiceInstance.initialize();
  }
  return encryptionServiceInstance;
}

/**
 * Get the encryption service instance (sync version, throws if not initialized)
 */
export function getEncryptionServiceSync(): EncryptionService {
  if (!encryptionServiceInstance) {
    throw new Error('Encryption service not initialized. Call getEncryptionService(prisma) first.');
  }
  return encryptionServiceInstance;
}

/**
 * Export singleton for routes (requires initialization)
 */
export const encryptionService = {
  getOrCreateConversationKey: async (conversationId?: string) => {
    if (!encryptionServiceInstance) {
      throw new Error('Encryption service not initialized. Call getEncryptionService(prisma) first.');
    }
    return encryptionServiceInstance.getOrCreateConversationKey(conversationId);
  },
  generatePreKeyBundle: async () => {
    if (!encryptionServiceInstance) {
      throw new Error('Encryption service not initialized. Call getEncryptionService(prisma) first.');
    }
    return encryptionServiceInstance.generatePreKeyBundle();
  },
  getSignalService: () => {
    if (!encryptionServiceInstance) {
      return null;
    }
    return encryptionServiceInstance.getSignalService();
  },
};

/**
 * Shutdown the encryption service singleton
 * SECURITY: Call this during graceful server shutdown to clear sensitive data
 */
export async function shutdownEncryptionService(): Promise<void> {
  if (encryptionServiceInstance) {
    await encryptionServiceInstance.shutdown();
    encryptionServiceInstance = null;
  }
}

// Export types for external use
export type { EncryptionMode, EncryptedPayload, HybridEncryptedPayload, PreKeyBundle };
