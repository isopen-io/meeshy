import { afterEach, describe, expect, test } from 'bun:test';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { messageSchema } from '@meeshy/shared/types/api-schemas';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { IDENTITY_REF_SURFACE_CAPABILITIES, withIdentityVersion } from '@meeshy/shared/utils/person-identity';

import { MESSAGES_IDENTITY_REF_CAPABILITY, UNRESOLVED_IDENTITIES, type IdentityRefPort } from '@/lib/people/identity-ref-read';
import { observedPeople } from '@/lib/people/identity-refs';
import { knownPeople } from '@/lib/people/known-people-instance';
import { createKnownPeopleStore, type KnownPeopleStore } from '@/lib/people/known-people-store';
import { participantAvatarOf } from '@/lib/view/conversation';
import { mediaCarrierOf } from '@/lib/view/media';
import { deferred } from '@/test-support/live-relecture';

import { CAPABILITIES_HEADER } from './capabilities';
import { httpTransport } from './client';
import { loadMediaHubPage } from './conversation-media-hub';
import { createHttpTransport, type HttpTransport } from './http';
import { loadMessages } from './messages';
import { loadMessagesWindow } from './messages-window';
import { createIdentityResolver, loadPersonIdentities } from './person-identities';
import { loadPinnedMessages } from './pinned-messages';

/* Le code de la passerelle lui-même, chargé par son adresse : elle se compile sous ses options, pas sous celles du web. */
const { withPeopleReduced } = (await import(new URL('../../../../../services/gateway/src/routes/identity-ref-surfaces.ts', import.meta.url).href)) as {
  readonly withPeopleReduced: <T>(value: T, keepWhole: ReadonlySet<string>) => T;
};
/* Et son sérialiseur : le schéma de la route décide de ce qui part, un nom absent compris. */
const { default: serializerOf } = (await import(new URL('../../../../../services/gateway/node_modules/fast-json-stringify/index.js', import.meta.url).href)) as {
  readonly default: (schema: object) => (value: unknown) => string;
};
const asServed = serializerOf({ type: 'array', items: messageSchema });
const throughSchema = (rows: readonly object[]): readonly object[] => JSON.parse(asServed(rows)) as readonly object[];

/**
 * **UNE FENÊTRE DE MESSAGES ARRIVE SANS LES IDENTITÉS DÉJÀ CONNUES** (#26651,
 * #23294) — cinquante messages répètent les trois mêmes auteurs. Sous
 * `identity-ref-messages`, la passerelle les sert réduits à leur identifiant et
 * à leur version, et le web les complète depuis le cache de personnes AVANT que
 * la page n'entre dans le cache de requêtes. Même règle qu'iOS
 * (`SurfaceIdentityHydrator`).
 */
const RING: ServedProfileDecorItem = { pack: 'meeshy-rings', item: 'aurore', origin: 'builtin', contract: null };

type Account = { readonly id: string; readonly username: string; readonly displayName: string | null; readonly avatar: string | null; readonly profileDecor?: { readonly avatarRing: ServedProfileDecorItem } };

