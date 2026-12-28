/**
 * Upload routes for attachments
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import {
  sendSuccess,
  sendBadRequest,
  sendUnauthorized,
  sendForbidden,
  sendNotFound,
  sendInternalError,
  sendPayloadTooLarge,
  sendUnsupportedMediaType,
  sendError,
} from '../../utils/response.js';

const logger = enhancedLogger.child({ module: 'AttachmentUploadRoutes' });
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AttachmentService } from '../../services/attachments';
import {
  messageAttachmentSchema,
  errorResponseSchema,
} from '@meeshy/shared/types/api-schemas';
import { MAX_DIRECT_UPLOAD_FILES } from '@meeshy/shared/types/attachment';
import type { UploadedFile, UploadTextBody } from './types';
import { typedErrorResponse } from '../../errors/custom-errors';
import { UnifiedAuthRequest } from '../../middleware/auth';
import {
  classifyAnonymousAttachment,
  guestAttachmentKindsOf,
  type AnonymousAttachmentVerdict,
} from '../../services/attachments/ContentSignature.js';
import { GUEST_ATTACHMENT_REFUSAL_CODES } from '@meeshy/shared/types/guest-attachment-kinds';
import { normalizeContactCardMimeType } from '@meeshy/shared/utils/vcard';
import { admittedUploadMimeType } from '../../services/attachments/uploadMimeType';
import { GLOBAL_ADULTS_ONLY_CODE, MINOR_GLOBAL_REFUSAL_MESSAGE } from '../../services/messaging/conversationWriteAdmission';
import { refusesMinorInConversationOfType } from '../../services/messaging/globalMinorGate';
import {
  E2EE_PLAINTEXT_ATTACHMENT_REFUSAL_MESSAGE,
  E2EE_PLAINTEXT_REFUSED,
} from '../../services/messaging/e2eePlaintextAdmission';
import { historyReaderFromAuthContext } from '../../services/historyFloor';
import { messageOpenedByHistory } from '../../services/messaging/messageReadAccess';
import { refuserCommeIntrouvable } from '../conversations/utils/access-control';
import { discardFilePart, isFileSizeOverflow, isTooManyFiles, judgeUploadDestination, readPartWithin, UPLOAD_DESTINATION_FIELD, type UploadDestinationVerdict } from './uploadDestination';
import { createUploadQuota, type UploadQuota, type UploadQuotaRedis } from '../../services/attachments/upload-quota';
import { dailyQuotaRefusal, directUploadBudget, uploaderRole, uploadLimitPolicyFromEnv } from '../../services/attachments/upload-admission';
import { captureClientFacts, traceCaptureOverLimit } from '../../services/attachments/captureOverLimit.js';

/**
 * Plafond RÉEL, en OCTETS, du champ `content` de `POST /attachments/upload-
 * text` (task-1-fix-round-3, I2 ; corrigé round 4). Vérifié ci-dessous via
 * `Buffer.byteLength(content, 'utf-8')` — la seule mesure qui corresponde
 * exactement à ce que `Buffer.from(content, 'utf-8')` écrira sur disque
 * (`AttachmentService.createTextAttachment`).
 *
 * AVANT round 4 : ce plafond n'était appliqué QUE via `maxLength` dans le
 * schéma Fastify — or AJV compte des POINTS DE CODE Unicode, jamais des
 * octets (vérifié par exécution isolée du moteur de schéma réellement
 * utilisé). Avec des caractères astraux choisis délibérément par un
 * attaquant (emoji, 4 octets chacun en UTF-8), un contenu de 10 485 760
 * points de code passait la validation tout en pesant ~41,9 Mo une fois
 * écrit sur disque — face au plafond global de 50 Mo du serveur
 * (`server.ts`), une réduction réelle d'environ 16 % seulement, alors que ce
 * commentaire affirmait alors abaisser « nettement » le plafond réel. 10 Mo
 * reste très généreux pour tout usage BubbleStream légitime (plusieurs
 * romans en texte brut) tout en abaissant réellement le plafond effectif.
 */
