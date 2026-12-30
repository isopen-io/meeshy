import crypto from 'crypto';

import { findFirstIn, findUniqueIn, matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';

import {
  WHATSAPP_CHALLENGES_PER_WINDOW,
  WHATSAPP_CHALLENGE_TTL_SECONDS,
  confirmWhatsAppChallenge,
  createWhatsAppChallenge,
  inboundVerificationMessages,
  isWhatsAppSignatureValid,
  isWhatsAppVerifyTokenValid,
  whatsappChallengeStatus,
  whatsappVerificationConfig,
  WhatsAppChallengeStoreUnavailable,
  type ChallengeStore,
  type WhatsAppVerificationConfig,
  type WhatsAppVerificationStore,
} from '../whatsapp-verification';
import { phoneNumberLockKey } from '../phone-number-lock';

/** `phoneVerifiedAt` ABSENT = compte créé par un admin, qui ne l'écrit jamais. */
type UserRow = {
  readonly id: string;
  readonly phoneNumber: string | null;
  readonly phoneVerifiedAt?: Date | null;
  readonly isActive: boolean;
};

const config = (): WhatsAppVerificationConfig => ({
  businessNumber: '33100000000',
  appSecret: 'app-secret-with-enough-entropy',
  verifyToken: 'verify-token-with-enough-entropy',
});

const memoryStore = () => {
  const entries = new Map<string, { value: string; ttl: number | undefined }>();
  const store: ChallengeStore = {
    getStrict: async (key) => entries.get(key)?.value ?? null,
    setStrict: async (key, value, ttl) => {
      entries.set(key, { value, ttl });
    },
    setnxStrict: async (key, value, ttl) => {
      if (entries.has(key)) return false;
      entries.set(key, { value, ttl });
      return true;
    },
    advanceStrict: async (key, from, to, ttl) => {
      if (entries.get(key)?.value !== from) return false;
      entries.set(key, { value: to, ttl });
      return true;
    },
    delIfStrict: async (key, value) => entries.get(key)?.value === value && entries.delete(key),
  };
  return { store, entries };
};

const down = async (): Promise<never> => {
  throw new Error('redis down');
};

const failingStore = (): ChallengeStore => ({
  getStrict: down,
  setStrict: down,
  setnxStrict: down,
  advanceStrict: down,
  delIfStrict: down,
});

type Where = Record<string, unknown>;

/**
 * La base, avec la sémantique de PRISMA sur MongoDB (`helpers/mongo-where`) :
 * `{ champ: null }` ne trouve PAS une ligne où la clé est absente. Un double
 * maison qui confondait les deux a laissé passer un défaut qui rendait la
 * fonctionnalité morte pour les comptes créés par un admin.
 */
const userWorld = (rows: readonly UserRow[]) => {
  const users = new Map(rows.map((row) => [row.id, { ...row }]));
  const updates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const all = () => [...users.values()] as MongoDocument[];
  const prisma = {
    user: {
      findUnique: (args: { where: Where; select?: Where }) => findUniqueIn(all())(args),
      findFirst: (args: { where: Where }) => findFirstIn(all())(args),
      updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        const hit = all().filter((row) => matchesMongoWhere(row, where)) as UserRow[];
        hit.forEach((row) => {
          updates.push({ id: row.id, data });
          users.set(row.id, { ...row, ...data } as UserRow);
        });
        return { count: hit.length };
      },
    },
  } as unknown as WhatsAppVerificationStore;
  return { prisma, users, updates };
};

const alice = (overrides: Partial<UserRow> = {}): UserRow => ({
  id: '64b000000000000000000001',
  phoneNumber: '+33612345678',
  isActive: true,
  ...overrides,
});

const engagement = () => {
  const calls: Array<[string, string]> = [];
  return {
    calls,
    recorder: {
      recordActivity: async (userId: string, operation: string) => {
        calls.push([userId, operation]);
        return undefined as never;
      },
    },
  };
};

const now = () => new Date('2026-12-15T10:00:00Z');

const codeOf = (link: string): string => {
  const text = new URL(link).searchParams.get('text') ?? '';
  const match = /MEESHY-([A-Z2-9]{8})/.exec(text);
  if (!match) throw new Error(`no code in ${text}`);
  return match[1];
};

