/**
 * @jest-environment node
 *
 * #26475 — UNE VUE DONT L'ÉCRITURE ÉCHOUE PEUT ÊTRE RENVOYÉE, et une vue rejouée ne
 * se compte jamais deux fois. Vraie porte, vrai `recordView`, vrai crédit : seul le
 * moteur est un double (`reach-prisma`). `viewsCountOnce.mongo.test.ts`
 * rejoue les mêmes pannes sur un MongoDB réel.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { impressionEvent, reachHarness, sendReach, visitorHeader, viewEvent, type ReachHarness } from '../../../helpers/reach-harness';

jest.mock('../../../../services/PostService', () => ({ PostService: jest.fn() }));
jest.mock('../../../../services/MediaService', () => ({ MediaService: jest.fn() }));

const POST = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';
const ROOT = '507f1f77bcf86cd799439013';
const account = { authorization: 'Bearer 507f1f77bcf86cd7994390ff' };
const visitor = visitorHeader(1);
const EVENT_A = '0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a6b';
const EVENT_B = '0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a6c';

const outage = (code = 'P2024') => Object.assign(new Error('base indisponible'), { code });
const recordedOf = (res: { payload: string }) => JSON.parse(res.payload).data?.recorded;

type RawRunner = { $runCommandRaw: jest.Mock<(command: Record<string, unknown>) => Promise<unknown>> };

/** Les `times` prochaines commandes brutes qui correspondent échouent, les autres partent. */
const failRaw = (h: ReachHarness, matches: (command: Record<string, unknown>) => boolean, times = 1) => {
  const raw = (h.prisma as unknown as RawRunner).$runCommandRaw;
  const real = raw.getMockImplementation()!;
  let left = times;
  raw.mockImplementation(async (command) => {
    if (left > 0 && matches(command)) {
      left -= 1;
      throw outage();
    }
    return real(command);
  });
};

const counterUpdate = (command: Record<string, unknown>) => command.update === 'Post';
const counterNaming = (text: string) => (command: Record<string, unknown>) => counterUpdate(command) && JSON.stringify(command).includes(text);
const receiptDelete = (command: Record<string, unknown>) => command.delete === 'ContentEvent';

const sendThrice = async (h: ReachHarness, events: unknown[], headers: Record<string, string>) => [
  await sendReach(h.app, events, headers),
  await sendReach(h.app, events, headers),
  await sendReach(h.app, events, headers),
];

describe.each([
  ['un compte', account, { viewCount: 1, uniqueViewCount: 1 }],
  ['un lecteur sans compte', visitor, { viewCount: 1, uniqueViewCount: 1, anonymousUniqueViewCount: 1 }],
])('la vue de %s dont l’écriture échoue', (_who, headers, once) => {
  const rowWriter = (h: ReachHarness) => (headers === account ? h.prisma.postView.create : h.prisma.anonymousPostOpen.create);

  it('la ligne ne s’écrit pas : le client est invité à renvoyer, et la vue compte UNE fois', async () => {
    const h = await reachHarness([{ id: POST }]);
    rowWriter(h).mockRejectedValueOnce(outage() as never);

    const [failed, replay, again] = await sendThrice(h, [viewEvent(POST, { eventId: EVENT_A })], headers);

    expect(failed.statusCode).toBe(500);
    expect([replay.statusCode, again.statusCode]).toEqual([200, 200]);
    expect(h.store.read(POST)).toMatchObject(once);
    await h.app.close();
  });

  it('le compteur ne monte pas : la ligne est retirée, le renvoi reste une PREMIÈRE vue', async () => {
    const h = await reachHarness([{ id: POST }]);
    failRaw(h, counterUpdate);

    const [failed, replay] = await sendThrice(h, [viewEvent(POST, { eventId: EVENT_A })], headers);

    expect([failed.statusCode, replay.statusCode]).toEqual([500, 200]);
    expect(h.store.read(POST)).toMatchObject(once);
    expect(h.postViews.length + h.opens.length).toBe(1);
    await h.app.close();
  });

  it('le reçu n’a pas pu être rendu non plus : il l’est avant le renvoi', async () => {
    const h = await reachHarness([{ id: POST }]);
    rowWriter(h).mockRejectedValueOnce(outage() as never);
    failRaw(h, receiptDelete);

    await sendThrice(h, [viewEvent(POST, { eventId: EVENT_A })], headers);

    expect(h.store.read(POST)).toMatchObject(once);
    await h.app.close();
  });

  it('dans un lot, les vues suivantes comptent, et le renvoi n’ajoute que celle qui manquait', async () => {
    const h = await reachHarness([{ id: POST }, { id: OTHER }]);
    rowWriter(h).mockRejectedValueOnce(outage() as never);
    const lot = [viewEvent(POST, { eventId: EVENT_A }), viewEvent(OTHER, { eventId: EVENT_B })];

    const failed = await sendReach(h.app, lot, headers);
    expect(failed.statusCode).toBe(500);
    expect(h.store.read(OTHER)).toMatchObject({ viewCount: 1 });

    await sendReach(h.app, lot, headers);
    expect(h.store.read(POST)).toMatchObject(once);
    expect(h.store.read(OTHER)).toMatchObject(once);
    await h.app.close();
  });

  it('un ancien client n’identifie pas ses vues : le lot n’est pas redemandé, rien ne compte deux fois', async () => {
    const h = await reachHarness([{ id: POST }, { id: OTHER }]);
    const writer = rowWriter(h);
    const real = writer.getMockImplementation() as (args: never) => Promise<never>;
    writer.mockImplementationOnce(real as never).mockRejectedValueOnce(outage() as never);

    const res = await sendReach(h.app, [viewEvent(POST), viewEvent(OTHER)], headers);

    expect(res.statusCode).toBe(200);
    expect(recordedOf(res)).toBe(1);
    expect(h.store.read(POST)).toMatchObject({ viewCount: 1 });
    await h.app.close();
  });

  it('une vue qui échouera toujours ne retient pas la file du client', async () => {
    const h = await reachHarness([{ id: POST }, { id: OTHER }]);
    rowWriter(h).mockRejectedValueOnce(outage('P2023') as never);

    const res = await sendReach(h.app, [viewEvent(POST, { eventId: EVENT_A }), viewEvent(OTHER, { eventId: EVENT_B })], headers);

    expect(res.statusCode).toBe(200);
    expect(recordedOf(res)).toBe(1);
    expect(h.store.read(OTHER)).toMatchObject(once);
    await h.app.close();
  });

  it('le crédit de la RACINE échoue : la vue du post affiché a compté, elle n’est pas redemandée', async () => {
    const h = await reachHarness([{ id: ROOT }, { id: POST, repostOfId: ROOT, originalRepostOfId: ROOT }]);
    failRaw(h, (command) => counterUpdate(command) && JSON.stringify(command).includes(ROOT));

    const res = await sendReach(h.app, [viewEvent(POST, { eventId: EVENT_A })], headers);
    await sendReach(h.app, [viewEvent(POST, { eventId: EVENT_A })], headers);

    expect(res.statusCode).toBe(200);
    expect(h.store.read(POST)).toMatchObject(once);
    await h.app.close();
  });
});