export const MAX_TEXT_ATTACHMENT_LENGTH = 10 * 1024 * 1024;

/**
 * Le refus d'une pièce jointe d'invité : 413 pour un fichier trop lourd, 403
 * sinon, et le code stable de la garde (#10001) quand elle en rend un.
 */
function sendGuestAttachmentRefusal(reply: FastifyReply, verdict: Extract<AnonymousAttachmentVerdict, { allowed: false }>): void {
  if (verdict.code === GUEST_ATTACHMENT_REFUSAL_CODES.TOO_LARGE) {
    return sendPayloadTooLarge(reply, verdict.reason, { code: verdict.code });
  }
  return sendForbidden(reply, verdict.reason, verdict.code ? { code: verdict.code } : undefined);
}

/** #11266 — le quota journalier ; absent : celui de la passerelle, sur `fastify.redis`. */
export type UploadRoutesOptions = {
  readonly uploadQuota?: UploadQuota;
};

export async function registerUploadRoutes(
  fastify: FastifyInstance,
  authOptional: any,
  prisma: PrismaClient,
  options: UploadRoutesOptions = {}
) {
  const attachmentService = new AttachmentService(prisma);
  const uploadQuota = options.uploadQuota ?? createUploadQuota({
    redis: ((fastify as { redis?: UploadQuotaRedis | null }).redis ?? null),
    quotas: uploadLimitPolicyFromEnv().quotas,
  });

  /**
   * POST /attachments/upload
   * Upload un ou plusieurs fichiers (support utilisateurs authentifiés ET anonymes)
   */
  fastify.post(
    '/attachments/upload',
    {
      onRequest: [authOptional],
      schema: {
        description: 'Upload one or multiple files. Supports both authenticated and anonymous users. Files are processed with metadata extraction (dimensions for images, duration for audio/video). Anonymous users must have file/image upload permissions on their share link. An optional `conversationId` field, sent before the files, names the conversation the pieces are destined for: the pieces of an end-to-end encrypted conversation are received to the end of the body, then discarded, never stored (400 E2EE_PLAINTEXT_REFUSED), a conversation the caller is not a member of is not found (404 CONVERSATION_NOT_FOUND, the same as an absent one).',
        tags: ['attachments'],
        summary: 'Upload file attachments',
        consumes: ['multipart/form-data'],
        response: {
          200: {
            description: 'Files uploaded successfully',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  attachments: {
                    type: 'array',
                    items: messageAttachmentSchema
                  },
                  // Présent seulement quand une pièce de l'envoi n'a pas été gardée.
                  failed: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        index: { type: 'integer', description: 'Zero-based rank of the piece in the request' },
                        code: { type: 'string' }
                      }
                    }
                  }
                }
              }
            }
          },
          400: {
            description: 'Bad request - no files provided',
            ...errorResponseSchema
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          403: {
            description: 'Forbidden - anonymous users without upload permissions',
            ...errorResponseSchema
          },
          // #4856 — le lien de partage RECHERCHÉ est celui par lequel
          // l'appelant s'est lui-même authentifié (son propre
          // `shareLinkId` de session) : sa disparition entretemps est un
          // « je ne trouve pas », pas un refus d'accès à un tiers.
          404: {
            description: 'The share link this anonymous session was authenticated with no longer exists',
            ...errorResponseSchema
          },
          // #6604 — un fichier dont le type déclaré ne correspond pas à son
          // contenu réel, ou dont la taille dépasse la limite de sa
          // catégorie, est un refus de DEMANDE : jamais un 500.
          413: {
            description: 'A file exceeds the size limit for its category, or the request carries too many files',
            ...errorResponseSchema
          },
          415: {
            description: 'A file\'s declared media type does not match its content, or is not admitted',
            ...errorResponseSchema
          },
          // #11266 — le quota journalier d'envoi de l'appelant est atteint
          // (`UPLOAD_DAILY_QUOTA_EXCEEDED`) ; `Retry-After` dit quand il repart.
          429: {
            description: 'The caller\'s daily upload quota is exhausted',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      }
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const authContext = (request as UnifiedAuthRequest).authContext;
        // `isAnonymous` vaut `true` sur le contexte d'un VISITEUR NU : la garde
        // `!isAuthenticated && !isAnonymous` était donc toujours fausse et ne
        // rejetait personne. Un participant anonyme réellement identifié par un
        // jeton de session porte `isAuthenticated: true` — c'est le seul test utile.
        if (!authContext || !authContext.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const userId = authContext.userId;
        const isAnonymous = authContext.isAnonymous;

        const parts = request.parts();
        const files: UploadedFile[] = [];
        const metadataMap: Map<number, any> = new Map();

        let fileIndex = 0;
        // #13820 — une destination refusée ne coupe pas la lecture du corps : un
        // client HTTP/1.1 écrit TOUT le corps avant de lire la réponse, et un
        // `return` ici le laissait bloqué au premier Mo. Les fichiers suivants
        // sont lus jusqu'au bout et jetés, jamais gardés ; la réponse part après.
        let refusedDestination: Exclude<UploadDestinationVerdict, 'admitted'> | null = null;
        // Les pièces se lisent en mémoire : la REQUÊTE a un budget. La pièce qui le dépasse est lue et jetée elle aussi.
        let remainingBudget = directUploadBudget();
        let overBudget = false;
        try {
          for await (const part of parts) {
            if (part.type === 'file' && (refusedDestination !== null || overBudget)) {
              await discardFilePart(part.file);
            } else if (part.type === 'file') {
              const buffer = await readPartWithin(part.file, remainingBudget);
              if (buffer === null) {
                overBudget = true;
                files.length = 0;
                continue;
              }
              remainingBudget -= buffer.length;
              files.push({
                buffer,
                filename: part.filename,
                // #9693 — le type ADMIS est celui du média : `audio/x-wav`
                // devient `audio/wav`, un MP3 sans type devient `audio/mpeg`
                // quand ses octets le confirment.
                mimeType: admittedUploadMimeType({
                  declared: normalizeContactCardMimeType(part.mimetype, part.filename),
                  fileName: part.filename,
                  head: buffer,
                }),
                size: buffer.length,
              });
              fileIndex++;
            } else if (part.type === 'field' && part.fieldname === UPLOAD_DESTINATION_FIELD && refusedDestination === null) {
              // #13820 — la destination se juge dès qu'elle arrive : une pièce vers une
              // conversation chiffrée de bout en bout n'est jamais STOCKÉE — ses octets
              // sont reçus, puis jetés.
              const destination = await judgeUploadDestination(prisma, authContext, String(part.value ?? ''));
              if (destination !== 'admitted') {
                refusedDestination = destination;
                files.length = 0;
              }
            } else if (refusedDestination !== null) {
              continue;
            } else if (part.type === 'field' && part.fieldname.startsWith('metadata_')) {
              const index = parseInt(part.fieldname.replace('metadata_', ''), 10);
              const metadataValue = await part.value;
              try {
                const metadata = JSON.parse(metadataValue as string);
                logger.debug('Metadata received for file', { index, hasDuration: !!metadata.duration, duration: metadata.duration, fullMetadata: metadata });
                metadataMap.set(index, metadata);
              } catch (error) {
                logger.warn('Impossible de parser les métadonnées', error as Error);
              }
            }
          }
        } catch (error) {
          // #13820 — le fichier jeté d'une destination refusée a pu dépasser `fileSize` :
          // le corps est lu jusqu'au bout, et c'est le refus qui répond, jamais un 500.
          // Hors de ce cas, la même coupure est un envoi trop lourd : 413.
          if (!isFileSizeOverflow(error)) throw error;
          overBudget = true;
        }

        if (refusedDestination === 'end-to-end') {
          return sendBadRequest(reply, E2EE_PLAINTEXT_ATTACHMENT_REFUSAL_MESSAGE, { code: E2EE_PLAINTEXT_REFUSED });
        }
        if (refusedDestination === 'not-found') {
          return refuserCommeIntrouvable(reply);
        }

        if (overBudget) {
          return sendPayloadTooLarge(reply, 'Use the resumable upload for files this large', { code: 'USE_RESUMABLE_UPLOAD' });
        }

        logger.debug('Files received', { count: files.length });

        if (files.length === 0) {
          return sendBadRequest(reply, 'No files provided');
        }

        if (isAnonymous && authContext.participantId) {
          const shareLink = await prisma.conversationShareLink.findUnique({
            where: { id: authContext.anonymousUser?.shareLinkId },
            select: {
              allowAnonymousFiles: true,
              allowAnonymousImages: true,
              allowedAttachmentKinds: true,
              conversation: { select: { identifier: true } },
            },
          });

          if (!shareLink) {
            // #4856 — le lien recherché ici est celui de la SESSION anonyme
            // de l'appelant, jamais celui d'un tiers : rien à cacher.
            return sendNotFound(reply, 'Share link not found');
          }

          // Round 1 sécurité (task-1-fix-round-1) : la classification ne se
          // fie plus SEULEMENT au `Content-Type` déclaré (en-tête multipart
          // fourni par le client, jamais vérifié) — elle se MÉRITE par les
          // octets, dans les limites décrites en tête de `ContentSignature.ts`
          // (préfixe structurel, pas un parseur de conteneur — round 2). Un
          // type déclaré dont la signature ne correspond à aucun conteneur
          // connu retombe dans la branche « fichier », la plus stricte.
          // `classifyAnonymousAttachment` est la décision UNIQUE, partagée
          // avec `routes/uploads/tus-handler.ts`, pour que les deux chemins
          // d'upload ne puissent pas diverger (round 2, Critical 1).
          //
          // #10001 — quand le lien liste ses familles (ou que sa conversation
          // les plafonne, World Wide), la décision lit le fichier ENTIER et son
          // NOM, et rend un code stable que les clients localisent.
          for (const file of files) {
            const verdict = classifyAnonymousAttachment(file.mimeType, file.buffer, shareLink, { fileName: file.filename });
            if (verdict.allowed === false) {
              return sendGuestAttachmentRefusal(reply, verdict);
            }
          }
        }

        // #6604 — même famille que #6557 : un refus de DEMANDE (type non
        // admis, taille excessive) ne doit ni disparaître en silence
        // (`uploadMultiple` avale les erreurs PAR FICHIER pour rester
        // résilient à un échec de traitement isolé, et les rend dans `failed` — ce n'est pas le même
        // contrat qu'un refus D'ADMISSION, qui doit être vu par l'appelant)
        // ni dégénérer en 500 générique si une exception nue s'échappait
        // ailleurs. Validé AVANT tout octet écrit, pour tous les fichiers du
        // lot : un seul fichier refusé refuse l'ENSEMBLE de la requête,
        // plutôt que de publier une réponse 200 partielle qui ne dit pas ce
        // qui manque (#6603).
        // #11266 — la limite de taille est celle du RÔLE de l'appelant.
        const role = uploaderRole(isAnonymous);
        for (const file of files) {
          const validation = attachmentService.validateFile(file, role);
          if (!validation.valid) {
            if (validation.code === 'FILE_TOO_LARGE') {
              return sendPayloadTooLarge(reply, validation.error);
            }
            return sendUnsupportedMediaType(reply, validation.error);
          }
        }

        // #11266 — le quota du jour, avant tout octet écrit ; compté après succès.
        const incomingBytes = files.reduce((total, file) => total + file.size, 0);
        const quotaRefusal = dailyQuotaRefusal(await uploadQuota.check({ userId, role, incomingBytes }));
        if (quotaRefusal) {
          reply.header('Retry-After', String(quotaRefusal.retryAfterSeconds));
          return sendError(reply, quotaRefusal.status, quotaRefusal.message, { code: quotaRefusal.code });
        }

        const { uploaded, failed } = await attachmentService.uploadMultiple(
          files,
          userId,
          isAnonymous,
          undefined,
          metadataMap.size > 0 ? metadataMap : undefined
        );
        // Aucune pièce gardée : c'est un échec, jamais un succès vide.
        if (uploaded.length === 0) throw failed[0]?.error;

        const lost = new Set(failed.map(({ index }) => index));
        await uploadQuota.record({ userId, bytes: files.reduce((total, file, index) => (lost.has(index) ? total : total + file.size), 0) });
        // #21184 — un enregistrement au-delà de son plafond est tracé, jamais refusé.
        uploaded.forEach((result) => traceCaptureOverLimit(result, captureClientFacts(request.headers)));

        return sendSuccess(reply, {
          attachments: uploaded,
          ...(failed.length > 0 && { failed: failed.map(({ index, error }) => ({ index, code: typedErrorResponse(error)?.code ?? 'PROCESSING_FAILED' })) }),
        });
      } catch (error) {
        if (isTooManyFiles(error) || isFileSizeOverflow(error)) {
          return sendPayloadTooLarge(reply, isTooManyFiles(error) ? `At most ${MAX_DIRECT_UPLOAD_FILES} files per request` : 'File too large');
        }
        const refusal = typedErrorResponse(error);
        if (refusal) return sendError(reply, refusal.statusCode, refusal.message, { code: refusal.code });
        logger.error('Error uploading files', error as Error);
        return sendInternalError(reply, 'Error uploading files');
      }
    }
  );

  /**
   * POST /attachments/upload-text
   * Crée un fichier texte à partir du contenu
   */
  fastify.post(
    '/attachments/upload-text',
    {
      onRequest: [authOptional],
      schema: {
        description: 'Create a text file attachment from provided content. Useful for BubbleStream and text-based messaging. The content is stored as a .txt file and treated as a standard attachment.',
        tags: ['attachments'],
        summary: 'Create text file attachment',
        body: {
          type: 'object',
          required: ['content'],
          properties: {
            content: {
              type: 'string',
              description: 'Text content to save as a file',
              // Barrière de schéma peu coûteuse : AJV compte des POINTS DE
              // CODE Unicode, pas des octets — cette valeur ne borne donc PAS
              // la taille réelle en octets (jusqu'à ×4 en pire cas avec des
              // caractères astraux, voir le commentaire de
              // `MAX_TEXT_ATTACHMENT_LENGTH` ci-dessus). Elle rejette
              // seulement, tôt et à coût nul, un contenu manifestement
              // démesuré avant l'appel au service ; le plafond RÉEL est
              // vérifié en octets dans le handler ci-dessous.
              maxLength: MAX_TEXT_ATTACHMENT_LENGTH,
            },
            messageId: {
              type: 'string',
              description: 'Optional message ID to associate with this attachment'
            },
          },
        },
        response: {
          200: {
            description: 'Text attachment created successfully',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  attachment: messageAttachmentSchema
                }
              }
            }
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          403: {
            description: 'Forbidden - anonymous users without file upload permission',
            ...errorResponseSchema
          },
          // #4856 — même verdict que sur `/attachments/upload` : le lien de
          // partage recherché est celui de la session anonyme appelante.
          404: {
            description: 'The share link this anonymous session was authenticated with no longer exists',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const authContext = (request as UnifiedAuthRequest).authContext;
        if (!authContext || !authContext.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const { content, messageId } = request.body as UploadTextBody;

        // task-1-fix-round-4 — plafond RÉEL, en octets : `Buffer.byteLength`
        // mesure exactement ce que `Buffer.from(content, 'utf-8')` produira
        // (AttachmentService.createTextAttachment), contrairement au
        // `maxLength` du schéma ci-dessus qui ne borne que des points de code.
        const contentByteLength = Buffer.byteLength(content, 'utf-8');
        if (contentByteLength > MAX_TEXT_ATTACHMENT_LENGTH) {
          return sendBadRequest(
            reply,
            `Content exceeds maximum size of ${MAX_TEXT_ATTACHMENT_LENGTH} bytes (received ${contentByteLength} bytes)`
          );
        }

        const userId = authContext.userId;
        const isAnonymous = authContext.isAnonymous;

        // task-1-fix-round-3, I2 — AVANT : ce point d'entrée ne vérifiait QUE
        // `isAuthenticated`, jamais `allowAnonymousFiles`. Un invité anonyme
        // sur un lien « pas de fichiers » persistait donc jusqu'à ~50 Mo de
        // texte (limite globale du serveur, `bodyLimit`) en un seul appel
        // REST documenté — le contournement le plus simple des trois vus sur
        // ce chantier, sans rien forger.
        //
        // Décision produit : contrairement à un message VOCAL (round 1 —
        // exempté de `allowAnonymousFiles`/`allowAnonymousImages` car borné
        // par la durée d'enregistrement et vérifié par signature, donc jamais
        // réutilisable pour du stockage en vrac), un texte déposé ici n'a
        // AUCUNE borne naturelle de taille ni de forme : c'est un fichier
        // `.txt` arbitraire, exactement ce que `allowAnonymousFiles: false`
        // existe pour empêcher. Il suit donc le droit de FICHIER, pas le
        // droit d'écrire un message — même garde que `POST /attachments/upload`.
        if (isAnonymous && authContext.participantId) {
          const shareLink = await prisma.conversationShareLink.findUnique({
            where: { id: authContext.anonymousUser?.shareLinkId },
            select: { allowAnonymousFiles: true, allowAnonymousImages: true, allowedAttachmentKinds: true, conversation: { select: { identifier: true } } },
          });

          if (!shareLink) {
            // #4856 — comme sur `/attachments/upload` : c'est le lien de la
            // session anonyme appelante, jamais celui d'un tiers.
            return sendNotFound(reply, 'Share link not found');
          }

          // #10001 — un lien qui liste ses familles décide seul : le texte
          // déposé ici est un `.txt`, et passe la même garde que s'il avait
          // été téléversé (UTF-8, aucun caractère de contrôle).
          if (guestAttachmentKindsOf(shareLink) !== null) {
            const verdict = classifyAnonymousAttachment('text/plain', Buffer.from(content, 'utf-8'), shareLink, { fileName: 'text.txt' });
            if (verdict.allowed === false) {
              return sendGuestAttachmentRefusal(reply, verdict);
            }
          } else if (!shareLink.allowAnonymousFiles) {
            return sendForbidden(reply, 'File uploads are not allowed for anonymous users on this conversation');
          }
        }

        if (messageId && !(await messageOpenedByHistory(prisma, historyReaderFromAuthContext(authContext), messageId))) {
          return sendNotFound(reply, 'Message not found', { code: 'MESSAGE_NOT_FOUND' });
        }

        // #9927 — un fichier rattaché à un message EXISTANT paraît dans sa
        // conversation : dans Meeshy Global, un mineur déclaré ne l'y ajoute
        // pas. Sans `messageId`, le fichier n'entre dans aucune conversation
        // tant qu'un envoi ne l'y porte, et l'envoi a sa propre garde.
        if (messageId && !isAnonymous) {
          const target = await prisma.message.findFirst({
            where: { id: messageId },
            select: { conversation: { select: { type: true } } },
          });
          const minorInGlobal = await refusesMinorInConversationOfType(prisma, {
            conversationType: target?.conversation?.type,
            userId,
            now: new Date(),
          });
          if (minorInGlobal) {
            return sendForbidden(reply, MINOR_GLOBAL_REFUSAL_MESSAGE, { code: GLOBAL_ADULTS_ONLY_CODE });
          }
        }

        const result = await attachmentService.createTextAttachment(
          content,
          userId,
          isAnonymous,
          messageId
        );

        return sendSuccess(reply, { attachment: result });
      } catch (error: any) {
        logger.error('Error creating text attachment', error as Error);
        return sendInternalError(reply, 'Error creating text attachment');
      }
    }
  );
}
