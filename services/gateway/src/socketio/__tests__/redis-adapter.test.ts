/**
 * attachSocketIORedisAdapter — wiring tests (#3723)
 *
 * Mocks ioredis and @socket.io/redis-adapter so the WIRING (which Redis
 * clients get built, whether io.adapter() is called, cleanup) is exercised
 * without a real Redis server. The actual cross-instance broadcast behavior
 * is proven separately by a real Redis integration test
 * (src/__tests__/integration/redis-adapter-cross-instance.integration.test.ts) —
 * this suite cannot prove that two instances actually fan out events to each
 * other, only that the adapter is correctly attached/detached.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

jest.mock('../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

const mockPubClient = {
  on: jest.fn<any>().mockReturnThis(),
  off: jest.fn<any>().mockReturnThis(),
  disconnect: jest.fn<any>(),
  duplicate: jest.fn<any>(),
};
const mockSubClient = {
  on: jest.fn<any>().mockReturnThis(),
  off: jest.fn<any>().mockReturnThis(),
  disconnect: jest.fn<any>(),
};
mockPubClient.duplicate.mockReturnValue(mockSubClient);

const RedisCtor = jest.fn<any>().mockImplementation(() => mockPubClient);
jest.mock('ioredis', () => RedisCtor);

const mockAdapterInstance = { __brand: 'redis-adapter' };
const createAdapterMock = jest.fn<any>().mockReturnValue(mockAdapterInstance);
jest.mock('@socket.io/redis-adapter', () => ({ createAdapter: createAdapterMock }));

import { attachSocketIORedisAdapter, hasSocketIOClusterAdapter } from '../redis-adapter';

function fakeIO() {
  return { adapter: jest.fn() };
}

describe('attachSocketIORedisAdapter', () => {
  const originalEnv = process.env.REDIS_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPubClient.duplicate.mockReturnValue(mockSubClient);
    delete process.env.REDIS_URL;
  });

  afterAll(() => {
    if (originalEnv === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalEnv;
  });

  it('stays on the in-memory adapter when no Redis URL is configured (single-instance behavior unchanged)', () => {
    const io = fakeIO();

    const handle = attachSocketIORedisAdapter(io as any);

    expect(handle).toBeNull();
    expect(io.adapter).not.toHaveBeenCalled();
    expect(RedisCtor).not.toHaveBeenCalled();
  });

  it('attaches the Redis adapter built from a pub/sub pair when a URL is passed explicitly', () => {
    const io = fakeIO();

    const handle = attachSocketIORedisAdapter(io as any, 'redis://explicit:6379');

    expect(RedisCtor).toHaveBeenCalledWith('redis://explicit:6379', expect.any(Object));
    expect(mockPubClient.duplicate).toHaveBeenCalledTimes(1);
    expect(createAdapterMock).toHaveBeenCalledWith(mockPubClient, mockSubClient);
    expect(io.adapter).toHaveBeenCalledWith(mockAdapterInstance);
    expect(handle).not.toBeNull();
  });

  it('falls back to process.env.REDIS_URL when no URL argument is given', () => {
    process.env.REDIS_URL = 'redis://from-env:6379';
    const io = fakeIO();

    attachSocketIORedisAdapter(io as any);

    expect(RedisCtor).toHaveBeenCalledWith('redis://from-env:6379', expect.any(Object));
    expect(io.adapter).toHaveBeenCalledWith(mockAdapterInstance);
  });

  describe('nombre de passerelles déclaré', () => {
    const declared = process.env.GATEWAY_INSTANCES;
    afterEach(() => {
      if (declared === undefined) delete process.env.GATEWAY_INSTANCES;
      else process.env.GATEWAY_INSTANCES = declared;
    });

    it('une seule passerelle déclarée : l’adaptateur en mémoire reste, aucune connexion Redis', () => {
      process.env.GATEWAY_INSTANCES = '1';
      const io = fakeIO();

      expect(attachSocketIORedisAdapter(io as any, 'redis://explicit:6379')).toBeNull();
      expect(io.adapter).not.toHaveBeenCalled();
      expect(RedisCtor).not.toHaveBeenCalled();
      expect(hasSocketIOClusterAdapter(io)).toBe(false);
    });

    it.each([undefined, '2', 'deux'])('GATEWAY_INSTANCES=%s : l’adaptateur de grappe est posé', (value) => {
      if (value === undefined) delete process.env.GATEWAY_INSTANCES;
      else process.env.GATEWAY_INSTANCES = value;
      const io = fakeIO();

      expect(attachSocketIORedisAdapter(io as any, 'redis://explicit:6379')).not.toBeNull();
      expect(io.adapter).toHaveBeenCalledWith(mockAdapterInstance);
    });
  });

  it('disconnects both pub and sub clients on close()', async () => {
    const io = fakeIO();
    const handle = attachSocketIORedisAdapter(io as any, 'redis://explicit:6379');

    await handle!.close();

    expect(mockPubClient.disconnect).toHaveBeenCalledTimes(1);
    expect(mockSubClient.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports isConnected() only once BOTH clients have fired their ready event', () => {
    const io = fakeIO();
    const handle = attachSocketIORedisAdapter(io as any, 'redis://explicit:6379');

    expect(handle!.isConnected()).toBe(false);

    const pubReadyCallback = mockPubClient.on.mock.calls.find(([event]) => event === 'ready')?.[1] as (() => void) | undefined;
    const subReadyCallback = mockSubClient.on.mock.calls.find(([event]) => event === 'ready')?.[1] as (() => void) | undefined;
    expect(pubReadyCallback).toBeDefined();
    expect(subReadyCallback).toBeDefined();

    pubReadyCallback!();
    expect(handle!.isConnected()).toBe(false);

    subReadyCallback!();
    expect(handle!.isConnected()).toBe(true);
  });

  /**
   * #23711 — LE FAIT, et non la surface.
   *
   * Un vrai `Server` porte toujours `serverSideEmit` ; sans adaptateur de
   * grappe, `InMemoryAdapter` s'y contente d'un `console.warn`. Qui veut
   * savoir s'il existe un canal ENTRE NŒUDS ne peut donc pas le lire sur la
   * surface — il le demande ici.
   */
  describe('hasSocketIOClusterAdapter', () => {
    it('est FAUX pour un serveur que ce module n’a jamais vu', () => {
      expect(hasSocketIOClusterAdapter(fakeIO())).toBe(false);
    });

    it('est FAUX quand aucune URL n’est configurée — l’adaptateur reste en mémoire', () => {
      const io = fakeIO();
      expect(attachSocketIORedisAdapter(io as never)).toBeNull();
      expect(hasSocketIOClusterAdapter(io)).toBe(false);
    });

    it('est VRAI dès que l’adaptateur de grappe est posé', () => {
      const io = fakeIO();
      attachSocketIORedisAdapter(io as never, 'redis://127.0.0.1:6379');
      expect(hasSocketIOClusterAdapter(io)).toBe(true);
    });

    // Le fait redevient faux, et c'est TOUT ce que ce témoin dit : il ne prouve
    // PAS qu'un canal cesse d'atteindre quoi que ce soit, l'unique lecteur
    // d'aujourd'hui résolvant le fait une fois pour toutes dans son
    // constructeur (audit adversarial de #23711). Un témoin dont la limite
    // n'est pas écrite se lit comme une garde complète.
    it('et il redevient FAUX à la fermeture', async () => {
      const io = fakeIO();
      const handle = attachSocketIORedisAdapter(io as never, 'redis://127.0.0.1:6379');
      await handle?.close();
      expect(hasSocketIOClusterAdapter(io)).toBe(false);
    });

    it('se décide PAR SERVEUR : deux nœuds coexistent dans un même processus', () => {
      const clusterIO = fakeIO();
      const soloIO = fakeIO();
      attachSocketIORedisAdapter(clusterIO as never, 'redis://127.0.0.1:6379');
      expect(hasSocketIOClusterAdapter(clusterIO)).toBe(true);
      expect(hasSocketIOClusterAdapter(soloIO)).toBe(false);
    });
  });
});
