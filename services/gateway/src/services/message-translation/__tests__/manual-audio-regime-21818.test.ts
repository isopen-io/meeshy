/**
 * #21818 — une transcription ou une traduction audio demandée déclare au translator le même régime que le traitement automatique.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { MessageTranslationService } from '../MessageTranslationService';

type Row = Record<string, unknown>;

const PIECE = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const ordinary = {
  conversationId: 'c', senderId: 'p', encryptionMode: null, isViewOnce: false, isBlurred: false, effectFlags: 0,
  expiresAt: null, ephemeralDuration: null, conversation: { encryptionMode: null },
};

const selected = (row: Row, select: Row): Row => Object.fromEntries(
  Object.entries(select).filter(([key]) => key in row).map(([key, asked]) => [
    key,
    typeof asked === 'object' && row[key] !== null ? selected(row[key] as Row, (asked as { select: Row }).select) : row[key],
  ]),
);

const services: MessageTranslationService[] = [];

function serviceFor(message: Row | null) {
  const piece = {
    id: PIECE, messageId: 'm', fileName: 'memo.m4a', filePath: 'memo.m4a', fileUrl: '/f', duration: 1, mimeType: 'audio/mp4',
    metadata: null, uploadedBy: 'u', message,
  };
  const prisma = {
    messageAttachment: { findUnique: async ({ select }: { select: Row }) => selected(piece, select) },
    participant: { findUnique: async () => ({ userId: 'u' }) },
  };
  const service = new MessageTranslationService(prisma as unknown as PrismaClient);
  services.push(service);
  const transcription = jest.fn(async (_request: Row) => 'task');
  const translation = jest.spyOn(service, 'processAudioAttachment').mockResolvedValue('task');
  Object.assign(service, { zmqClient: { sendTranscriptionOnlyRequest: transcription, close: async () => undefined } });
  return { service, transcription, translation };
}

async function declaredRegimes(message: Row | null) {
  const { service, transcription, translation } = serviceFor(message);
  await service.transcribeAttachment(PIECE);
  const transcribed = transcription.mock.calls[0]?.[0].atRest;
  if (!message) return [transcribed];
  await service.translateAttachment(PIECE);
  return [transcribed, translation.mock.calls[0]?.[0].atRest];
}

describe('le régime d’un traitement audio demandé', () => {
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
  });

  it('un vocal ordinaire n’est pas protégé', async () => {
    expect(await declaredRegimes(ordinary)).toEqual([undefined, undefined]);
  });

  it.each<readonly [string, Row]>([
    ['message server', { encryptionMode: 'server' }],
    ['message hybrid', { encryptionMode: 'hybrid' }],
    ['message d’avant l’activation, conversation server', { conversation: { encryptionMode: 'server' } }],
    ['message en vue unique', { isViewOnce: true }],
    ['message éphémère', { expiresAt: new Date(Date.now() + 3_600_000), ephemeralDuration: 3_600 }],
  ])('%s : la tâche est protégée', async (_name, message) => {
    expect(await declaredRegimes({ ...ordinary, ...message })).toEqual([true, true]);
  });

  it('une pièce sans porteur lu : la tâche est protégée', async () => {
    expect(await declaredRegimes(null)).toEqual([true]);
  });
});
