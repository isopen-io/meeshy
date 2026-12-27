/**
 * #26558 — la bio traduite s'annonce, que le service naisse avant ou après le branchement de l'annonce.
 *
 * L'annonce se branche au démarrage, à part du service : oubliée, une traduction se rangerait sans qu'aucune fiche
 * ouverte ne se relise. Que `server.ts` l'appelle est gardé par `root-mounted-surfaces.test.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { EventEmitter } from 'events';

const zmq = { client: null as EventEmitter | null };
jest.mock('../../ZmqSingleton', () => ({
  ...jest.requireActual<object>('../../ZmqSingleton'),
  ZMQSingleton: { getInstanceSync: () => zmq.client },
}));
const mockAnnounce = jest.fn<(fastify: unknown, params: { userId: string }) => Promise<void>>(async () => undefined);
jest.mock('../../notifications/profile-changed', () => ({
  ...jest.requireActual<object>('../../notifications/profile-changed'),
  announceProfileChanged: (fastify: unknown, params: { userId: string }) => mockAnnounce(fastify, params),
}));
jest.mock('../../CacheStore', () => ({
  ...jest.requireActual<object>('../../CacheStore'),
  getCacheStore: () => ({ setnx: async () => { throw new Error('verrou injoignable : annonce aussitôt'); } }),
}));

const AUTEUR = '507f1f77bcf86cd799439011';
const BIO = 'Je suis une designeuse et je vis à Lyon.';
const passerelle = {
  prisma: {
    user: { findUnique: async () => ({ bio: BIO }) },
    $runCommandRaw: async () => ({ ok: 1, n: 1 }),
  },
};

const chargerLeProcessus = async () => {
  const annonce = await import('../translatedBioAnnounce');
  const { bioSourceHash } = await import('../bioTranslation');
  return { ...annonce, bioSourceHash };
};

const traductionRevenue = (sourceHash: string) => {
  zmq.client?.emit('translationCompleted', {
    type: 'translation_completed', taskId: 't', targetLanguage: 'it', timestamp: 0,
    result: { messageId: `user-bio:${AUTEUR}:${sourceHash}`, translatedText: 'Sono una designer.' },
  });
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
};

describe('l’annonce d’une bio traduite, branchée à part du service', () => {
  beforeEach(() => {
    jest.resetModules();
    mockAnnounce.mockClear();
    zmq.client = new EventEmitter();
  });

  it.each([
    ['branchée avant le service (démarrage)', true],
    ['branchée après lui', false],
  ])('%s : la fiche du sujet s’annonce', async (_cas, avant) => {
    const { announceTranslatedBios, startBioTranslation, bioSourceHash } = await chargerLeProcessus();
    if (avant) announceTranslatedBios(passerelle as never);
    expect(startBioTranslation(passerelle as never)).not.toBeNull();
    if (!avant) announceTranslatedBios(passerelle as never);

    await traductionRevenue(bioSourceHash(BIO));

    expect(mockAnnounce.mock.calls).toEqual([[passerelle, { userId: AUTEUR }]]);
  });

  it('le translator absent au démarrage : le service né plus tard, à la lecture d’une fiche, annonce aussi', async () => {
    zmq.client = null;
    const { announceTranslatedBios, startBioTranslation, bioSourceHash } = await chargerLeProcessus();
    announceTranslatedBios(passerelle as never);
    expect(startBioTranslation(passerelle as never)).toBeNull();

    zmq.client = new EventEmitter();
    expect(startBioTranslation(passerelle as never)).not.toBeNull();
    await traductionRevenue(bioSourceHash(BIO));

    expect(mockAnnounce.mock.calls).toEqual([[passerelle, { userId: AUTEUR }]]);
  });
});
