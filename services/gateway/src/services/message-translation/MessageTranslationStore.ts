import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationResult } from '../zmq-translation';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { createTranslationJSON } from '../../utils/translation-transformer';
import { isServerAtRestMode } from '../messaging/serverAtRest';
import type { EncryptionHelper } from './EncryptionHelper';

const logger = enhancedLogger.child({ module: 'MessageTranslationStore' });

/** `gone` : le message a été supprimé, avant la lecture ou pendant la sauvegarde. Sa traduction ne se range ni ne s'annonce. */
export type StoredTranslation =
  | { readonly kind: 'gone' }
  | { readonly kind: 'stored'; readonly senderId: string | null };

const GONE: StoredTranslation = { kind: 'gone' };

/** Une vieille ligne porte autre chose qu'une carte de langues (un tableau) : `$mergeObjects` la refuserait, la traduction serait perdue. */
const LANGUAGES_SO_FAR = { $cond: [{ $eq: [{ $type: '$translations' }, 'object'] }, '$translations', {}] };

/**
 * RANGER LA TRADUCTION D'UN MESSAGE (#26467) — une lecture, une écriture.
 *
 * « Le message existe encore » vit dans le FILTRE de l'écriture : une suppression
 * arrivée entre les deux gagne toujours. Chaque langue s'écrit seule : deux
 * passerelles qui en rangent deux au même instant gardent les deux.
 */
export class MessageTranslationStore {
  constructor(
    private readonly prisma: Pick<PrismaClient, 'message' | 'participant' | 'userStats' | '$runCommandRaw'>,
    private readonly encryption: Pick<EncryptionHelper, 'encryptTranslation'>,
  ) {}

  /** LÈVE si le message est illisible ou sa clé indisponible : rien n'est rangé, surtout pas en clair (#12822). */
  async store(result: TranslationResult): Promise<StoredTranslation> {
    const message = await this.prisma.message.findUnique({
      where: { id: result.messageId },
      select: { deletedAt: true, conversationId: true, encryptionMode: true },
    });
    if (!message || message.deletedAt) return GONE;

    const sealed = isServerAtRestMode(message.encryptionMode)
      ? await this.encryption.encryptTranslation(result.translatedText, message.conversationId)
      : null;

    return this.write(result.messageId, result.targetLanguage, createTranslationJSON({
      text: sealed?.encryptedContent ?? result.translatedText,
      translationModel: (result.translatorModel || result.modelType || 'basic') as 'basic' | 'medium' | 'premium',
      confidenceScore: result.confidenceScore || 0.9,
      isEncrypted: sealed?.isEncrypted ?? false,
      encryptionKeyId: sealed?.encryptionKeyId ?? null,
      encryptionIv: sealed?.encryptionIv ?? null,
      encryptionAuthTag: sealed?.encryptionAuthTag ?? null,
    }));
  }

  /**
   * `updatedAt` avance avec la traduction : la synchronisation d'un appareil hors
   * ligne lit cette date, et une commande brute ne la pose pas seule. `$literal`
   * garde à la lettre un texte qui commence par « $ ».
   */
  private async write(messageId: string, language: string, translation: object): Promise<StoredTranslation> {
    const { createdAt, ...entry } = JSON.parse(JSON.stringify(translation)) as Prisma.InputJsonObject;
    const merged = {
      $mergeObjects: [{ $literal: entry }, { createdAt: { $ifNull: [`$translations.${language}.createdAt`, createdAt] } }],
    };
    const { value } = await this.prisma.$runCommandRaw({
      findAndModify: 'Message',
      query: { _id: { $oid: messageId }, deletedAt: null },
      update: [{ $set: { translations: { $mergeObjects: [LANGUAGES_SO_FAR, { [language]: merged }] }, updatedAt: '$$NOW' } }],
      fields: { senderId: 1 },
    } as Prisma.InputJsonObject) as { readonly value?: { readonly senderId?: { readonly $oid?: string } | null } | null };
    return value ? { kind: 'stored', senderId: value.senderId?.$oid ?? null } : GONE;
  }

  /** Une traduction de plus pour l'auteur, s'il a un compte : `upsert` ne sert qu'à créer sa ligne. Un compteur manqué ne touche jamais la traduction. */
  async countForSender(senderId: string | null): Promise<void> {
    if (!senderId) return;
    try {
      const sender = await this.prisma.participant.findUnique({ where: { id: senderId }, select: { userId: true } });
      if (!sender?.userId) return;
      const { n } = await this.prisma.$runCommandRaw({
        update: 'UserStats',
        updates: [{ q: { userId: { $oid: sender.userId } }, u: { $inc: { translationsUsed: 1 }, $currentDate: { updatedAt: true } } }],
      }) as { readonly n?: number };
      if (n) return;
      await this.prisma.userStats.upsert({
        where: { userId: sender.userId },
        update: { translationsUsed: { increment: 1 } },
        create: { userId: sender.userId, translationsUsed: 1 },
      });
    } catch (error) {
      logger.error('Compteur de traductions non mis à jour', { senderId, error });
    }
  }
}
