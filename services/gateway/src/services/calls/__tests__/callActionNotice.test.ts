/**
 * #24124 — ce qui se fait pendant un appel s'inscrit dans sa conversation : un
 * avis système `call-action`, attribué à l'acteur résolu par le serveur, qui ne
 * fait pas remonter la conversation et ne rejette jamais.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { parseCallActionNotice } from '@meeshy/shared/utils/call-action-notice';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { callActionNotifier, noticingCaptureJournal } from '../callActionNotice';
import type { CallCaptureJournal } from '../callCaptureJournal';

const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439022';
const KARIM = { id: '507f1f77bcf86cd799439033', displayName: 'Karim', userId: '507f1f77bcf86cd799439044' };

type World = {
  readonly call?: { conversationId: string } | null;
  readonly participant?: typeof KARIM | null;
  readonly existing?: { id: string } | null;
  readonly create?: jest.Mock;
};

function world(options: World = {}) {
  const create = options.create ?? jest.fn<any>().mockImplementation(async ({ data }: any) => ({ id: 'msg-1', createdAt: new Date(), ...data }));
  const participantFindFirst = jest.fn<any>().mockResolvedValue(options.participant === undefined ? KARIM : options.participant);
  const messageFindFirst = jest.fn<any>().mockResolvedValue(options.existing ?? null);
  const conversationUpdate = jest.fn<any>().mockResolvedValue(undefined);
  const broadcast = jest.fn<any>().mockResolvedValue(undefined);
  const prisma = {
    callSession: { findUnique: jest.fn<any>().mockResolvedValue(options.call === undefined ? { conversationId: CONV_ID } : options.call) },
    participant: { findFirst: participantFindFirst, findMany: jest.fn<any>().mockResolvedValue([]) },
    message: { create, findFirst: messageFindFirst, updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    conversation: { update: conversationUpdate, count: jest.fn<any>().mockResolvedValue(0), findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: null }) },
  };
  const notify = callActionNotifier({ prisma: prisma as never, broadcast: () => broadcast });
  return { notify, create, participantFindFirst, messageFindFirst, conversationUpdate, broadcast };
}

const writtenData = (create: jest.Mock): Record<string, unknown> => (create.mock.calls[0][0] as { data: Record<string, unknown> }).data;

describe('callActionNotifier (#24124)', () => {
  it('inscrit une capture d’écran dans la conversation de l’appel, au nom de son auteur', async () => {
    const w = world();
    await w.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screenshot' });

    const data = writtenData(w.create);
    expect(data).toMatchObject({ conversationId: CONV_ID, senderId: KARIM.id, messageType: 'system', content: 'Karim a fait une capture d’écran de l’appel' });
    expect(parseCallActionNotice(data.metadata)).toEqual({ kind: 'call-action', actor: { participantId: KARIM.id, displayName: 'Karim' }, action: 'screenshot', callId: CALL_ID });
    expect(w.participantFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: KARIM.id, conversationId: CONV_ID, ...PARTICIPATION_VIVANTE } }));
    expect(w.broadcast).toHaveBeenCalledTimes(1);
  });

  it('ne fait pas remonter la conversation : l’horloge du fil ne bouge pas', async () => {
    const w = world();
    await w.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screen-share' });
    expect(w.create).toHaveBeenCalledTimes(1);
    expect(w.conversationUpdate).not.toHaveBeenCalled();
  });

  it('écrit chaque occurrence : la ré-annonce d’un partage est écartée en amont, par le journal (directive du 2026-12-16)', async () => {
    const w = world();
    await w.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screen-recording' });
    await w.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screen-recording-stopped' });
    await w.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screen-recording' });
    expect(w.create).toHaveBeenCalledTimes(3);
    expect(w.messageFindFirst).not.toHaveBeenCalled();
    expect(writtenData(w.create).clientMessageId).toBeUndefined();
    expect((w.create.mock.calls[1][0] as { data: { content: string } }).data.content).toBe('Karim a arrêté l’enregistrement d’écran de l’appel');
  });

  it('écrit chaque moment de l’enregistrement consenti, l’acteur résolu par son compte', async () => {
    const w = world();
    await w.notify({ callId: CALL_ID, actor: { userId: KARIM.userId }, action: 'call-recording-started' });
    expect(w.participantFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: KARIM.userId, conversationId: CONV_ID, ...PARTICIPATION_VIVANTE } }));
    expect(writtenData(w.create)).toMatchObject({ content: 'Karim a lancé l’enregistrement de l’appel' });
  });

  it('se tait sur un appel inconnu ou un acteur absent de la conversation', async () => {
    const unknownCall = world({ call: null });
    await unknownCall.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screenshot' });
    const stranger = world({ participant: null });
    await stranger.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screenshot' });
    expect(unknownCall.create).not.toHaveBeenCalled();
    expect(stranger.create).not.toHaveBeenCalled();
  });

  it('ne rejette jamais : l’avis est l’accessoire du geste', async () => {
    const w = world({ create: jest.fn<any>().mockRejectedValue(new Error('mongo down')) });
    await expect(w.notify({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screenshot' })).resolves.toBeUndefined();
  });
});

describe('noticingCaptureJournal (#24124)', () => {
  const journal = (written: boolean): CallCaptureJournal => ({
    screenCaptureStarted: jest.fn<any>().mockResolvedValue(written),
    callRecording: jest.fn<any>().mockResolvedValue(written),
    mediaChanged: jest.fn<any>().mockResolvedValue(written),
    list: jest.fn<any>().mockResolvedValue([]),
  });

  it('inscrit dans la conversation ce que le journal de l’appel vient d’écrire, et rend son verdict', async () => {
    const notify = jest.fn<any>().mockResolvedValue(undefined);
    const noticing = noticingCaptureJournal(journal(true), notify);

    await expect(noticing.screenCaptureStarted({ callId: CALL_ID, participantId: KARIM.id, userId: KARIM.userId, kind: 'screenshot' })).resolves.toBe(true);
    await expect(noticing.callRecording({ callId: CALL_ID, userId: KARIM.userId, kind: 'call-recording-stopped' })).resolves.toBe(true);

    expect(notify).toHaveBeenNthCalledWith(1, { callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screenshot' });
    expect(notify).toHaveBeenNthCalledWith(2, { callId: CALL_ID, actor: { userId: KARIM.userId }, action: 'call-recording-stopped' });
  });

  it('distingue l’enregistrement d’écran de la capture d’écran', async () => {
    const notify = jest.fn<any>().mockResolvedValue(undefined);
    await noticingCaptureJournal(journal(true), notify).screenCaptureStarted({ callId: CALL_ID, participantId: KARIM.id, userId: KARIM.userId, kind: 'recording' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ action: 'screen-recording' }));
  });

  it('se tait quand le journal n’a rien écrit (doublon de 5 s) ou qu’un arrêt n’a pas d’auteur', async () => {
    const notify = jest.fn<any>().mockResolvedValue(undefined);
    await noticingCaptureJournal(journal(false), notify).screenCaptureStarted({ callId: CALL_ID, participantId: KARIM.id, userId: KARIM.userId, kind: 'screenshot' });
    await noticingCaptureJournal(journal(true), notify).callRecording({ callId: CALL_ID, userId: null, kind: 'call-recording-stopped' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('inscrit le début et l’arrêt d’un partage, et l’arrêt d’un enregistrement d’écran, que le journal vient d’écrire', async () => {
    const notify = jest.fn<any>().mockResolvedValue(undefined);
    const noticing = noticingCaptureJournal(journal(true), notify);
    const karim = { callId: CALL_ID, participantId: KARIM.id, userId: KARIM.userId } as const;
    await expect(noticing.mediaChanged({ ...karim, kind: 'screen-share-started' })).resolves.toBe(true);
    await noticing.mediaChanged({ ...karim, kind: 'screen-share-stopped' });
    await noticing.mediaChanged({ ...karim, kind: 'recording-stopped' });
    expect(notify.mock.calls.map(([input]) => (input as { action: string }).action)).toEqual(['screen-share', 'screen-share-stopped', 'screen-recording-stopped']);
    expect(notify).toHaveBeenCalledWith({ callId: CALL_ID, actor: { participantId: KARIM.id }, action: 'screen-share' });
  });

  it('garde le micro et la caméra au seul journal de l’appel, jamais dans la conversation', async () => {
    const notify = jest.fn<any>().mockResolvedValue(undefined);
    const noticing = noticingCaptureJournal(journal(true), notify);
    const karim = { callId: CALL_ID, participantId: KARIM.id, userId: KARIM.userId } as const;
    for (const kind of ['audio-off', 'audio-on', 'video-off', 'video-on'] as const) {
      await expect(noticing.mediaChanged({ ...karim, kind })).resolves.toBe(true);
    }
    expect(notify).not.toHaveBeenCalled();
  });

  it('se tait quand le journal a écarté une ré-annonce', async () => {
    const notify = jest.fn<any>().mockResolvedValue(undefined);
    await noticingCaptureJournal(journal(false), notify).mediaChanged({ callId: CALL_ID, participantId: KARIM.id, userId: KARIM.userId, kind: 'screen-share-started' });
    expect(notify).not.toHaveBeenCalled();
  });
});
