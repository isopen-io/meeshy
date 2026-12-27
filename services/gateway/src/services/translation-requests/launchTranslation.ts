/**
 * LANCER ce qu'une demande attend (#26312), par le chemin de sa famille — les
 * mêmes que les anciennes routes, qui restent servies aux apps livrées.
 *
 * `true` : le travail est parti. `false` : personne ne le fera, la demande échoue
 * tout de suite au lieu d'attendre son délai.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationTarget } from '@meeshy/shared/types/translation-request';
import { attachmentSideContentIsProducible } from '../attachments/attachmentSideContentAdmission';
import type { MessageTranslationService } from '../message-translation/MessageTranslationService';
import { loadTranslatableMessage } from '../messaging/atRestTranslationSource';
import { MediaCaptionTranslationService } from '../posts/MediaCaptionTranslationService';
import { PostTranslationService } from '../posts/PostTranslationService';

export type LaunchParams = {
  readonly target: TranslationTarget;
  readonly targetLanguage: string;
};
export type LaunchTranslation = (params: LaunchParams) => Promise<boolean>;

type MessagePipeline = Pick<MessageTranslationService, 'handleNewMessage' | 'translateAttachment' | 'getZmqClient'>;

export function translationLauncher(prisma: PrismaClient, pipeline: MessagePipeline): LaunchTranslation {
  const launchMessage = async ({ target, targetLanguage }: LaunchParams): Promise<boolean> => {
    const message = await loadTranslatableMessage(prisma, target.id);
    if (!message?.content) return false;
    await pipeline.handleNewMessage({
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId ?? undefined,
      content: message.content,
      originalLanguage: message.originalLanguage ?? 'auto',
      targetLanguage,
      encryptionMode: message.encryptionMode as Parameters<MessagePipeline['handleNewMessage']>[0]['encryptionMode'],
    });
    return true;
  };
  const launchPost = async ({ target, targetLanguage }: LaunchParams): Promise<boolean> => {
    await PostTranslationService.shared.translateOnDemand(target.id, targetLanguage);
    return true;
  };
  const launchers: Readonly<Record<TranslationTarget['kind'], LaunchTranslation>> = {
    message: launchMessage,
    // Demandé, pas accordé : `processAudioAttachment` ne clone qu'avec l'accord de l'auteur (#26323).
    // Un vocal protégé se dit dans une voix neutre : il n'apprend à aucun modèle qui lui survivrait.
    attachment: async ({ target, targetLanguage }) =>
      (await pipeline.translateAttachment(target.id, {
        targetLanguages: [targetLanguage],
        generateVoiceClone: await attachmentSideContentIsProducible(prisma, target.id),
      })) !== null,
    post: launchPost,
    'story-text': launchPost,
    comment: async ({ target, targetLanguage }) => {
      await PostTranslationService.shared.translateCommentOnDemand(target.id, targetLanguage);
      return true;
    },
    'media-caption': async ({ target, targetLanguage }) => {
      await MediaCaptionTranslationService.shared.translateOnDemand(target.id, targetLanguage);
      return true;
    },
    'post-media': async () => false,
  };
  // Les services d'envoi avalent leurs pannes : un traducteur injoignable se lit ici.
  return async (params) =>
    pipeline.getZmqClient()?.isAcceptingRequests() === true && launchers[params.target.kind](params);
}