const ADA: Account = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'ada', displayName: 'Ada Lovelace', avatar: 'https://cdn.test/ada.webp', profileDecor: { avatarRing: RING } };
const BOB: Account = { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', username: 'bob', displayName: 'Bob', avatar: null };
const EVE: Account = { id: 'eeeeeeeeeeeeeeeeeeeeeeee', username: 'eve', displayName: 'Ève', avatar: 'https://cdn.test/eve.webp' };
const PEOPLE = [ADA, BOB, EVE];
/** Un compte sans nom affiché : le schéma de la route sert ce nom absent en chaîne vide. */
const NAMELESS: Account = { id: 'dddddddddddddddddddddddd', username: 'solo', displayName: null, avatar: null };

/** L'auteur tel que `messages-list-query.ts` le compose : un participant, l'identité servie, la version de son COMPTE. */
const senderOf = (account: Account, served: Partial<Account> = {}) => ({
  id: `participant-${account.username}`,
  userId: account.id,
  type: 'user',
  isOnline: null,
  lastActiveAt: null,
  username: account.username,
  displayName: account.displayName,
  avatar: account.avatar,
  ...(account.profileDecor === undefined ? {} : { profileDecor: account.profileDecor }),
  ...served,
  identityVersion: withIdentityVersion(account).identityVersion,
});

const GUEST = { id: 'participant-invite', userId: null, type: 'anonymous', username: 'ano_x1', displayName: 'Invitée', avatar: null, isOnline: null, lastActiveAt: null };

const row = (n: number, sender: object) => ({
  id: `m${n}`,
  conversationId: 'c-a',
  senderId: 'participant',
  content: `message ${n}`,
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  reactionCount: 0,
  attachments: [],
  translations: [],
  deliveredCount: 0,
  readCount: 0,
  createdAt: new Date(Date.UTC(2026, 11, 28, 8, 0, n)).toISOString(),
  sender,
});

type Gateway = {
  /** `reduces` : celle de dev et de la production ; `whole` : celle d'avant, qui ignore la capacité. */
  readonly messages?: 'reduces' | 'whole' | 'always-reduced';
  readonly identities?: 'serves' | 'forgets' | 'over-budget' | 'unavailable';
  /** Les comptes que la passerelle garde entiers : ils ont bloqué ce lecteur. */
  readonly blocks?: readonly Account[];
  /** Le compte ouvert sur l'appareil, relu par le transport au départ et à l'arrivée de chaque requête. */
  readonly session?: { account: string };
};

const DEFAULT_ROWS = Array.from({ length: 50 }, (_, index) => row(50 - index, senderOf(PEOPLE[index % PEOPLE.length] as Account)));

const REFUSALS = {
  'over-budget': { status: 429, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' },
  unavailable: { status: 503, code: 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE' },
} as const;

type Wire = { readonly kind: 'messages' | 'identities'; readonly capabilities: string | null; readonly bytes: number; readonly query: URLSearchParams };

/** La passerelle au bout du vrai transport : sa réduction, son enveloppe, ses refus. */
function gatewayApp({ rows = DEFAULT_ROWS, messages = 'reduces', identities = 'serves', blocks = [], known = [], session }: Gateway & { readonly rows?: readonly object[]; readonly known?: readonly Account[] } = {}) {
  const wire: Wire[] = [];
  const line: { hold: Promise<void> | null } = { hold: null };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://gate.test');
    const capabilities = new Headers(init?.headers).get(CAPABILITIES_HEADER);
    const noted = (kind: Wire['kind'], response: { readonly status: number; readonly body: unknown }): Response => {
      wire.push({ kind, capabilities, bytes: JSON.stringify(response.body).length, query: url.searchParams });
      return reply(response.status, response.body);
    };
    if (url.pathname === usersEndpoints.identities) {
      if (line.hold !== null) await line.hold;
      if (identities === 'over-budget' || identities === 'unavailable') {
        const { status, code } = REFUSALS[identities];
        return noted('identities', { status, body: { success: false, error: code, code } });
      }
      const asked = url.searchParams.get('ids')?.split(',') ?? [];
      const people = identities === 'forgets' ? [] : PEOPLE.filter(({ id }) => asked.includes(id)).map(withIdentityVersion);
      return noted('identities', { status: 200, body: { success: true, data: { people } } });
    }
    if (url.pathname !== conversationsEndpoints.byIdMessages('c-a')) return reply(404, { success: false, error: 'non prévu' });
    const reduces = messages === 'always-reduced' || (messages === 'reduces' && (capabilities ?? '').split(',').includes('identity-ref-messages'));
    const data = throughSchema(reduces ? withPeopleReduced(rows, new Set(blocks.map(({ id }) => id))) : rows);
    return noted('messages', { status: 200, body: { success: true, data, cursorPagination: { limit: 50, hasMore: false, nextCursor: null }, hasNewer: false, meta: { userLanguage: 'fr' } } });
  }) as typeof fetch;
  const transport = createHttpTransport({
    base: '',
    fetchImpl,
    ...(session === undefined ? {} : { identity: () => session.account, credential: () => ({ kind: 'registered', token: `jeton de ${session.account}` }) }),
  });
  const store = createKnownPeopleStore();
  store.remember(known.map((account) => ({ id: account.id, username: account.username, displayName: account.displayName, avatar: account.avatar, ring: account.profileDecor?.avatarRing ?? null, identityVersion: withIdentityVersion(account).identityVersion ?? null })));
  return { transport, store, wire, line, deps: { source: 'gateway' as const, transport, identityRefs: portOn(transport, store) }, sent: () => wire.map(({ kind, capabilities }) => [kind, capabilities]) };
}

const portOn = (transport: HttpTransport, store: KnownPeopleStore, enabled = true): IdentityRefPort => ({
  enabled,
  store,
  resolver: createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) }),
});