const createFor = async (userId = alice().id, world = userWorld([alice()]), store = memoryStore()) => {
  const result = await createWhatsAppChallenge({ prisma: world.prisma, store: store.store, config: config(), now }, userId);
  return { result, world, store };
};

describe('whatsappVerificationConfig', () => {
  it('rend null tant que les trois variables ne sont pas posées', () => {
    expect(whatsappVerificationConfig({})).toBeNull();
    expect(
      whatsappVerificationConfig({
        WHATSAPP_VERIFICATION_NUMBER: '+33 1 00 00 00 00',
        WHATSAPP_APP_SECRET: 'app-secret-with-enough-entropy',
      }),
    ).toBeNull();
  });

  it('rend null sur un secret trop court, qui ne garderait rien', () => {
    expect(
      whatsappVerificationConfig({
        WHATSAPP_VERIFICATION_NUMBER: '33100000000',
        WHATSAPP_APP_SECRET: 'court',
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token-with-enough-entropy',
      }),
    ).toBeNull();
  });

  it('normalise le numéro professionnel en chiffres', () => {
    expect(
      whatsappVerificationConfig({
        WHATSAPP_VERIFICATION_NUMBER: '+33 1 00 00 00 00',
        WHATSAPP_APP_SECRET: 'app-secret-with-enough-entropy',
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token-with-enough-entropy',
      }),
    ).toEqual({
      businessNumber: '33100000000',
      appSecret: 'app-secret-with-enough-entropy',
      verifyToken: 'verify-token-with-enough-entropy',
    });
  });
});

describe('createWhatsAppChallenge', () => {
  it('rend un lien wa.me vers le numéro Meeshy, pré-rempli avec un code, valable dix minutes', async () => {
    const { result } = await createFor();

    expect(result.kind).toBe('created');
    if (result.kind !== 'created') return;
    const url = new URL(result.link);
    expect(url.origin + url.pathname).toBe('https://wa.me/33100000000');
    expect(codeOf(result.link)).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(result.challengeId).toMatch(/^[0-9a-f]{32}$/);
    expect(result.expiresAt.getTime() - now().getTime()).toBe(WHATSAPP_CHALLENGE_TTL_SECONDS * 1000);
  });

  it('écrit le défi avec la durée de vie annoncée', async () => {
    const { result, store } = await createFor();
    if (result.kind !== 'created') throw new Error(result.kind);

    const ttls = [...store.entries.values()].map((entry) => entry.ttl);
    expect(ttls).toEqual([WHATSAPP_CHALLENGE_TTL_SECONDS, WHATSAPP_CHALLENGE_TTL_SECONDS, WHATSAPP_CHALLENGE_TTL_SECONDS]);
  });

  it('deux défis du même compte portent deux codes différents', async () => {
    const world = userWorld([alice()]);
    const store = memoryStore();
    const first = await createFor(alice().id, world, store);
    const second = await createFor(alice().id, world, store);
    if (first.result.kind !== 'created' || second.result.kind !== 'created') throw new Error('not created');

    expect(codeOf(first.result.link)).not.toBe(codeOf(second.result.link));
    expect(first.result.challengeId).not.toBe(second.result.challengeId);
  });

  it('refuse un compte sans numéro, inconnu ou désactivé', async () => {
    expect((await createFor(alice().id, userWorld([alice({ phoneNumber: null })]))).result).toEqual({
      kind: 'refused',
      reason: 'no-phone',
    });
    expect((await createFor('64b0000000000000000000ff')).result).toEqual({ kind: 'refused', reason: 'no-phone' });
    expect((await createFor(alice().id, userWorld([alice({ isActive: false })]))).result).toEqual({
      kind: 'refused',
      reason: 'no-phone',
    });
  });

  it('refuse un numéro stocké hors E.164 : ses chiffres seuls ne désignent personne', async () => {
    const { result } = await createFor(alice().id, userWorld([alice({ phoneNumber: '612345678' })]));

    expect(result).toEqual({ kind: 'refused', reason: 'not-e164' });
  });

  it('refuse un numéro déjà vérifié', async () => {
    const { result } = await createFor(alice().id, userWorld([alice({ phoneVerifiedAt: new Date() })]));

    expect(result).toEqual({ kind: 'refused', reason: 'already-verified' });
  });

  it('refuse un numéro qu’un AUTRE compte actif a déjà vérifié', async () => {
    const world = userWorld([alice(), alice({ id: '64b000000000000000000002', phoneVerifiedAt: new Date() })]);

    const { result } = await createFor(alice().id, world);

    expect(result).toEqual({ kind: 'refused', reason: 'verified-elsewhere' });
  });

  it('plafonne les défis d’un compte sur la fenêtre de dix minutes', async () => {
    const world = userWorld([alice()]);
    const store = memoryStore();
    const results = [];
    for (let i = 0; i <= WHATSAPP_CHALLENGES_PER_WINDOW; i += 1) {
      results.push((await createFor(alice().id, world, store)).result.kind);
    }

    expect(results.filter((kind) => kind === 'created')).toHaveLength(WHATSAPP_CHALLENGES_PER_WINDOW);
    expect((await createFor(alice().id, world, store)).result).toEqual({ kind: 'refused', reason: 'too-many' });
  });

  it('se dit indisponible quand le magasin partagé ne prend pas le défi, pour que le client garde le SMS', async () => {
    const result = await createWhatsAppChallenge(
      { prisma: userWorld([alice()]).prisma, store: failingStore(), config: config(), now },
      alice().id,
    );

    expect(result).toEqual({ kind: 'unavailable' });
  });
});