it('la vue comptée d’un lot à renvoyer porte une impression : elle s’écrit au renvoi, une seule fois', async () => {
  const h = await reachHarness([{ id: POST }, { id: OTHER }]);
  const real = h.prisma.postView.create.getMockImplementation()!;
  h.prisma.postView.create.mockImplementationOnce(real).mockRejectedValueOnce(outage() as never);
  const carried = (eventId: string) => ({ impression: { eventId, source: 'story' } });
  const lot = [
    viewEvent(POST, { eventId: EVENT_A, ...carried('0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a70') }),
    viewEvent(OTHER, { eventId: EVENT_B, ...carried('0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a71') }),
  ];

  await sendThrice(h, lot, account);

  expect(h.store.read(POST)).toMatchObject({ viewCount: 1, impressionCount: 1 });
  expect(h.store.read(OTHER)).toMatchObject({ viewCount: 1, impressionCount: 1 });
  expect(h.impressions).toHaveLength(2);
  await h.app.close();
});

// L'écriture d'une ouverture était parfois encore en cours quand son reçu était rendu : elle
// s'écrivait quand même, et le renvoi la comptait une seconde fois.
describe('une ouverture ne compte qu’une fois quand un autre effet du lot échoue (#26475)', () => {
  const open = (postId: string, eventId: string) => ({ type: 'open', postId, eventId, origin: 'feed' });

  it('l’impression échoue tout de suite, l’ouverture s’écrit 20 ms plus tard', async () => {
    const h = await reachHarness([{ id: POST }]);
    failRaw(h, counterNaming('impressionCount'));
    const raw = (h.prisma as unknown as RawRunner).$runCommandRaw;
    const real = raw.getMockImplementation()!;
    raw.mockImplementation(async (command) => {
      if (counterNaming('openCountByOrigin')(command)) await new Promise((resolve) => setTimeout(resolve, 20));
      return real(command);
    });

    const replies = await sendThrice(h, [open(POST, EVENT_A), impressionEvent(POST, { source: 'feed', eventId: EVENT_B })], account);

    expect(replies.map((res) => res.statusCode)).toEqual([500, 200, 200]);
    expect(h.store.read(POST)).toMatchObject({ openCountByOrigin: { feed: 1 }, impressionCount: 1 });
    await h.app.close();
  });

  it.each([['un compte', account], ['un lecteur sans compte', visitor]])('%s ouvre deux publications, dont une ne s’écrit pas', async (_who, headers) => {
    const h = await reachHarness([{ id: POST }, { id: OTHER }]);
    failRaw(h, counterNaming(OTHER));

    await sendThrice(h, [open(POST, EVENT_A), open(OTHER, EVENT_B)], headers);

    expect(h.store.read(POST)).toMatchObject({ openCountByOrigin: { feed: 1 } });
    expect(h.store.read(OTHER)).toMatchObject({ openCountByOrigin: { feed: 1 } });
    await h.app.close();
  });

  it.each([['un compte', account], ['un lecteur sans compte', visitor]])('%s voit deux publications passer, dont une ne s’écrit pas', async (_who, headers) => {
    const h = await reachHarness([{ id: POST }, { id: OTHER }]);
    failRaw(h, counterNaming(OTHER));
    // Deux passages sur la seconde : ses compteurs montent de 2, ceux de la première de 1.
    const lot = [
      impressionEvent(POST, { source: 'feed', eventId: EVENT_A }),
      impressionEvent(OTHER, { source: 'feed', eventId: EVENT_B }),
      impressionEvent(OTHER, { source: 'feed', eventId: '0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a72' }),
    ];

    await sendThrice(h, lot, headers);

    expect(h.store.read(POST)).toMatchObject({ impressionCount: 1 });
    expect(h.store.read(OTHER)).toMatchObject({ impressionCount: 2 });
    await h.app.close();
  });
});