const ANNOUNCED = ['messages', 'identity-ref-messages'];
const WHOLE = ['messages', null];
const LOOKUP = ['identities', null];

type SenderView = { readonly displayName?: string | null; readonly user?: { readonly username?: string } | null; readonly profileDecor?: unknown } | null | undefined;
/** Ce que la rangée peint d'un auteur : son nom, sa photo, le profil qu'on ouvre, son contour. */
const painted = (message: { readonly sender?: unknown } | undefined) => {
  const sender = message?.sender as SenderView;
  return {
    name: sender?.displayName,
    photo: participantAvatarOf(sender as Parameters<typeof participantAvatarOf>[0]),
    handle: sender?.user?.username,
    ring: (sender?.profileDecor as { readonly avatarRing?: unknown } | undefined)?.avatarRing,
  };
};
const paintedAccount = (account: Account) => ({ name: account.displayName, photo: account.avatar ?? undefined, handle: account.username, ring: account.profileDecor?.avatarRing });

const messagesOf = async (deps: Parameters<typeof loadMessages>[0]) => {
  const result = await loadMessages(deps);
  if (!result.ok) throw new Error(result.error);
  return result.data.messages;
};

const settled = async (reached: () => boolean): Promise<void> => {
  for (let turn = 0; turn < 100 && !reached(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const named = (messages: readonly { readonly sender?: unknown }[]): boolean => messages.every((message) => (painted(message).name ?? '') !== '');

describe('la fenêtre d’un fil, ses auteurs déjà connus', () => {
  test('la capacité est celle que la passerelle lit', () => {
    expect(MESSAGES_IDENTITY_REF_CAPABILITY).toBe(IDENTITY_REF_SURFACE_CAPABILITIES.messages);
  });

  test('une seule requête, et chaque auteur garde son nom, sa photo, son profil et son contour', async () => {
    const app = gatewayApp({ known: PEOPLE });
    const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });

    expect(app.sent()).toEqual([ANNOUNCED]);
    expect(messages).toHaveLength(50);
    messages.forEach((message, index) => {
      expect(painted(message)).toEqual(paintedAccount(PEOPLE[(49 - index) % PEOPLE.length] as Account));
    });
  });

  test('la page complétée est, champ pour champ, celle que la passerelle sert entière', async () => {
    const reduced = gatewayApp({ known: PEOPLE });
    const whole = gatewayApp({ messages: 'whole', known: PEOPLE });
    expect(await messagesOf({ ...reduced.deps, conversationId: 'c-a' })).toEqual(await messagesOf({ ...whole.deps, conversationId: 'c-a' }));
    expect(reduced.wire[0]?.bytes ?? Infinity).toBeLessThan((whole.wire[0]?.bytes ?? 0) * 0.85);
  });

  test('un auteur sans nom affiché se lit comme servi entier : un nom vide, jamais une valeur nulle', async () => {
    const rows = [row(1, senderOf(NAMELESS))];
    const [completed] = await messagesOf({ ...gatewayApp({ rows, known: [NAMELESS] }).deps, conversationId: 'c-a' });
    const [whole] = await messagesOf({ ...gatewayApp({ rows, messages: 'whole' }).deps, conversationId: 'c-a' });
    if (completed === undefined || whole === undefined) throw new Error('page vide');
    expect(completed).toEqual(whole);
    expect(painted(completed)).toMatchObject({ name: '', handle: 'solo' });
    /* La visionneuse compose les initiales de ce nom : une valeur nulle la faisait tomber. */
    expect(mediaCarrierOf({ message: { ...completed, createdAt: new Date(completed.createdAt) }, caption: { text: '', language: 'fr', translated: false } }).sender).toBeNull();
  });

  test('la page d’avant, la fenêtre autour d’un message et ses deux bords suivent la même loi', async () => {
    const app = gatewayApp({ known: PEOPLE });
    const reads = [
      loadMessages({ ...app.deps, conversationId: 'c-a', before: 'm60' }),
      loadMessagesWindow({ ...app.deps, conversationId: 'c-a', param: { around: 'm20' } }),
      loadMessagesWindow({ ...app.deps, conversationId: 'c-a', param: { before: 'm1' } }),
      loadMessagesWindow({ ...app.deps, conversationId: 'c-a', param: { after: 'm50' } }),
    ] as const;
    const pages = await Promise.all(reads);
    expect(app.sent()).toEqual([ANNOUNCED, ANNOUNCED, ANNOUNCED, ANNOUNCED]);
    pages.forEach((page) => {
      expect(page.ok && named(page.data.messages)).toBe(true);
    });
  });

  test('les messages épinglés et l’index des médias, servis par la même route, aussi', async () => {
    const app = gatewayApp({ known: PEOPLE });
    const pinned = await loadPinnedMessages({ ...app.deps, conversationId: 'c-a' });
    const media = await loadMediaHubPage({ ...app.deps, conversationId: 'c-a', kind: 'visual', term: null });
    expect(app.sent()).toEqual([ANNOUNCED, ANNOUNCED]);
    expect(pinned.ok && painted(pinned.data[0]).name).toBe('Ada Lovelace');
    expect(media.ok && painted(media.data.messages[0]).name).toBe('Ada Lovelace');
  });
});

describe('un auteur que l’appareil ne connaît pas encore', () => {
  test('est demandé en UN lot, puis la fenêtre suivante tient en une requête', async () => {
    const app = gatewayApp({ known: [ADA] });
    const first = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED, LOOKUP]);
    expect(app.wire[1]?.query.get('ids')).toBe([BOB.id, EVE.id].join(','));
    expect(first.map((message) => painted(message).name).slice(-3)).toEqual(['Ève', 'Bob', 'Ada Lovelace']);

    await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent().slice(2)).toEqual([ANNOUNCED]);
  });

  test('connu dans une autre version : il est redemandé, l’ancien nom ne s’affiche pas', async () => {
    const app = gatewayApp({ known: [ADA, EVE, { ...BOB, displayName: 'Ancien nom' }] });
    const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED, LOOKUP]);
    expect(messages.map((message) => painted(message).name)).not.toContain('Ancien nom');
  });

  test('une page plus ancienne gardée par l’appareil ne fait pas redemander qui a changé de photo depuis', async () => {
    const before = { ...ADA, username: 'ada_ancienne', profileDecor: { avatarRing: { ...RING, item: 'braise' } } };
    const kept = await messagesOf({ ...gatewayApp({ messages: 'whole', rows: [row(1, senderOf(before))] }).deps, conversationId: 'c-a' });

    const app = gatewayApp({ known: PEOPLE });
    /* Le cache de requêtes rend le fil entier à chaque relecture, ses pages anciennes comprises (`known-people-binding.ts`). */
    app.store.remember(observedPeople([await messagesOf({ ...app.deps, conversationId: 'c-a' }), kept]));
    const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED, ANNOUNCED]);
    expect(painted(messages.at(-1))).toEqual(paintedAccount(ADA));
  });

  test('citer quelqu’un sous son surnom ne le fait pas redemander à chaque ouverture du fil', async () => {
    const { identityVersion: _version, ...quoted } = senderOf(BOB, { displayName: 'Bobby', avatar: 'https://cdn.test/bobby.webp' });
    const answer = { ...row(2, senderOf(BOB)), replyTo: { id: 'm0', content: 'avant', createdAt: '2026-12-28T07:00:00.000Z', sender: quoted } };
    const app = gatewayApp({ rows: [answer, row(1, senderOf(ADA))], known: PEOPLE });
    const opened = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(opened.at(-1)).toMatchObject({ sender: { displayName: 'Bob' }, replyTo: { sender: { userId: BOB.id, displayName: 'Bobby' } } });

    app.store.remember(observedPeople(opened));
    await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED, ANNOUNCED]);
  });

  test('demandé par un compte quitté avant la réponse : au retour, le fil le redemande et s’affiche', async () => {
    const session = { account: 'u:moi' };
    const app = gatewayApp({ session });
    const answer = deferred<void>();
    app.line.hold = answer.promise;
    void loadMessages({ ...app.deps, conversationId: 'c-a' });
    await settled(() => app.wire.length === 1);

    /* Le départ d'un compte vide le cache de personnes (`bindKnownPeople`), et le transport ne règle jamais sa réponse. */
    session.account = 'u:autre';
    app.store.clear();
    app.line.hold = null;
    answer.resolve();
    await settled(() => app.wire.length === 2);
    session.account = 'u:moi';
    app.store.clear();

    const back = await Promise.race([messagesOf({ ...app.deps, conversationId: 'c-a' }), new Promise<'jamais'>((resolve) => setTimeout(() => resolve('jamais'), 2_000))]);
    expect(back === 'jamais' ? back : named(back)).toBe(true);
    expect(app.sent().slice(2)).toEqual([ANNOUNCED, LOOKUP]);
  });

  (['forgets', 'over-budget', 'unavailable'] as const).forEach((identities) => {
    test(`introuvable (${identities}) : la même fenêtre est relue sans la capacité, tous les noms arrivent`, async () => {
      const app = gatewayApp({ identities });
      const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });
      expect(app.sent()).toEqual([ANNOUNCED, LOOKUP, WHOLE]);
      expect(app.wire[2]?.query.toString()).toBe(app.wire[0]?.query.toString() ?? '');
      expect(named(messages)).toBe(true);
    });
  });

  test('une copie hors ligne réduite que rien ne complète échoue : elle n’efface pas les noms déjà affichés', async () => {
    const app = gatewayApp({ messages: 'always-reduced', identities: 'unavailable' });
    expect(await loadMessages({ ...app.deps, conversationId: 'c-a' })).toMatchObject({ ok: false, code: UNRESOLVED_IDENTITIES });
  });
});

