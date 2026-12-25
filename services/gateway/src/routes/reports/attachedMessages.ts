import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ReportAttachedPeriod, ReportAttachmentRequest, ReportCapabilities, ReportDeclaredMessage } from '@meeshy/shared/types/report';
import { isReportPeriodSeconds, REPORT_ATTACHMENT_BOUNDS, REPORT_PERIODS_SECONDS } from '@meeshy/shared/utils/lapsed-message-retention';
import { evidencePolicy } from '../../services/evidence/evidencePolicy';
import { attachToReport, type EvidenceOrder } from '../../services/evidence/reportEvidence';
import { reportEvidenceBudget } from '../../services/evidence/reportEvidenceBudget';
import { gatewayKeyring } from '../../services/messaging/atRestTranslationSource';
import { uploadRootFromEnv } from '../../services/messaging/sealMessageAttachments';
import { clientRateKey } from '../../utils/client-rate-key';
import { logError } from '../../utils/logger';
import { lecteur, type Signalant } from './target';

/**
 * Les messages qu'un signalement emporte (#26336, #19351) : ce que la route
 * accepte, ce qu'elle annonce, et le geste. Ce qui se joint ou non est la loi de
 * `services/evidence/reportEvidence.ts`.
 */

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/** Un identifiant se garde sous UNE écriture : « déjà signalé ? » se demande par égalité. */
export const identifiantCanonique = (valeur: string): string => (OBJECT_ID.test(valeur) ? valeur.toLowerCase() : valeur);

const objectId = z.string().regex(OBJECT_ID).transform(identifiantCanonique);

const periode = z
  .object({ conversationId: objectId, seconds: z.number().refine(isReportPeriodSeconds) })
  .transform(({ conversationId, seconds }): ReportAttachedPeriod => ({ conversationId, seconds }));

const texteRecopie = z
  .object({
    messageId: objectId,
    text: z.string().max(REPORT_ATTACHMENT_BOUNDS.declaredTextLength).refine((text) => text.trim() !== ''),
  })
  .transform(({ messageId, text }): ReportDeclaredMessage => ({ messageId, text }));

export const piecesDuSignalement = {
  attachedMessageIds: z.array(objectId).max(REPORT_ATTACHMENT_BOUNDS.messageIds).optional(),
  attachedPeriod: periode.optional(),
  declaredMessages: z.array(texteRecopie).max(REPORT_ATTACHMENT_BOUNDS.declaredTexts).optional(),
};

export const capabilitiesSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      properties: {
        attachedMessages: {
          type: 'object',
          nullable: true,
          properties: { max: { type: 'integer' }, periods: { type: 'array', items: { type: 'integer' } } },
        },
      },
    },
  },
} as const;

export const reportCapabilities = (): ReportCapabilities => ({
  attachedMessages: evidencePolicy().takesReportEvidence
    ? { max: REPORT_ATTACHMENT_BOUNDS.messageIds, periods: REPORT_PERIODS_SECONDS }
    : null,
});

/** Le signalement est déjà écrit : une pièce qui ne se joint pas ne le défait jamais. */
export async function joindreLesMessages(
  fastify: FastifyInstance,
  request: FastifyRequest,
  { report, signalant, pieces }: {
    readonly report: EvidenceOrder['report'];
    readonly signalant: Signalant;
    readonly pieces: ReportAttachmentRequest;
  },
): Promise<number> {
  const reader = lecteur(signalant);
  if (!reader || !evidencePolicy().takesReportEvidence) return 0;
  try {
    const { prisma } = fastify;
    const budget = reportEvidenceBudget(fastify, reader.kind === 'user' ? `user:${reader.userId}` : clientRateKey(request));
    return await attachToReport(
      { prisma, keyring: gatewayKeyring(prisma), uploadRoot: uploadRootFromEnv(), budget },
      { report, reader, attachments: pieces },
    );
  } catch (error) {
    logError(fastify.log, 'Attach messages to report error:', error);
    return 0;
  }
}
