import { MESSAGE_LIVENESS_SELECT } from '@meeshy/shared/utils/message-liveness';
import { MESSAGE_PROTECTION_SELECT } from '@meeshy/shared/utils/message-protection';
import type { MessageEntry } from '../../graph/state';
import { windowEntriesOf, type WindowRow } from '../../memory/message-window';
import { MongoPersistence } from '../../memory/mongo-persistence';
import { RedisStateManager } from '../../memory/redis-state';
import { findManyIn } from '../../../../gateway/src/__tests__/helpers/mongo-where';
import { memoryRedis } from '../helpers/memory-redis';

const HOUR = 3_600_000;
const CONVERSATION = 'conv-1';
const KEY = `agent:messages:${CONVERSATION}`;
const id = (n: number) => n.toString(16).padStart(24, '0');
const at = (offset: number) => new Date(Date.now() + offset);

const entry = (n: number, content = `message ${n}`): MessageEntry => ({
  id: id(n), senderId: 'alice', senderName: 'Alice', content, timestamp: Date.now() - 2 * HOUR,
});
const alive = (n: number): WindowRow => ({ id: id(n), deletedAt: null, expiresAt: null, viewOnceBurnedAt: null, lifetimeEndsAt: null });

const memoryOf = (entries: readonly MessageEntry[], readRows: (ids: readonly string[]) => Promise<readonly WindowRow[]>) => {
  const redis = memoryRedis({ [KEY]: JSON.stringify(entries) });
  return { redis, memory: new RedisStateManager(redis as never, readRows) };
};
const storedIds = (redis: ReturnType<typeof memoryRedis>) =>
  (JSON.parse(redis.store.get(KEY) ?? '[]') as MessageEntry[]).map((message) => message.id);

describe('la fenêtre que l’assistant relit (#26374)', () => {
  it('perd ce qui ne se lit plus : supprimé, expiré, vu une fois, échu', async () => {
    const { memory } = memoryOf([1, 2, 3, 4, 5].map((n) => entry(n)), async () => [
      alive(1),
      { ...alive(2), deletedAt: at(-HOUR) },
      { ...alive(3), expiresAt: at(-1) },
      { ...alive(4), viewOnceBurnedAt: at(-HOUR) },
      { ...alive(5), lifetimeEndsAt: at(-1) },
    ]);
    expect((await memory.getMessages(CONVERSATION)).map((message) => message.id)).toEqual([id(1)]);
  });

  it('perd un message protégé, encore lisible ou non : son texte ne part pas vers un modèle (#26387)', async () => {
    const { memory } = memoryOf([1, 2, 3, 4, 5].map((n) => entry(n)), async () => [
      { ...alive(1), isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null },
      { ...alive(2), isViewOnce: true },
      { ...alive(3), isBlurred: true },
      { ...alive(4), ephemeralDuration: 30 },
      { ...alive(5), effectFlags: 4 },
    ]);
    expect((await memory.getMessages(CONVERSATION)).map((message) => message.id)).toEqual([id(1)]);
  });

  it('garde un message que la base ne montre pas encore : une ligne absente ne prouve rien', async () => {
    const { memory } = memoryOf([entry(1)], async () => []);
    expect(await memory.getMessages(CONVERSATION)).toEqual([entry(1)].map((message) => ({ ...message, timestamp: expect.any(Number) })));
  });

  it('dit de chaque message gardé s’il a une durée de vie, et jusqu’à quand', async () => {
    const endsAt = at(HOUR);
    const { memory } = memoryOf([entry(1), entry(2)], async () => [alive(1), { ...alive(2), lifetimeEndsAt: endsAt }]);
    expect((await memory.getMessages(CONVERSATION)).map((message) => message.lifetimeEndsAt)).toEqual([undefined, endsAt.getTime()]);
  });

  it('ne se donne pas quand la base ne répond pas : rien ne part vers le modèle', async () => {
    const { memory } = memoryOf([entry(1)], async () => { throw new Error('mongo'); });
    await expect(memory.getMessages(CONVERSATION)).rejects.toThrow('mongo');
  });

  it('se lit sans jamais écrire, et une fenêtre vide n’interroge pas la base', async () => {
    const { redis, memory } = memoryOf([entry(1)], async () => [{ ...alive(1), deletedAt: at(-1) }]);
    await memory.getMessages(CONVERSATION);
    expect(redis.writes).toEqual([]);

    const readRows = jest.fn(async () => []);
    const empty = new RedisStateManager(memoryRedis() as never, readRows);
    expect(await empty.getMessages(CONVERSATION)).toEqual([]);
    expect(readRows).not.toHaveBeenCalled();
  });
});

describe('un message arrive dans la fenêtre (#26374)', () => {
  it('il s’y ajoute, et ce qui ne se lit plus en part', async () => {
    const { redis, memory } = memoryOf([entry(1), entry(2)], async () => [{ ...alive(1), lifetimeEndsAt: at(-1) }, alive(2)]);
    const window = await memory.appendMessage(CONVERSATION, entry(3), 10);
    expect(window.map((message) => message.id)).toEqual([id(2), id(3)]);
    expect(storedIds(redis)).toEqual([id(2), id(3)]);
  });

  it('la fenêtre garde sa taille', async () => {
    const { redis, memory } = memoryOf([entry(1), entry(2)], async () => [alive(1), alive(2)]);
    await memory.appendMessage(CONVERSATION, entry(3), 2);
    expect(storedIds(redis)).toEqual([id(2), id(3)]);
  });

  it('une base qui ne répond pas ne fait perdre aucun message', async () => {
    const { redis, memory } = memoryOf([entry(1)], async () => { throw new Error('mongo'); });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await memory.appendMessage(CONVERSATION, entry(2), 10);
    expect(storedIds(redis)).toEqual([id(1), id(2)]);
  });
});

describe('des messages relus en base entrent dans la fenêtre', () => {
  const row = (n: number, over: Record<string, unknown> = {}) => ({
    id: id(n), senderId: 'alice', content: `message ${n}`, createdAt: new Date(n), sender: null, replyToId: null, originalLanguage: 'fr', lifetimeEndsAt: null, ...over,
  });

  it('du plus ancien au plus récent, sans ligne privée d’auteur ni message protégé (#26387)', () => {
    const rows = [row(5), row(4, { isViewOnce: true }), row(3, { senderId: null }), row(2, { ephemeralDuration: 30 }), row(1)];
    expect(windowEntriesOf(rows as never).map((message) => message.id)).toEqual([id(1), id(5)]);
  });
});

describe('l’état des messages de la fenêtre se lit en base (#26374)', () => {
  const persistenceOn = (rows: readonly Record<string, unknown>[]) => {
    const message = findManyIn(rows);
    return { persistence: new MongoPersistence({ message } as never), calls: message.calls };
  };

  it('avec toutes les colonnes de la loi, sans en retaper la liste', async () => {
    const { persistence, calls } = persistenceOn([{ id: id(1) }]);
    await persistence.readWindowRows([id(1)]);
    expect(calls[0]?.select).toEqual({ id: true, ...MESSAGE_LIVENESS_SELECT, ...MESSAGE_PROTECTION_SELECT });
  });

  it('pour les seuls messages demandés, un identifiant qui n’en est pas un étant laissé de côté', async () => {
    const { persistence, calls } = persistenceOn([{ id: id(1) }, { id: id(2) }]);
    expect((await persistence.readWindowRows([id(1), 'msg-debug'])).map((row) => row.id)).toEqual([id(1)]);
    expect(await persistence.readWindowRows(['msg-debug'])).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});
