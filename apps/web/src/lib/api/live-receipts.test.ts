import { afterEach, describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { withIdentityVersion } from '@meeshy/shared/utils/person-identity';

import { revalidatedThread, servedRow, VIEWER, type BrowserKind, type GatewayKind, type ServedRow } from '@/test-support/revalidated-thread';
import { createKnownPeopleStore } from '@/lib/people/known-people-store';
import { localMessage } from '@/test-support/thread-cache';
import { deliveryOf } from '@/lib/view/message';

import { patchThreadMessages } from './messages';

/**
 * **UN FIL DONT SEULS LES ACCUSÉS ONT BOUGÉ REVIENT EN 304** (#26651) — sous
 * `live-receipts`, la passerelle valide la fenêtre sans ses compteurs
 * d'accusé : ils sont ceux de la socket, tant qu'elle les a tous entendus.
 * Même règle que `LiveReceiptsContinuity` sur Android et sur iOS.
 */
const running: (() => void)[] = [];
afterEach(() => running.splice(0).forEach((stop) => stop()));

/** Deux messages à moi : l'avant-dernier déjà lu par tous, le dernier par personne. */
const mine = (conversationId = 'c-a') => [servedRow(conversationId, 1, { deliveredCount: 2, readCount: 2 }), servedRow(conversationId, 2)];

type AppOptions = { readonly kind?: GatewayKind; readonly browser?: BrowserKind; readonly conversations?: readonly string[] };

function openedApp({ conversations = ['c-a'], ...gateway }: AppOptions = {}) {
  const app = revalidatedThread({ rows: Object.fromEntries(conversations.map((id) => [id, mine(id)])), ...gateway });
  running.push(app.destroy);
  return app;
}

const PLAIN = { conversationId: 'c-a', announces: false };
const LIVE = { conversationId: 'c-a', announces: true };
const outcome = (reads: readonly { readonly announces: boolean; readonly status: number }[]) => reads.map(({ announces, status }) => ({ announces, status }));

/** Le fil lu en entier, puis relu une fois sous la capacité : le prochain accusé seul revient en 304. */
async function heldThread(options: AppOptions = {}) {
  const app = openedApp(options);
  app.authenticate();
  await app.visit();
  app.receipt('c-a-m2', { deliveredCount: 1, readCount: 0 });
  await app.visit();
  return app;
}

/** Mon message, puis la réponse d'un pair, que j'ai lue : le fil est tenu sous la capacité, mon message n'est lu par personne. */
async function answeredThread(mineBefore: Partial<ServedRow> = {}) {
  const app = openedApp();
  app.server.rows = { 'c-a': [servedRow('c-a', 1, mineBefore), servedRow('c-a', 2, { senderId: 'u-bob' })] };
  app.authenticate();
  await app.visit();
  app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 }, { by: VIEWER });
  await app.visit();
  return app;
}

/* Le banc sert la page avec ce fichier. L'adresse est écrite ici, pas seulement chez lui : c'est ce qui range ces témoins
   dans la voie de parité (`scripts/ci/voie-parite.mjs`), jouée aussi quand seule la passerelle change. */
const GATEWAY_VALIDATOR = new URL('../../../../../services/gateway/src/routes/conversations/messages-window-validator.ts', import.meta.url).href;

