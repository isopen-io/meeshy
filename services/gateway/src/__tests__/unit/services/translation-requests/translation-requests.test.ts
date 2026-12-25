/**
 * Une demande de traduction survit à la fermeture de l'app (#26312) : ce que la
 * personne a demandé se retrouve, se conclut sur le contenu RANGÉ, ne se lance
 * qu'une fois, et ne dit jamais rien d'un contenu qu'elle ne lit plus.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Prisma, type PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import type { LaunchTranslation } from '../../../../services/translation-requests/launchTranslation';
import type { RequestedContentResult } from '../../../../services/translation-requests/requestedContent';
import { TranslationRequestService } from '../../../../services/translation-requests/TranslationRequestService';

const mockLoad = jest.fn<(...args: unknown[]) => Promise<RequestedContentResult>>();
jest.mock('../../../../services/translation-requests/requestedContent', () => ({
  loadRequestedContent: (...args: unknown[]) => mockLoad(...args),
}));

const ALICE = '507f1f77bcf86cd799439001';
const BOB = '507f1f77bcf86cd799439002';
const MESSAGE = '507f1f77bcf86cd799439011';
const INPUT = { target: { kind: 'message' as const, id: MESSAGE }, targetLanguage: 'en' };
const START = Date.parse('2026-12-24T10:00:00.000Z');
const MINUTE = 60_000;

type Row = Record<string, unknown> & { id: string; requesterId: string; key: string; state: string; updatedAt: Date; requestedAt: Date };

const matches = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([field, wanted]) => {
    const value = row[field];
    if (wanted instanceof Date) return value instanceof Date && value.getTime() === wanted.getTime();
    if (typeof wanted !== 'object' || wanted === null) return value === wanted;
    const { in: among, not, lt, gte } = wanted as { in?: unknown[]; not?: unknown; lt?: Date; gte?: Date };
    if (among) return among.includes(value);
    if (not !== undefined) return value !== not;
    if (lt) return (value as Date) < lt;
    return gte ? (value as Date) >= gte : false;
  });

const makeTable = () => {
  const rows: Row[] = [];
  const find = (where: Record<string, unknown>) => {
    const compound = where.requesterId_key as Record<string, unknown> | undefined;
    return rows.find((row) => matches(row, compound ?? where)) ?? null;
  };
  const copy = <T>(row: T): T => (row ? { ...row } : row);
  return {
    rows,
    delegate: {
      create: async ({ data }: { data: Omit<Row, 'id'> }) => {
        if (find({ requesterId: data.requesterId, key: data.key })) {
          throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' });
        }
        const row = { engine: 'meeshy', ...data, id: `row-${rows.length + 1}` } as unknown as Row;
        rows.push(row);
        return copy(row);
      },
      findUnique: async ({ where }: { where: Record<string, unknown> }) => copy(find(where)),
      findUniqueOrThrow: async ({ where }: { where: Record<string, unknown> }) => copy(find(where)),
      findFirst: async ({ where }: { where: Record<string, unknown> }) => copy(find(where)),
      findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)).map(copy),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
        const found = rows.filter((row) => matches(row, where));
        found.forEach((row) => Object.assign(row, data));
        return { count: found.length };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const doomed = rows.filter((row) => matches(row, where));
        doomed.forEach((row) => rows.splice(rows.indexOf(row), 1));
        return { count: doomed.length };
      },
    },
  };
};

const content = (
  state: 'pending' | 'ready' = 'pending',
  { version = 'original', kinds = ['text'] as const }: { version?: string; kinds?: readonly ('transcription' | 'text' | 'voice')[] } = {},
): RequestedContentResult => ({
  found: true,
  content: { sourceLanguage: 'fr', contentVersion: version, stages: kinds.map((kind) => ({ kind, state })) },
});

const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };

const setup = () => {
  const table = makeTable();
  const pieces: object[] = [];
  const clock = { now: START };
  const launch = jest.fn<LaunchTranslation>(async () => true);
  const notify = jest.fn<(requesterId: string, request: TranslationRequest) => void>();
  const onSettled = jest.fn<(request: TranslationRequest) => void>();
  const build = () =>
    new TranslationRequestService({
      prisma: { translationRequest: table.delegate, messageAttachment: { findMany: async () => pieces } } as unknown as PrismaClient,
      launch,
      notify,
      onSettled,
      onError: (error) => { throw error; },
      now: () => new Date((clock.now += 1)),
      wait: async () => undefined,
    });
  return { table, pieces, clock, launch, notify, onSettled, service: build(), restart: build };
};

const accepted = async (service: TranslationRequestService, who = ALICE) => {
  const outcome = await service.request(who, INPUT);
  if (outcome.accepted === false) throw new Error(outcome.refusal);
  return outcome;
};

beforeEach(() => {
  mockLoad.mockReset();
  mockLoad.mockResolvedValue(content());
});

describe('demander', () => {
  it('lance le travail une fois et dit que le texte est en cours', async () => {
    const { service, launch } = setup();
    const { request, isNew } = await accepted(service);
    expect(isNew).toBe(true);
    expect(request).toMatchObject({ state: 'running', targetLanguage: 'en', sourceLanguage: 'fr', stages: [{ kind: 'text', state: 'running' }] });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('redemander la même chose rend la même demande sans relancer', async () => {
    const { service, launch, table } = setup();
    await accepted(service);
    const again = await service.request(ALICE, { ...INPUT, targetLanguage: 'en-US' });
    expect(again).toMatchObject({ accepted: true, isNew: false, request: { state: 'running' } });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(table.rows).toHaveLength(1);
  });

  it('deux personnes qui demandent la même traduction partagent la même tâche', async () => {
    const { service, launch, table } = setup();
    await accepted(service, ALICE);
    expect((await accepted(service, BOB)).request.state).toBe('running');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(table.rows).toHaveLength(2);
  });

  it('rend tout de suite ce qui est déjà traduit, sans rien lancer', async () => {
    mockLoad.mockResolvedValue(content('ready'));
    const { service, launch } = setup();
    expect((await accepted(service)).request.state).toBe('ready');
    expect(launch).not.toHaveBeenCalled();
  });

  it('une conclusion se mesure une fois, qu’elle soit immédiate ou attendue', async () => {
    const { service, onSettled } = setup();
    await accepted(service);
    expect(onSettled).not.toHaveBeenCalled();
    mockLoad.mockResolvedValue(content('ready'));
    await service.list(ALICE);
    await service.list(ALICE);
    await accepted(service);
    expect(onSettled.mock.calls.map(([{ state }]) => state)).toEqual(['ready']);
    await accepted(service, BOB);
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it('une partie inventée ne rouvre pas la même demande', async () => {
    const { service, table, launch } = setup();
    await accepted(service);
    await service.request(ALICE, { ...INPUT, target: { ...INPUT.target, part: 'inventée' } });
    expect(table.rows).toHaveLength(1);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('échoue tout de suite quand personne ne peut faire le travail, et « Réessayer » relance', async () => {
    const { service, launch } = setup();
    launch.mockResolvedValueOnce(false);
    expect((await accepted(service)).request).toMatchObject({ state: 'failed', failure: 'unavailable' });
    expect(await accepted(service)).toMatchObject({ isNew: true, request: { state: 'running', failure: null } });
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('un refus ne laisse aucune trace', async () => {
    mockLoad.mockResolvedValue({ found: false, refusal: 'protected' });
    const { service, table, launch } = setup();
    expect(await service.request(ALICE, INPUT)).toEqual({ accepted: false, refusal: 'protected' });
    expect(table.rows).toHaveLength(0);
    expect(launch).not.toHaveBeenCalled();
  });

  it('un identifiant qui n’en est pas un est un contenu introuvable', async () => {
    const { service } = setup();
    expect(await service.request(ALICE, { ...INPUT, target: { kind: 'message', id: 'nope' } })).toEqual({ accepted: false, refusal: 'gone' });
    expect(mockLoad).not.toHaveBeenCalled();
  });
});

describe('aboutir', () => {
  it('ne conclut que sur ce qui est rangé, même si l’événement arrive avant l’écriture', async () => {
    const { service, notify } = setup();
    await accepted(service);
    notify.mockClear();
    mockLoad.mockResolvedValueOnce(content()).mockResolvedValue(content('ready'));
    await service.signal({ targetId: MESSAGE, language: 'en', outcome: 'finished' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(ALICE, expect.objectContaining({ state: 'ready' }));
  });

  it('prévient chaque personne qui a demandé, et elle seule', async () => {
    const { service, notify } = setup();
    await accepted(service, ALICE);
    await accepted(service, BOB);
    notify.mockClear();
    mockLoad.mockResolvedValue(content('ready'));
    await service.signal({ targetId: MESSAGE, language: 'en', outcome: 'finished' });
    expect(notify.mock.calls.map(([who]) => who).sort()).toEqual([ALICE, BOB]);
  });

  it('ignore une autre langue', async () => {
    const { service, table } = setup();
    await accepted(service);
    await service.signal({ targetId: MESSAGE, language: 'es', outcome: 'failed', failure: 'unavailable' });
    expect(table.rows[0]).toMatchObject({ state: 'running' });
  });

  it('dit pourquoi cela a échoué', async () => {
    const { service, notify } = setup();
    await accepted(service);
    await service.signal({ targetId: MESSAGE, language: 'en', outcome: 'failed', failure: 'rejected' });
    expect(notify).toHaveBeenLastCalledWith(ALICE, expect.objectContaining({ state: 'failed', failure: 'rejected' }));
  });

  it('un échec sans langue ne conclut pas quand plusieurs langues sont attendues', async () => {
    const { service, table } = setup();
    await accepted(service);
    await service.request(ALICE, { ...INPUT, targetLanguage: 'es' });
    await service.signal({ targetId: MESSAGE, outcome: 'failed', failure: 'unavailable' });
    expect(table.rows.map(({ state }) => state)).toEqual(['running', 'running']);
    await service.signal({ targetId: MESSAGE, outcome: 'failed', failure: 'rejected', isForEveryLanguage: true });
    expect(table.rows.map(({ state }) => state)).toEqual(['failed', 'failed']);
  });

  it('la légende d’une story qui finit la première ne fait pas échouer ses textes', async () => {
    const { service, table } = setup();
    await service.request(ALICE, { ...INPUT, target: { kind: 'story-text', id: MESSAGE } });
    await service.signal({ targetId: MESSAGE, language: 'en', outcome: 'finished' });
    expect(table.rows[0]).toMatchObject({ state: 'running' });
  });

  it('rattrape une tâche partagée qui a fini pendant l’inscription', async () => {
    const { service } = setup();
    await accepted(service, ALICE);
    mockLoad.mockResolvedValueOnce(content()).mockResolvedValue(content('ready'));
    expect((await accepted(service, BOB)).request.state).toBe('ready');
  });

  it('une voix qui n’arrive pas laisse un résultat partiel : le texte reste', async () => {
    const waiting = content('pending', { kinds: ['transcription', 'text', 'voice'] });
    mockLoad.mockResolvedValue(waiting);
    const { service, notify } = setup();
    await accepted(service);
    mockLoad.mockResolvedValue({
      found: true,
      content: {
        sourceLanguage: 'fr',
        contentVersion: 'original',
        stages: [{ kind: 'transcription', state: 'ready' }, { kind: 'text', state: 'ready' }, { kind: 'voice', state: 'pending' }],
      },
    });
    await service.signal({ targetId: MESSAGE, language: 'en', outcome: 'finished' });
    expect(notify).toHaveBeenLastCalledWith(ALICE, expect.objectContaining({ state: 'partial' }));
  });
});

describe('revenir', () => {
  it('retrouve, après un redémarrage du serveur, une demande aboutie entre-temps', async () => {
    const { service, restart } = setup();
    await accepted(service);
    mockLoad.mockResolvedValue(content('ready'));
    expect(await restart().list(ALICE)).toEqual([expect.objectContaining({ state: 'ready' })]);
  });

  it('un serveur redémarré suit encore les demandes ouvertes', async () => {
    const { service, restart, notify } = setup();
    await accepted(service);
    notify.mockClear();
    const next = restart();
    await next.resume();
    mockLoad.mockResolvedValue(content('ready'));
    await next.signal({ targetId: MESSAGE, language: 'en', outcome: 'finished' });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('une lecture en panne n’emporte pas les autres', async () => {
    const errors: unknown[] = [];
    const { service, table } = setup();
    await accepted(service);
    await service.request(ALICE, { ...INPUT, targetLanguage: 'es' });
    const listing = new TranslationRequestService({
      prisma: { translationRequest: table.delegate } as unknown as PrismaClient,
      launch: async () => true,
      notify: () => undefined,
      onError: (error) => void errors.push(error),
    });
    mockLoad.mockRejectedValueOnce(new Error('base')).mockResolvedValue(content('ready'));
    expect(await listing.list(ALICE)).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });

  it('ne montre jamais les demandes de quelqu’un d’autre', async () => {
    const { service } = setup();
    await accepted(service, ALICE);
    expect(await service.list(BOB)).toEqual([]);
  });

  it('une demande sans nouvelle depuis 30 minutes a échoué', async () => {
    const { service, clock, notify } = setup();
    await accepted(service);
    clock.now += 31 * MINUTE;
    await service.sweep();
    expect(notify).toHaveBeenLastCalledWith(ALICE, expect.objectContaining({ state: 'failed', failure: 'timeout' }));
  });

  it.each(['gone', 'protected', 'encrypted'] as const)('un contenu devenu « %s » efface la demande sans l’annoncer comme un échec', async (refusal) => {
    const { service, table, notify } = setup();
    await accepted(service);
    mockLoad.mockResolvedValue({ found: false, refusal });
    expect(await service.list(ALICE)).toEqual([]);
    expect(table.rows).toEqual([]);
    expect(notify).toHaveBeenLastCalledWith(ALICE, expect.objectContaining({ state: 'cancelled' }));
  });

  it('un texte réécrit éteint la demande de l’ancien et accepte celle du nouveau', async () => {
    const { service, launch } = setup();
    await accepted(service);
    mockLoad.mockResolvedValue(content('pending', { version: '2026-12-24T11:00:00.000Z' }));
    expect(await service.list(ALICE)).toEqual([]);
    expect((await accepted(service)).request.state).toBe('running');
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('un échec se répare si la traduction finit par arriver', async () => {
    const { service, launch } = setup();
    launch.mockResolvedValue(false);
    await accepted(service);
    mockLoad.mockResolvedValue(content('ready'));
    expect((await service.list(ALICE))[0]).toMatchObject({ state: 'ready', failure: null });
  });

  it('oublie une demande sept jours après sa dernière nouvelle', async () => {
    const { service, clock, table } = setup();
    mockLoad.mockResolvedValue(content('ready'));
    await accepted(service);
    clock.now += 8 * 24 * 60 * MINUTE;
    await service.sweep();
    expect(table.rows).toHaveLength(0);
  });

  describe('un vocal dont la demande est conclue', () => {
    const VOICE = { target: { kind: 'attachment' as const, id: MESSAGE }, targetLanguage: 'en' };
    const settledVoice = async (piece: object | null) => {
      const made = setup();
      mockLoad.mockResolvedValue(content('ready'));
      await made.service.request(ALICE, VOICE);
      if (piece) made.pieces.push({ id: MESSAGE, ...PLAIN, message: { ...PLAIN, expiresAt: null, deletedAt: null, ...piece } });
      return made;
    };

    it('effacé avec son message, il emporte sa demande au balayage', async () => {
      const { service, table } = await settledVoice(null);
      mockLoad.mockResolvedValue({ found: false, refusal: 'gone' });
      await service.sweep();
      expect(table.rows).toHaveLength(0);
    });

    it('protégé et refermé pour la personne, il emporte sa demande au balayage', async () => {
      const { service, table } = await settledVoice({ isViewOnce: true });
      mockLoad.mockResolvedValue({ found: false, refusal: 'protected' });
      await service.sweep();
      expect(table.rows).toHaveLength(0);
    });

    it('illisible, il ne retient pas la fin de conservation des autres', async () => {
      const table = makeTable();
      const onError = jest.fn();
      const clock = { now: START };
      const service = new TranslationRequestService({
        prisma: { translationRequest: table.delegate, messageAttachment: { findMany: async () => { throw new Error('injoignable'); } } } as unknown as PrismaClient,
        launch: async () => true,
        notify: () => undefined,
        onError,
        now: () => new Date(clock.now),
      });
      mockLoad.mockResolvedValue(content('ready'));
      await service.request(ALICE, VOICE);
      clock.now += 8 * 24 * 60 * MINUTE;
      await service.sweep();
      expect(onError).toHaveBeenCalled();
      expect(table.rows).toHaveLength(0);
    });

    it('ordinaire, il ne se relit pas à chaque balayage', async () => {
      const { service, table } = await settledVoice({});
      mockLoad.mockClear();
      await service.sweep();
      expect(mockLoad).not.toHaveBeenCalled();
      expect(table.rows).toHaveLength(1);
    });
  });
});