describe('ce que la passerelle garde entier se lit comme aujourd’hui', () => {
  test('une passerelle d’avant la capacité : une requête, la page inchangée', async () => {
    const app = gatewayApp({ messages: 'whole' });
    const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED]);
    expect(messages).toEqual(await messagesOf({ source: 'gateway', transport: app.transport, conversationId: 'c-a' }));
    expect(painted(messages.at(-1)).name).toBe('Ada Lovelace');
  });

  test('un surnom, un invité et une personne qui m’a bloqué gardent ce qui est servi', async () => {
    const rows = [row(4, senderOf(ADA)), row(3, senderOf(BOB, { displayName: 'Bobby' })), row(2, GUEST), row(1, senderOf(EVE))];
    const app = gatewayApp({ rows, known: [ADA], blocks: [EVE] });
    const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED]);
    expect(messages.map((message) => [painted(message).name, painted(message).handle])).toEqual([
      ['Ève', 'eve'],
      ['Invitée', undefined],
      ['Bobby', 'bob'],
      ['Ada Lovelace', 'ada'],
    ]);
  });

  test('le surnom d’une conversation ne nomme pas la personne dans une autre', async () => {
    const elsewhere = gatewayApp({ messages: 'whole', rows: [row(1, senderOf(BOB, { displayName: 'Bobby', avatar: 'https://cdn.test/bobby.webp' }))] });
    const nicknamed = await messagesOf({ ...elsewhere.deps, conversationId: 'c-a' });
    expect(painted(nicknamed[0]).name).toBe('Bobby');

    const app = gatewayApp({ rows: [row(1, senderOf(BOB))] });
    app.store.remember(observedPeople(nicknamed));
    expect(painted((await messagesOf({ ...app.deps, conversationId: 'c-a' }))[0])).toEqual(paintedAccount(BOB));
  });

  test('un message dont le contenu imite une personne réduite s’affiche, sans requête d’identité', async () => {
    const forged = { ...row(1, senderOf(ADA)), metadata: { id: BOB.id, identityVersion: 'forgée' } };
    const app = gatewayApp({ rows: [forged], known: [ADA] });
    const messages = await messagesOf({ ...app.deps, conversationId: 'c-a' });
    expect(app.sent()).toEqual([ANNOUNCED]);
    expect(messages[0]).toMatchObject({ id: 'm1', metadata: forged.metadata });
  });

  test('capacité coupée à la construction, ou transport sans cache de personnes : aucun en-tête', async () => {
    const app = gatewayApp();
    await loadMessages({ ...app.deps, identityRefs: portOn(app.transport, app.store, false), conversationId: 'c-a' });
    await loadMessages({ source: 'gateway', transport: app.transport, conversationId: 'c-a' });
    expect(app.sent()).toEqual([WHOLE, WHOLE]);
  });
});

describe('le fil de l’application', () => {
  const { request } = httpTransport;
  afterEach(() => {
    httpTransport.request = request;
    knownPeople.clear();
  });

  test('annonce la capacité et se complète depuis le cache de personnes de l’onglet, sans que l’appelant pose rien', async () => {
    const app = gatewayApp();
    httpTransport.request = app.transport.request;
    const messages = await messagesOf({ source: 'gateway', transport: httpTransport, conversationId: 'c-a', threadLanguages: () => null });
    expect(app.sent()).toEqual([ANNOUNCED, LOOKUP]);
    expect(named(messages)).toBe(true);
    expect(knownPeople.person(ADA.id)).toMatchObject({ displayName: 'Ada Lovelace', ring: RING });
  });
});