test('le validateur de la passerelle : un accusé seul ne change que l’ETag de la page entière, et aucun des deux ne vaut pour l’autre', async () => {
  const { messageWindowETag } = (await import(GATEWAY_VALIDATOR)) as {
    readonly messageWindowETag: (payload: { readonly data: readonly unknown[] }, params: { readonly liveReceipts: boolean }) => string;
  };
  const before = { data: [servedRow('c-a', 1, { deliveredCount: 2, readCount: 1 })] };
  const after = { data: [servedRow('c-a', 1, { deliveredCount: 2, readCount: 2 })] };
  const [plain, live] = [false, true].map((liveReceipts) => [messageWindowETag(before, { liveReceipts }), messageWindowETag(after, { liveReceipts })]);

  expect(plain?.[0]).not.toBe(plain?.[1]);
  expect(live?.[0]).toBe(live?.[1]);
  expect(live?.[0]).toMatch(/^W\/"/);
  expect(plain).not.toContain(live?.[0]?.slice(2));
});

describe('la socket tient les accusés : la lecture annonce la capacité', () => {
  test('à côté des auteurs déjà connus : l’accusé seul rend toujours un 304, et l’auteur garde son nom', async () => {
    const BOB = withIdentityVersion({ username: 'bob', displayName: 'Bob', avatar: null });
    const store = createKnownPeopleStore();
    store.remember([{ id: 'u-bob', ...BOB }]);
    const sender = { id: 'p-bob', userId: 'u-bob', type: 'user', ...BOB };
    const app = revalidatedThread({
      rows: { 'c-a': [servedRow('c-a', 1, { senderId: 'p-bob', sender }), servedRow('c-a', 2)] },
      identityRefs: { enabled: true, store, resolver: { resolve: async () => null } },
    });
    running.push(app.destroy);
    app.authenticate();
    await app.visit();
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 0 });
    await app.visit();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    const [first, second] = app.wire;
    expect([first, second].map((read) => [read?.announces, read?.status])).toEqual([[false, 200], [true, 200]]);
    /* La relecture entière sous `live-receipts` reste réduite : le même poids que la première. */
    expect(second?.bytes).toBe(first?.bytes);
    expect(app.row('c-a-m1')?.sender).toMatchObject({ displayName: 'Bob', user: { username: 'bob' } });
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('un accusé seul rend un 304 sans corps, et l’écran garde le compteur reçu par la socket', async () => {
    const app = await heldThread();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(app.row('c-a-m2')).toMatchObject({ content: 'message 2', deliveredCount: 2, readCount: 1, recipientCount: 2 });

    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });
    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    const row = app.row('c-a-m2');
    expect(row === undefined ? undefined : deliveryOf(row)).toBe('read');
  });

  test('un accusé reçu pendant la lecture n’est pas perdu par son 304', async () => {
    const app = await heldThread();
    const release = app.hold();
    const close = app.observe('c-a');
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });
    release();
    await app.settled();
    close();

    expect(app.wire.at(-1)).toMatchObject({ ...LIVE, status: 304 });
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('un accusé reçu pendant la lecture n’est pas décoché par la page entière partie avant lui', async () => {
    const app = await heldThread();
    app.server.rows = { 'c-a': (app.server.rows['c-a'] ?? []).map((row) => (row.id === 'c-a-m1' ? { ...row, content: 'corrigé' } : row)) };
    const release = app.hold();
    const close = app.observe('c-a');
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });
    release();
    await app.settled();
    close();

    expect(app.wire.at(-1)).toMatchObject({ ...LIVE, status: 200 });
    expect(app.row('c-a-m1')?.content).toBe('corrigé');
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('ma propre lecture ne dit rien de mes messages : le fil garde sa capacité', async () => {
    const app = await answeredThread();
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 }, { by: VIEWER });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
  });

  test('un message modifié rend la page entière, et ses compteurs font foi', async () => {
    const app = await heldThread();
    app.server.rows = { 'c-a': [servedRow('c-a', 1, { deliveredCount: 2, readCount: 2 }), servedRow('c-a', 2, { content: 'corrigé', deliveredCount: 2, readCount: 2 })] };

    expect(outcome(await app.visit())).toEqual([{ announces: true, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ content: 'corrigé', deliveredCount: 2, readCount: 2 });
  });

  test('un fil remonté garde son historique, et seule sa page récente l’annonce', async () => {
    const app = openedApp();
    app.server.rows = { 'c-a': Array.from({ length: 60 }, (_, i) => servedRow('c-a', i, { deliveredCount: 2, readCount: i === 59 ? 0 : 2 })) };
    app.authenticate();
    await app.climb();
    app.receipt('c-a-m59', { deliveredCount: 2, readCount: 1 });
    await app.visit();
    app.receipt('c-a-m59', { deliveredCount: 2, readCount: 2 });

    expect(app.wire.filter(({ announces }) => announces)).toHaveLength(1);
    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(app.rows('c-a').map(({ id }) => id)).toEqual(Array.from({ length: 60 }, (_, i) => `c-a-m${i}`));
    expect(app.row('c-a-m59')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('un fil où rien n’a bougé ne coûte aucun corps, comme avant', async () => {
    const app = openedApp();
    app.authenticate();
    await app.visit();

    expect(await app.visit()).toEqual([{ ...PLAIN, status: 304, bytes: 0 }]);
  });
});

describe('la continuité rompue : la lecture suivante part sans la capacité', () => {
  test('avant toute connexion, aucun fil ne l’annonce', async () => {
    const app = openedApp();
    await app.visit();
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 0 });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
  });

  test('un fil lu en entier ne le permet que pour lui', async () => {
    const app = openedApp({ conversations: ['c-a', 'c-b'] });
    app.authenticate();
    await app.visit('c-a');
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 0 });
    app.receipt('c-b-m2', { deliveredCount: 1, readCount: 0 });

    expect(outcome(await app.visit('c-b'))).toEqual([{ announces: false, status: 200 }]);
    expect(outcome(await app.visit('c-a'))).toEqual([{ announces: true, status: 200 }]);
  });

  for (const browser of ['fetch', 'chrome'] as const) {
    test(`après une coupure, elle part sans elle et répare l’accusé manqué ; la suivante l’annonce de nouveau (cache HTTP : ${browser})`, async () => {
      const app = await heldThread({ browser });
      app.drop();
      app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 }, { heard: false });
      app.authenticate();

      expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
      expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 1 });

      app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });
      expect(outcome(await app.visit())).toEqual([{ announces: true, status: 200 }]);
    });
  }

  test('la relecture que lance la reconnexion sur le fil ouvert compte pour elle', async () => {
    const app = openedApp();
    app.authenticate();
    const close = app.observe('c-a');
    await app.settled();
    app.drop();
    const before = app.wire.length;
    app.authenticate();
    await app.settled();
    close();
    expect(outcome(app.wire.slice(before))).toEqual([{ announces: false, status: 304 }]);

    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 });
    expect(outcome(await app.visit())).toEqual([{ announces: true, status: 200 }]);
  });

  test('pendant la coupure, elle part déjà sans elle', async () => {
    const app = await heldThread();
    app.drop();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { heard: false });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('au retour d’arrière-plan, elle part sans elle, socket gardée ou non', async () => {
    const app = await heldThread();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { heard: false });
    app.returns.returning();
    app.returns.proven();

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('une lecture entière partie avant la reconnexion ne compte pas pour la nouvelle connexion', async () => {
    const app = openedApp();
    app.authenticate();
    const release = app.hold();
    const close = app.observe('c-a');
    app.drop();
    app.authenticate();
    release();
    await app.settled();
    close();
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 0 });

    expect(app.wire.length).toBeGreaterThan(0);
    const last = app.wire.length;
    await app.visit();
    expect(app.wire.slice(last).every(({ announces }) => !announces)).toBe(true);
  });

  test('un 304 rendu après une coupure ne dit rien des accusés : le fil se relit en entier', async () => {
    const app = await heldThread();
    const release = app.hold();
    const close = app.observe('c-a');
    app.drop();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { heard: false });
    release();
    await app.settled();
    close();

    expect(outcome(app.wire.slice(-2))).toEqual([
      { announces: true, status: 304 },
      { announces: false, status: 200 },
    ]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('un accusé arrivé seul pour plusieurs messages fait relire le fil en entier', async () => {
    const app = openedApp();
    app.server.rows = { 'c-a': [servedRow('c-a', 1), servedRow('c-a', 2)] };
    app.authenticate();
    await app.visit();
    app.receipt('c-a-m1', { deliveredCount: 1, readCount: 1 }, { heard: false });
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m1')).toMatchObject({ deliveredCount: 1, readCount: 1 });
  });

  test('le pair répond puis lit : son accusé ne décrit que son propre message, et les miens se relisent', async () => {
    const app = await answeredThread({ deliveredCount: 1 });
    app.receipt('c-a-m1', { deliveredCount: 1, readCount: 1 }, { heard: false });
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m1')).toMatchObject({ deliveredCount: 1, readCount: 1 });
  });

  test('la remise d’un pair vaut aussi pour mon message d’avant sa réponse', async () => {
    const app = await answeredThread();
    app.receipt('c-a-m1', { deliveredCount: 1, readCount: 0 }, { heard: false });
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 }, { type: 'received' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m1')).toMatchObject({ deliveredCount: 1, readCount: 0 });
  });

  test('un accusé sans décompte est le chemin d’erreur de la passerelle : quelqu’un a lu, rien ne dit quoi', async () => {
    const app = await heldThread();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { heard: false });
    app.fire(SERVER_EVENTS.READ_STATUS_UPDATED, {
      conversationId: 'c-a',
      participantId: 'p-bob',
      userId: 'u-bob',
      type: 'read',
      updatedAt: '2026-12-28T08:00:59.000Z',
      summary: { totalMembers: 0, deliveredCount: 0, readCount: 0 },
    });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('le même chemin d’erreur sur MA lecture ne dit rien de mes messages', async () => {
    const app = await heldThread();
    app.fire(SERVER_EVENTS.READ_STATUS_UPDATED, {
      conversationId: 'c-a',
      participantId: `p-${VIEWER}`,
      userId: VIEWER,
      type: 'read',
      updatedAt: '2026-12-28T08:00:59.000Z',
      summary: { totalMembers: 0, deliveredCount: 0, readCount: 0 },
    });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
  });

  test('mes accusés coupés ou rétablis, d’ici ou d’un autre appareil, changent ce que je vois des leurs : le fil se relit en entier', async () => {
    const app = await heldThread();
    app.server.rows = { 'c-a': (app.server.rows['c-a'] ?? []).map((row) => ({ ...row, readCount: 0 })) };
    app.fire(SERVER_EVENTS.USER_PREFERENCES_UPDATED, { userId: VIEWER, category: 'application' });
    expect(outcome(await app.visit())).toEqual([{ announces: true, status: 304 }]);

    app.fire(SERVER_EVENTS.USER_PREFERENCES_UPDATED, { userId: VIEWER, category: 'privacy' });
    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m1')?.readCount).toBe(0);
  });

  test('un membre arrivé ou parti change le nombre de destinataires : le fil se relit en entier', async () => {
    for (const event of [
      SERVER_EVENTS.CONVERSATION_PARTICIPANT_JOINED,
      SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT,
      SERVER_EVENTS.CONVERSATION_PARTICIPANT_BANNED,
      SERVER_EVENTS.CONVERSATION_PARTICIPANT_UNBANNED,
    ]) {
      const app = await heldThread();
      app.server.rows = { 'c-a': (app.server.rows['c-a'] ?? []).map((row) => ({ ...row, recipientCount: 1 })) };
      app.fire(event, { conversationId: 'c-a', userId: 'u-eve', participantId: 'p-eve', memberCount: 2 });

      expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
      expect(app.row('c-a-m2')?.recipientCount).toBe(1);
    }
  });
});

/**
 * EN GROUPE, UN COMPTE NE DIT PAS QUI (#26651) — un lecteur du web fait partir
 * un seul résumé, celui du dernier message : que mon message d'avant en compte
 * autant ne prouve pas que CE lecteur y est compté. Il l'est si la socket l'a
 * déjà annoncé jusque-là.
 */
describe('en groupe : un lecteur annoncé par le seul dernier message', () => {
  const deliveryIn = (app: ReturnType<typeof openedApp>, messageId: string) => {
    const row = app.row(messageId);
    return row === undefined ? undefined : deliveryOf(row);
  };

  /** Bob et Carole me lisent. Le fil est tenu sous la capacité, et son dernier message a déjà bougé. */
  async function group(rows: readonly ServedRow[], moved: Parameters<ReturnType<typeof openedApp>['receipt']>) {
    const app = openedApp();
    app.server.rows = { 'c-a': rows };
    app.authenticate();
    await app.visit();
    app.receipt(...moved);
    expect(outcome(await app.visit())).toEqual([{ announces: true, status: 200 }]);
    return app;
  }

  /** Bob a lu mon premier message, puis répondu ; j'ai lu sa réponse. */
  const answered = (mineBefore: Partial<ServedRow> = {}) =>
    group(
      [servedRow('c-a', 1, { deliveredCount: 2, readCount: 1, ...mineBefore }), servedRow('c-a', 2, { senderId: 'u-bob', deliveredCount: 1 })],
      ['c-a-m2', { deliveredCount: 1, readCount: 1 }, { by: VIEWER }],
    );

  /** Mes deux messages, le premier lu par Bob, le second par personne. */
  const twoOfMine = (first: Partial<ServedRow> = {}) =>
    group(
      [servedRow('c-a', 1, { deliveredCount: 2, readCount: 1, ...first }), servedRow('c-a', 2, { deliveredCount: 1 })],
      ['c-a-m2', { deliveredCount: 2, readCount: 0 }, { type: 'received' }],
    );

  test('Bob a répondu, Carole ouvre le fil : mon message, lu par tous, l’est aussi à l’écran', async () => {
    const app = await answered();
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('Carole lit d’un coup mes deux messages, dont Bob avait déjà lu le premier : il passe à « lu »', async () => {
    const app = await twoOfMine();
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('deux invités sont deux lecteurs : avoir entendu l’un ne vaut pas pour l’autre', async () => {
    const app = await twoOfMine({ recipientCount: 3 });
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { by: 'p-eve', isGuest: true });
    app.receipt('c-a-m1', { deliveredCount: 3, readCount: 3 }, { heard: false, by: 'p-zoe', isGuest: true });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 }, { by: 'p-zoe', isGuest: true });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('un lecteur déjà entendu sur mon message d’avant ne fait rien relire, même si un autre ne l’a jamais lu', async () => {
    const app = await twoOfMine({ recipientCount: 3 });
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole' });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(app.row('c-a-m1')?.readCount).toBe(2);
  });

  test('Carole n’a d’abord lu qu’une partie du fil : l’accusé nomme le dernier message sans l’y compter, et la suite se voit quand même', async () => {
    const app = await group(
      [servedRow('c-a', 1, { deliveredCount: 2, readCount: 1 }), servedRow('c-a', 2, { deliveredCount: 2, readCount: 1 }), servedRow('c-a', 3, { senderId: 'u-bob', deliveredCount: 1 })],
      ['c-a-m3', { deliveredCount: 1, readCount: 1 }, { by: VIEWER }],
    );
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m3', { deliveredCount: 1, readCount: 1 }, { by: 'u-carole' });
    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect([deliveryIn(app, 'c-a-m1'), deliveryIn(app, 'c-a-m2')]).toEqual(['read', 'delivered']);

    app.receipt('c-a-m3', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole', type: 'received' });
    await app.visit();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m3', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });
    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m2')).toBe('read');
  });

  test('Carole reçoit sans lire : la remise ne fait rien relire', async () => {
    const app = await answered();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole', type: 'received' });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
  });

  test('un accusé que la socket n’a jamais apporté se voit au compte du suivant', async () => {
    const app = await twoOfMine({ readCount: 0 });
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 1 }, { by: 'u-bob' });
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { by: 'u-bob' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('une remise manquée se voit au compte de la suivante', async () => {
    const app = await twoOfMine({ recipientCount: 3 });
    app.receipt('c-a-m1', { deliveredCount: 3, readCount: 1 }, { heard: false, by: 'u-carole', type: 'received' });
    app.receipt('c-a-m2', { deliveredCount: 3, readCount: 0 }, { by: 'u-carole', type: 'received' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m1')?.deliveredCount).toBe(3);
  });

  test('un lecteur entendu sur mon premier message a encore à dire du suivant', async () => {
    const app = await group(
      [servedRow('c-a', 1, { deliveredCount: 2, readCount: 0 }), servedRow('c-a', 2, { deliveredCount: 2, readCount: 1 }), servedRow('c-a', 3, { deliveredCount: 1 })],
      ['c-a-m3', { deliveredCount: 2, readCount: 0 }, { type: 'received' }],
    );
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole' });
    await app.visit();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m3', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m2')).toBe('read');
  });

  test('la remise ne vaut pas lecture : Carole reçoit d’abord, puis lit', async () => {
    const app = await group(
      [servedRow('c-a', 1, { deliveredCount: 2, readCount: 1 }), servedRow('c-a', 2, { senderId: 'u-bob' })],
      ['c-a-m2', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole', type: 'received' }],
    );
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('ce que Carole a lu dans un autre fil ne dit rien de celui-ci', async () => {
    const app = await twoOfMine();
    app.server.rows = { ...app.server.rows, 'c-b': [servedRow('c-b', 9)] };
    await app.visit('c-b');
    app.receipt('c-b-m9', { deliveredCount: 1, readCount: 1 }, { by: 'u-carole' });
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 1 }, { by: 'u-carole' });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('mon message d’APRÈS celui qu’elle a lu n’a rien à y gagner', async () => {
    const app = await twoOfMine();
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('ni un message supprimé ni un envoi encore en vol n’attendent un accusé', async () => {
    const app = await group(
      [servedRow('c-a', 1, { deletedAt: '2026-12-28T08:00:01.500Z' }), servedRow('c-a', 3, { senderId: 'u-bob', deliveredCount: 1 })],
      ['c-a-m3', { deliveredCount: 1, readCount: 1 }, { by: VIEWER }],
    );
    const inFlight = localMessage({ id: 'cid-1', clientMessageId: 'cid-1', conversationId: 'c-a', senderId: VIEWER, createdAt: new Date('2026-12-28T08:00:02.000Z') });
    patchThreadMessages(app.queryClient, 'c-a', (messages) => [...messages, inFlight]);
    app.receipt('c-a-m3', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
  });

  test('l’accusé seul arrivé pendant une lecture entière : la page servie avant lui ne permet pas de 304', async () => {
    const app = await answered();
    app.server.rows = { 'c-a': (app.server.rows['c-a'] ?? []).map((row) => (row.id === 'c-a-m2' ? { ...row, content: 'corrigé' } : row)) };
    const release = app.hold();
    const close = app.observe('c-a');
    app.receipt('c-a-m1', { deliveredCount: 2, readCount: 2 }, { heard: false, by: 'u-carole' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 }, { by: 'u-carole' });
    release();
    await app.settled();
    close();
    expect(app.wire.at(-1)).toMatchObject({ ...LIVE, status: 200 });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(deliveryIn(app, 'c-a-m1')).toBe('read');
  });

  test('invité moi-même, ma lecture est dite sous ma participation, et reste la mienne', async () => {
    const app = await answered({ deliveredCount: 0, readCount: 0 });
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 }, { by: VIEWER, isGuest: true });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
  });
});

describe('la page rejouée est bien celle que ce lecteur a lue', () => {
  test('un fil oublié par le cache se relit en entier', async () => {
    const app = await heldThread();
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });
    app.forget('c-a');

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('un message que le cache ne tient plus revient avec ses compteurs du moment', async () => {
    const app = await heldThread();
    patchThreadMessages(app.queryClient, 'c-a', (messages) => messages.filter(({ id }) => id !== 'c-a-m2'));
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });

  test('d’autres langues, ou un autre compte, repartent d’une lecture entière', async () => {
    const languages = await heldThread();
    languages.who.languages = ['fr', 'de'];
    expect((await languages.visit()).some(({ announces }) => announces)).toBe(false);

    const account = await heldThread();
    account.who.identity = 'u:bob';
    expect((await account.visit()).some(({ announces }) => announces)).toBe(false);
  });

  test('la mémoire est bornée : au-delà de douze fils, le plus ancien se relit en entier', async () => {
    const conversations = Array.from({ length: 13 }, (_, i) => `c-${i}`);
    const app = openedApp({ conversations });
    app.authenticate();
    for (const id of conversations) await app.visit(id);
    for (const id of conversations) app.receipt(`${id}-m2`, { deliveredCount: 1, readCount: 0 });

    expect((await app.visit('c-0')).map(({ announces }) => announces)).toEqual([false]);
    expect((await app.visit('c-12')).map(({ announces }) => announces)).toEqual([true]);
  });
});

/**
 * LE REPLI — la passerelle d'avant `live-receipts` ne lit pas l'annonce : ETag
 * fort sur le corps entier. Un relais peut aussi retirer l'ETag. Rien ne change
 * à l'écran.
 */
describe('contre une passerelle qui ne connaît pas la capacité', () => {
  test('un accusé rend la page entière, lue telle quelle, compteurs compris', async () => {
    const app = await heldThread({ kind: 'strict-only' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });

    expect(outcome(await app.visit())).toEqual([{ announces: true, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ content: 'message 2', deliveredCount: 2, readCount: 2 });
  });

  test('un fil inchangé revient en 304, et l’écran garde sa page', async () => {
    const app = await heldThread({ kind: 'strict-only' });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(app.row('c-a-m2')).toMatchObject({ content: 'message 2', deliveredCount: 1, readCount: 0 });
  });

  test('un résumé qui ne nomme pas son message décrit le dernier du fil : mes messages d’avant se relisent', async () => {
    const app = openedApp();
    app.server.rows = { 'c-a': [servedRow('c-a', 1, { recipientCount: 1 }), servedRow('c-a', 2, { recipientCount: 1 })] };
    app.authenticate();
    await app.visit();
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 0 }, { type: 'received' });
    await app.visit();
    app.receipt('c-a-m1', { deliveredCount: 1, readCount: 1 }, { heard: false });
    app.receipt('c-a-m2', { deliveredCount: 1, readCount: 1 }, { isNamed: false });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m1')).toMatchObject({ deliveredCount: 1, readCount: 1 });
  });

  test('un résumé qui ne nomme pas son message, dans un fil où je n’en ai qu’un, ne fait rien relire', async () => {
    const app = openedApp();
    app.server.rows = { 'c-a': [servedRow('c-a', 1, { recipientCount: 1 })] };
    app.authenticate();
    await app.visit();
    app.receipt('c-a-m1', { deliveredCount: 1, readCount: 0 }, { type: 'received', isNamed: false });
    await app.visit();
    app.receipt('c-a-m1', { deliveredCount: 1, readCount: 1 }, { isNamed: false });

    expect(await app.visit()).toEqual([{ ...LIVE, status: 304, bytes: 0 }]);
    expect(app.row('c-a-m1')).toMatchObject({ deliveredCount: 1, readCount: 1 });
  });

  test('sans ETag, la capacité n’est jamais annoncée et la page est lue telle quelle', async () => {
    const app = await heldThread({ kind: 'no-etag' });
    app.receipt('c-a-m2', { deliveredCount: 2, readCount: 2 });

    expect(outcome(await app.visit())).toEqual([{ announces: false, status: 200 }]);
    expect(app.row('c-a-m2')).toMatchObject({ deliveredCount: 2, readCount: 2 });
  });
});
