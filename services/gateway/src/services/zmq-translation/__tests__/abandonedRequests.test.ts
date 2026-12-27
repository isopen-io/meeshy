/**
 * Un service qui rend la main à SON échéance ne laisse rien repartir derrière
 * lui. Le client gardait son propre délai (cinq envois sur 150 s) : une analyse
 * de voix de 2 Mo, abandonnée à 30 s, repartait encore quatre fois (#26467).
 *
 * Le traducteur est ici vivant et répond aux pings : il est lent, pas mort.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { translatorNetwork } from './helpers/translatorNetwork';

jest.mock('zeromq', () => jest.requireActual<typeof import('./helpers/translatorNetwork')>('./helpers/translatorNetwork').zeromqDouble);

import { ZmqTranslationClient } from '../ZmqTranslationClient';
import { AudioTranslateService } from '../../AudioTranslateService';
import { VoiceProfileService } from '../../VoiceProfileService';
import { translateTextDirectly } from '../../message-translation/directTextTranslation';
import { TranslationStats } from '../../message-translation/TranslationStats';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const audio = { audioData: Buffer.from('voix').toString('base64'), audioFormat: 'm4a' };

const adult = { id: 'u1', birthDate: new Date('1990-05-15'), voiceProfileConsentAt: new Date(), voiceCloningEnabledAt: new Date(), voiceModel: null };

const prismaWith = (voiceModel: Record<string, unknown> | null) =>
  ({
    user: { findUnique: async () => adult },
    userVoiceModel: { findUnique: async () => voiceModel },
  }) as unknown as PrismaClient;

const sentCount = (type: string) => translatorNetwork.read.filter((message) => message.type === type).length;

let client: ZmqTranslationClient;

/** Le résultat d'un appel, sans qu'un rejet précoce échappe au témoin. */
const settle = <T>(call: Promise<T>) => call.then((value) => ({ value }), (error: Error & { code?: string }) => ({ error }));

beforeEach(async () => {
  jest.useFakeTimers();
  translatorNetwork.reset();
  client = new ZmqTranslationClient('127.0.0.1', 5555, 5558);
  await client.initialize();
});

afterEach(async () => {
  await client.close();
  jest.useRealTimers();
});

describe('Une demande abandonnée par son appelant ne repart jamais', () => {
  it('analyse de voix : une demande, abandonnée à 30 s', async () => {
    const outcome = settle(new AudioTranslateService(new Proxy({}, {}) as PrismaClient, client).analyzeVoice('u1', { audioBase64: audio.audioData }));

    await jest.advanceTimersByTimeAsync(30 * SECOND);
    expect(await outcome).toMatchObject({ error: { message: 'Request timeout' } });

    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(sentCount('voice_analyze')).toBe(1);
    expect(client.getPendingRequestsCount()).toBe(0);
  });

  it('création de profil vocal : une demande, et l échec que l appelant connaît déjà', async () => {
    const outcome = settle(new VoiceProfileService(prismaWith(null), client).registerProfile('u1', audio));

    await jest.advanceTimersByTimeAsync(60 * SECOND);
    expect(await outcome).toEqual({ value: { success: false, error: 'ZMQ request timeout', errorCode: 'REGISTRATION_FAILED' } });

    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(sentCount('voice_profile_analyze')).toBe(1);
    expect(client.getPendingRequestsCount()).toBe(0);
  });

  it('recalage de profil vocal : une demande, et l échec que l appelant connaît déjà', async () => {
    const outcome = settle(new VoiceProfileService(prismaWith({ id: 'v1', user: adult }), client).calibrateProfile('u1', audio));

    await jest.advanceTimersByTimeAsync(60 * SECOND);
    expect(await outcome).toEqual({ value: { success: false, error: 'ZMQ request timeout', errorCode: 'CALIBRATION_FAILED' } });

    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(sentCount('voice_profile_analyze')).toBe(1);
    expect(client.getPendingRequestsCount()).toBe(0);
  });

  it('traduction directe d un texte : une demande, abandonnée à 10 s', async () => {
    const outcome = settle(
      translateTextDirectly(
        { zmqClient: client, stats: new TranslationStats(), normalizeSourceLanguage: (language) => language },
        { text: 'Où est la gare ?', sourceLanguage: 'fr', targetLanguage: 'en', modelType: 'basic' },
      ),
    );

    await jest.advanceTimersByTimeAsync(10 * SECOND);
    expect(await outcome).toMatchObject({ value: { modelType: 'fallback' } });

    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(sentCount('translation')).toBe(1);
    expect(client.getPendingRequestsCount()).toBe(0);
  });
});

describe('Ce qui ne change pas', () => {
  it('la traduction synchrone d un vocal garde son échéance longue et son envoi unique', async () => {
    const outcome = settle(client.sendVoiceAPIRequest({ type: 'voice_translate', taskId: 'long', userId: 'u1', audioBase64: 'AAAA', targetLanguages: ['en'] }, { retryEnabled: false, timeoutMs: SECOND }));
    await outcome;

    await jest.advanceTimersByTimeAsync(14 * MINUTE);
    expect(client.getPendingRequestsCount()).toBe(1);

    await jest.advanceTimersByTimeAsync(2 * MINUTE);
    expect(client.getPendingRequestsCount()).toBe(0);
    expect(sentCount('voice_translate')).toBe(1);
  });

  it('sans échéance d appelant, une demande de voix est encore renvoyée', async () => {
    await client.sendVoiceAPIRequest({ type: 'voice_health', taskId: 'court', userId: 'u1' });

    await jest.advanceTimersByTimeAsync(3 * MINUTE);

    expect(sentCount('voice_health')).toBe(5);
  });
});