describe('isWhatsAppSignatureValid', () => {
  const body = Buffer.from('{"object":"whatsapp_business_account"}');
  const sign = (payload: Buffer, secret = config().appSecret) =>
    `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;

  it('accepte la signature HMAC-SHA256 du corps brut par le secret de l’application', () => {
    expect(isWhatsAppSignatureValid(body, sign(body), config().appSecret)).toBe(true);
  });

  it('refuse un corps modifié après signature', () => {
    expect(isWhatsAppSignatureValid(Buffer.from('{"object":"x"}'), sign(body), config().appSecret)).toBe(false);
  });

  it('refuse une signature faite avec un autre secret', () => {
    expect(isWhatsAppSignatureValid(body, sign(body, 'another-secret-entirely'), config().appSecret)).toBe(false);
  });

  it('refuse un en-tête absent, sans préfixe, ou de mauvaise longueur', () => {
    const digest = sign(body).slice('sha256='.length);
    expect(isWhatsAppSignatureValid(body, undefined, config().appSecret)).toBe(false);
    expect(isWhatsAppSignatureValid(body, digest, config().appSecret)).toBe(false);
    expect(isWhatsAppSignatureValid(body, 'sha256=abcd', config().appSecret)).toBe(false);
  });
});

describe('isWhatsAppVerifyTokenValid', () => {
  it('n’accepte que le jeton de vérification configuré', () => {
    expect(isWhatsAppVerifyTokenValid(config().verifyToken, config().verifyToken)).toBe(true);
    expect(isWhatsAppVerifyTokenValid('verify-token-with-enough-entropX', config().verifyToken)).toBe(false);
    expect(isWhatsAppVerifyTokenValid(undefined, config().verifyToken)).toBe(false);
  });
});

describe('inboundVerificationMessages', () => {
  const payload = (overrides: { display?: string; messages?: unknown[] } = {}) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: overrides.display ?? '33100000000', phone_number_id: '1' },
              messages: overrides.messages ?? [
                { from: '33612345678', id: 'wamid.1', type: 'text', text: { body: 'MEESHY-ABCD2345 ✅' } },
              ],
            },
          },
        ],
      },
    ],
  });

  it('extrait l’expéditeur et le texte des messages reçus sur le numéro Meeshy', () => {
    expect(inboundVerificationMessages(payload(), config())).toEqual([
      { from: '33612345678', text: 'MEESHY-ABCD2345 ✅' },
    ]);
  });

  it('ignore les messages reçus sur un AUTRE numéro de la même application', () => {
    expect(inboundVerificationMessages(payload({ display: '33199999999' }), config())).toEqual([]);
  });

  it('ignore les messages qui ne sont pas du texte, et les accusés de statut', () => {
    expect(
      inboundVerificationMessages(payload({ messages: [{ from: '33612345678', id: 'w', type: 'image', image: {} }] }), config()),
    ).toEqual([]);
    expect(inboundVerificationMessages({ object: 'whatsapp_business_account', entry: [] }, config())).toEqual([]);
  });

  it('écarte un message sans `from` (expéditeur à nom d’utilisateur) SANS perdre ses voisins du lot', () => {
    expect(
      inboundVerificationMessages(
        payload({
          messages: [
            { id: 'w0', type: 'text', text: { body: 'MEESHY-AAAA2222' } },
            { from: '33612345678', id: 'w1', type: 'text', text: { body: 'MEESHY-ABCD2345' } },
          ],
        }),
        config(),
      ),
    ).toEqual([{ from: '33612345678', text: 'MEESHY-ABCD2345' }]);
  });

  it('écarte une `entry` d’une autre forme sans perdre les autres', () => {
    const good = payload();
    const mixed = { ...good, entry: [{ id: 'x', changes: [{ field: 'messages', value: { metadata: { display_phone_number: 7 } } }] }, ...good.entry] };

    expect(inboundVerificationMessages(mixed, config())).toEqual([{ from: '33612345678', text: 'MEESHY-ABCD2345 ✅' }]);
  });

  it('rend une liste vide sur une charge qui n’a pas la forme de Meta', () => {
    expect(inboundVerificationMessages({ hello: 'world' }, config())).toEqual([]);
    expect(inboundVerificationMessages(null, config())).toEqual([]);
  });
});

describe('confirmWhatsAppChallenge', () => {
  const created = async (rows: readonly UserRow[] = [alice()]) => {
    const world = userWorld(rows);
    const store = memoryStore();
    const { result } = await createFor(alice().id, world, store);
    if (result.kind !== 'created') throw new Error(result.kind);
    return { world, store, challengeId: result.challengeId, code: codeOf(result.link) };
  };

  const confirm = (
    ctx: { world: ReturnType<typeof userWorld>; store: ReturnType<typeof memoryStore> },
    message: { from: string; text: string },
    recorder = engagement().recorder,
  ) =>
    confirmWhatsAppChallenge({ prisma: ctx.world.prisma, store: ctx.store.store, engagement: recorder, now }, message);

  it('vérifie un compte créé par un admin, dont `phoneVerifiedAt` est ABSENT (et pas null)', async () => {
    const ctx = await created();
    expect('phoneVerifiedAt' in (ctx.world.users.get(alice().id) ?? {})).toBe(false);

    const outcome = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });

    expect(outcome).toEqual({ kind: 'verified', userId: alice().id });
    expect(ctx.world.users.get(alice().id)?.phoneVerifiedAt).toEqual(now());
  });

  it('vérifie aussi un compte dont `phoneVerifiedAt` vaut null', async () => {
    const ctx = await created([alice({ phoneVerifiedAt: null })]);

    expect((await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` })).kind).toBe('verified');
  });

  it('vérifie le numéro quand l’expéditeur WhatsApp EST le numéro du compte', async () => {
    const ctx = await created();
    const credit = engagement();

    const outcome = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code} ✅` }, credit.recorder);

    expect(outcome).toEqual({ kind: 'verified', userId: alice().id });
    expect(ctx.world.users.get(alice().id)?.phoneVerifiedAt).toEqual(now());
    expect(await whatsappChallengeStatus(ctx.store.store, ctx.challengeId)).toBe('verified');
    expect(credit.calls).toEqual([[alice().id, 'profile.phone_verified']]);
  });

  it('lit le code même si l’utilisateur a retouché la casse ou le texte autour', async () => {
    const ctx = await created();

    const outcome = await confirm(ctx, { from: '33612345678', text: `bonjour meeshy-${ctx.code.toLowerCase()} merci` });

    expect(outcome.kind).toBe('verified');
  });

  it('ne vérifie RIEN quand le code arrive depuis un autre numéro, et laisse le défi ouvert au vrai titulaire', async () => {
    const ctx = await created();

    const stolen = await confirm(ctx, { from: '33699999999', text: `MEESHY-${ctx.code}` });

    expect(stolen).toEqual({ kind: 'ignored', reason: 'sender-mismatch' });
    expect(ctx.world.updates).toEqual([]);
    expect(await whatsappChallengeStatus(ctx.store.store, ctx.challengeId)).toBe('pending');

    const genuine = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });
    expect(genuine.kind).toBe('verified');
  });

  it('ne retire rien d’un expéditeur : un `from` qui n’est pas que des chiffres ne correspond à aucun numéro', async () => {
    const ctx = await created();

    const outcome = await confirm(ctx, { from: 'US.336-12345678', text: `MEESHY-${ctx.code}` });

    expect(outcome).toEqual({ kind: 'ignored', reason: 'sender-mismatch' });
  });

  it('un code ne sert qu’une fois', async () => {
    const ctx = await created();
    await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });

    const replay = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });

    expect(replay).toEqual({ kind: 'ignored', reason: 'unknown-code' });
    expect(ctx.world.updates).toHaveLength(1);
  });

  it('deux livraisons SIMULTANÉES du même message (relivraison de Meta) ne valident qu’une fois', async () => {
    const ctx = await created();
    const credit = engagement();
    const message = { from: '33612345678', text: `MEESHY-${ctx.code}` };

    const settled = await Promise.allSettled([confirm(ctx, message, credit.recorder), confirm(ctx, message, credit.recorder)]);
    const redelivered = await confirm(ctx, message, credit.recorder);

    expect(settled.map((outcome) => (outcome.status === 'fulfilled' ? outcome.value.kind : 'relivré'))).toContain('verified');
    expect(redelivered).toEqual({ kind: 'ignored', reason: 'unknown-code' });
    expect(ctx.world.updates).toHaveLength(1);
    expect(credit.calls).toHaveLength(1);
  });

  it('deux défis DISTINCTS du même compte confirmés ensemble ne créditent qu’une fois', async () => {
    const world = userWorld([alice()]);
    const store = memoryStore();
    const first = await createFor(alice().id, world, store);
    const second = await createFor(alice().id, world, store);
    if (first.result.kind !== 'created' || second.result.kind !== 'created') throw new Error('not created');
    const ctx = { world, store };
    const credit = engagement();

    const messages = [first, second].map((challenge) => ({
      from: '33612345678',
      text: `MEESHY-${codeOf(challenge.result.kind === 'created' ? challenge.result.link : '')}`,
    }));

    const settled = await Promise.allSettled(messages.map((message) => confirm(ctx, message, credit.recorder)));
    const redelivered = await Promise.all(
      settled.flatMap((outcome, index) => (outcome.status === 'rejected' ? [confirm(ctx, messages[index], credit.recorder)] : [])),
    );
    const kinds = [
      ...settled.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value.kind] : [])),
      ...redelivered.map((outcome) => outcome.kind),
    ].sort();

    expect(kinds).toEqual(['already-verified', 'verified']);
    expect(world.updates).toHaveLength(1);
    expect(credit.calls).toHaveLength(1);
  });

  it('une écriture refusée par la base rend le code, pour que la relivraison de Meta aboutisse', async () => {
    const ctx = await created();
    const updateMany = ctx.world.prisma.user.updateMany;
    (ctx.world.prisma.user as { updateMany: unknown }).updateMany = async () => {
      throw new Error('mongo down');
    };
    const message = { from: '33612345678', text: `MEESHY-${ctx.code}` };

    await expect(confirm(ctx, message)).rejects.toThrow('mongo down');

    (ctx.world.prisma.user as { updateMany: unknown }).updateMany = updateMany;
    expect(await confirm(ctx, message)).toEqual({ kind: 'verified', userId: alice().id });
  });

  it('ignore un message sans code, ou au code inconnu', async () => {
    const ctx = await created();

    expect(await confirm(ctx, { from: '33612345678', text: 'bonjour' })).toEqual({ kind: 'ignored', reason: 'no-code' });
    expect(await confirm(ctx, { from: '33612345678', text: 'MEESHY-ZZZZ2222' })).toEqual({
      kind: 'ignored',
      reason: 'unknown-code',
    });
  });

  it('ne vérifie pas un compte dont le numéro a CHANGÉ depuis la création du défi', async () => {
    const ctx = await created();
    ctx.world.users.set(alice().id, { ...alice(), phoneNumber: '+33700000000' });

    const outcome = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });

    expect(outcome).toEqual({ kind: 'ignored', reason: 'account-changed' });
    expect(ctx.world.updates).toEqual([]);
    expect(await whatsappChallengeStatus(ctx.store.store, ctx.challengeId)).toBe('failed');
  });

  it('ne vérifie pas un compte désactivé entre-temps', async () => {
    const ctx = await created();
    ctx.world.users.set(alice().id, { ...alice(), isActive: false });

    const outcome = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });

    expect(outcome).toEqual({ kind: 'ignored', reason: 'account-changed' });
  });

  it('ne vérifie pas un numéro qu’un autre compte a vérifié PENDANT le défi', async () => {
    const ctx = await created();
    ctx.world.users.set('64b000000000000000000002', alice({ id: '64b000000000000000000002', phoneVerifiedAt: new Date() }));

    const outcome = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` });

    expect(outcome).toEqual({ kind: 'ignored', reason: 'verified-elsewhere' });
    expect(ctx.world.updates).toEqual([]);
    expect(await whatsappChallengeStatus(ctx.store.store, ctx.challengeId)).toBe('failed');
  });

  it('deux comptes au MÊME numéro non vérifié confirmés ensemble : un seul devient titulaire vérifié', async () => {
    const bob = alice({ id: '64b000000000000000000002' });
    const world = userWorld([alice(), bob]);
    const store = memoryStore();
    const forAlice = await createFor(alice().id, world, store);
    const forBob = await createFor(bob.id, world, store);
    if (forAlice.result.kind !== 'created' || forBob.result.kind !== 'created') throw new Error('not created');
    const ctx = { world, store };

    const settled = await Promise.allSettled([
      confirm(ctx, { from: '33612345678', text: `MEESHY-${codeOf(forAlice.result.link)}` }),
      confirm(ctx, { from: '33612345678', text: `MEESHY-${codeOf(forBob.result.link)}` }),
    ]);

    const verifiedRows = [...world.users.values()].filter((row) => row.phoneVerifiedAt);
    expect(verifiedRows).toHaveLength(1);
    expect(settled.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
  });

  it('un verrou de numéro expiré puis pris par un autre reste à cet autre (#26845)', async () => {
    const world = userWorld([alice()]);
    const { result, store } = await createFor(alice().id, world);
    if (result.kind !== 'created') throw new Error('défi attendu');
    const key = phoneNumberLockKey('+33612345678');
    const { updateMany } = world.prisma.user;
    Object.assign(world.prisma.user, {
      updateMany: async (args: Parameters<typeof updateMany>[0]) => {
        store.entries.set(key, { value: 'le-suivant', ttl: 30 });
        return updateMany(args);
      },
    });

    await confirmWhatsAppChallenge({ prisma: world.prisma, store: store.store }, { from: '33612345678', text: `MEESHY-${codeOf(result.link)}` });

    expect(store.entries.get(key)?.value).toBe('le-suivant');
  });

  it('un compte vérifié entre-temps (par SMS) clôt le défi sans réécrire la ligne ni recréditer', async () => {
    const ctx = await created();
    ctx.world.users.set(alice().id, { ...alice(), phoneVerifiedAt: new Date('2026-12-15T09:59:00Z') });
    const credit = engagement();

    const outcome = await confirm(ctx, { from: '33612345678', text: `MEESHY-${ctx.code}` }, credit.recorder);

    expect(outcome).toEqual({ kind: 'already-verified', userId: alice().id });
    expect(ctx.world.updates).toEqual([]);
    expect(credit.calls).toEqual([]);
    expect(await whatsappChallengeStatus(ctx.store.store, ctx.challengeId)).toBe('verified');
  });

  it('LÈVE quand le magasin partagé ne répond pas, pour que Meta relivre au lieu de perdre le message', async () => {
    const world = userWorld([alice()]);

    await expect(
      confirmWhatsAppChallenge(
        { prisma: world.prisma, store: failingStore(), engagement: engagement().recorder, now },
        { from: '33612345678', text: 'MEESHY-ABCD2345' },
      ),
    ).rejects.toBeInstanceOf(WhatsAppChallengeStoreUnavailable);
    expect(world.updates).toEqual([]);
  });
});

describe('whatsappChallengeStatus', () => {
  it('dit « expired » d’un défi inconnu ou échu', async () => {
    expect(await whatsappChallengeStatus(memoryStore().store, 'f'.repeat(32))).toBe('expired');
  });

  it('dit « expired » d’un identifiant mal formé, sans interroger le magasin', async () => {
    expect(await whatsappChallengeStatus(failingStore(), 'pas-un-identifiant')).toBe('expired');
  });

  it('dit « pending » quand le magasin ne répond pas : le client continue d’attendre', async () => {
    expect(await whatsappChallengeStatus(failingStore(), 'f'.repeat(32))).toBe('pending');
  });
});
