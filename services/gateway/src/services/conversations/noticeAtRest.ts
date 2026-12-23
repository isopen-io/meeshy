/**
 * UNE LIGNE POSÉE PAR LA PASSERELLE, SCELLÉE COMME UN ENVOI (#26042). `MessageProcessor` scelle ce qu'un client envoie ;
 * une ligne de membre écrite par le serveur passe par les mêmes briques : le texte par `sealTextAtRest`, chaque
 * traduction par `EncryptionHelper.encryptTranslation`. Sans clé, tout LÈVE et rien ne s'écrit.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { MessageTranslationJSON } from '../../utils/translation-transformer';
import { getEncryptionService } from '../EncryptionService';
import { EncryptionHelper } from '../message-translation/EncryptionHelper';
import { sealTextAtRest, sealsAtRest } from '../messaging/atRestWrite';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { serverReadsMode } from './directPair';

const logger = enhancedLogger.child({ module: 'NoticeAtRest' });

export type NoticeRegime = {
  readonly encryptionMode: string | null;
  readonly encryptionEnabledAt: Date | null;
  readonly serverEncryptionKeyId: string | null;
};

/** `closed` : le serveur n'a pas le droit d'écrire ici (bout en bout, mode inconnu, conversation absente). */
export type NoticeWriting = 'closed' | 'clear' | 'sealed';

export const noticeWriting = (regime: NoticeRegime | null): NoticeWriting => {
  if (!regime || !serverReadsMode(regime.encryptionMode)) return 'closed';
  return sealsAtRest(regime) ? 'sealed' : 'clear';
};

export type SealedNotice = {
  readonly encryptionMode: string;
  readonly encryptedContent: string;
  readonly encryptionMetadata: Prisma.InputJsonValue;
  readonly translations: Readonly<Record<string, MessageTranslationJSON>>;
};

export type NoticeText = {
  readonly conversationId: string;
  readonly mode: string;
  readonly preferredKeyId: string | null;
  readonly content: string;
  readonly translations: Readonly<Record<string, MessageTranslationJSON>>;
};

export type NoticeSealer = (text: NoticeText) => Promise<SealedNotice>;

export const noticeSealerOf = (prisma: PrismaClient): NoticeSealer => async ({ conversationId, mode, preferredKeyId, content, translations }) => {
  const sealed = await sealTextAtRest({ sealer: await getEncryptionService(prisma), mode, conversationId, plaintext: content, preferredKeyId });
  if (!sealed) throw new Error('empty notice');
  const helper = new EncryptionHelper(prisma);
  // Sans clé désignée, un envoi ordinaire garde son texte et perd sa traduction ; la ligne aussi.
  const entries = await Promise.all(Object.entries(translations).map(async ([language, translation]) => {
    const { encryptedContent, ...key } = await helper.encryptTranslation(translation.text, conversationId);
    return [language, { ...translation, ...key, text: encryptedContent }] as const;
  })).catch((error: unknown) => {
    logger.warn('notice translations not sealed — the line keeps its text only', { conversationId, error });
    return [];
  });
  return {
    encryptionMode: sealed.mode,
    encryptedContent: sealed.encryptedContent,
    encryptionMetadata: sealed.encryptionMetadata,
    translations: Object.fromEntries(entries),
  };
};
