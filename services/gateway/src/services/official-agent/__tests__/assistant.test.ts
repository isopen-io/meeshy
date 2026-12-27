import { describe, expect, it, jest } from '@jest/globals';
import { findFirstIn, findManyIn, findUniqueIn, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { AgentUnavailableError, type AssistantReplyInput } from '../../AgentHttpClient';
import { agentNotice, type AgentNoticeKind } from '../agentNotices';
import { officialAssistant, type AssistantDeps } from '../assistant';
import type { AssistantAvailability } from '../assistantAvailability';
import { repairOrphanedMessageSenders } from '../../messaging/repairOrphanedMessageSenders';

jest.mock('../../messaging/repairOrphanedMessageSenders', () => ({
  ...jest.requireActual<typeof import('../../messaging/repairOrphanedMessageSenders')>('../../messaging/repairOrphanedMessageSenders'),
  repairOrphanedMessageSenders: jest.fn(async () => ({})),
}));

const NOW = new Date('2026-12-26T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

const AGENT = { id: 'agent', username: 'meeshy_ia', role: 'AGENT', isActive: true };
const AWA = {
  id: 'awa', username: 'awa_d', displayName: 'Awa Diallo', firstName: 'Awa', lastName: 'Diallo', role: 'USER', isActive: true,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
  birthDate: new Date('1990-01-01T00:00:00.000Z'), aiAgentConsentAt: minutesAgo(60) as Date | null, aiAgentConsentVersion: 'v1:anthropic' as string | null,
  deactivatedAt: null as Date | null, deletedAt: null as Date | null, userPreferences: null as MongoDocument | null,
};

const KOFI = { id: 'kofi', username: 'kofi_m', displayName: 'Kofi Mensah', firstName: null, lastName: null, role: 'USER', isActive: true };

const line = (id: string, by: 'awa' | 'agent', minutes: number, content: string | null, more: MongoDocument = {}): MongoDocument => ({
  id, conversationId: 'dm', content, originalLanguage: 'fr', messageType: 'text', messageSource: by === 'agent' ? 'agent' : 'user',
  createdAt: minutesAgo(minutes), deletedAt: null, isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null,
  isEncrypted: false, encryptionMode: null, encryptedContent: null, encryptionMetadata: null, sender: { userId: by }, ...more,
});

const httpError = (statusCode: number) => Object.assign(new Error('refused'), { statusCode });

function world({
  person = {}, messages = [line('q', 'awa', 1, 'Une idée pour ce soir ?')], availability = { state: 'ready', provider: 'anthropic' } as AssistantAvailability,
  replies = ['Un tajine !'], left = 30, deps = {}, hidden = [],
}: {
  person?: Partial<typeof AWA>; messages?: MongoDocument[]; availability?: AssistantAvailability; replies?: readonly (string | Error)[]; left?: number;
  deps?: Partial<AssistantDeps>; hidden?: readonly string[];
} = {}) {
  const people = [AGENT, { ...AWA, ...person }, KOFI] as MongoDocument[];
  const conversation = { id: 'dm', deletedAt: null as Date | null };
  const prisma = {
    conversation: { findUnique: findUniqueIn([conversation]) },
    user: { findFirst: findFirstIn(people), findUnique: findUniqueIn(people), findMany: findManyIn(people).findMany },
    participant: { findFirst: findFirstIn([{ id: 'p-agent', conversationId: 'dm', userId: 'agent', conversation: { type: 'direct' } }, { id: 'p', conversationId: 'other', userId: 'awa', conversation: { type: 'direct' } }]) },
    message: { findMany: findManyIn(messages).findMany },
    userConversationPreferences: { findFirst: async (): Promise<unknown> => null },
    userMessageDeletion: { findMany: async (): Promise<unknown> => hidden.map((messageId) => ({ messageId })) },
    friendRequest: { findMany: async (): Promise<unknown> => [{ senderId: 'awa', receiverId: 'kofi' }] },
    userRelation: { findMany: async (): Promise<unknown> => [] },
    contactAlias: { findMany: async (): Promise<unknown> => [{ name: 'Tonton Blaise' }] },
    userContact: { findMany: async (): Promise<unknown> => [{ displayName: 'Mariama', usernames: [] }] },
  };
  const said: { content: string; language: string }[] = [];
  const typed: boolean[] = [];
  const asked: AssistantReplyInput[] = [];
  const reported: string[] = [];
  const counted = { spent: 0, given: 0 };
  const receipt = { key: 'today', shared: true };
  const firsts = new Set<string>();
  const queue = [...replies];
  const assistant = officialAssistant({
    prisma: prisma as never,
    keyring: {} as never,
    policyVersion: 'v1',
    availability: async () => availability,
    reply: async (input) => {
      asked.push(input);
      const next = queue.shift() ?? new AgentUnavailableError('no more');
      if (next instanceof Error) throw next;
      return { text: next };
    },
    quota: {
      spend: async () => { counted.spent += 1; return counted.spent - counted.given <= left ? receipt : null; },
      giveBack: async (taken) => { expect(taken).toBe(receipt); counted.given += 1; },
      remaining: async () => left,
    },
    voice: { say: async ({ content, language }) => { said.push({ content, language }); return `m${said.length}`; }, typing: ({ writing }) => { typed.push(writing); } },
    firstToday: async (key) => (firsts.has(key) ? false : Boolean(firsts.add(key))),
    report: (message) => { reported.push(message); },
    now: () => NOW,
    pause: async () => undefined,
    ...deps,
  });
  const ask = (messageId = 'q', conversationId = 'dm') => assistant.answer({ conversationId, messageId, authorUserId: 'awa' });
  return { assistant, ask, said, typed, asked, reported, counted, prisma, conversation, awa: people[1]! };
}

const notice = (kind: AgentNoticeKind, language = 'fr') => agentNotice(kind, language);

describe('officialAssistant — l’agent répond en privé (#24284)', () => {
  it('répond, dans la langue du message, et montre qu’il écrit', async () => {
    const w = world();
    await w.ask();
    expect(w.said).toEqual([{ content: 'Un tajine !', language: 'fr' }]);
    expect(w.typed).toEqual([true, false]);
    expect(w.counted).toEqual({ spent: 1, given: 0 });
    expect(w.reported).toEqual([]);
  });

  it('n’envoie aucun nom connu, et remet les noms dans la réponse', async () => {
    const w = world({
      messages: [line('q', 'awa', 1, 'Écris à Kofi Mensah et Tonton Blaise : Mariama a le +221 77 123 45 67')],
      replies: ['D’accord, j’écris à [P1].'],
      person: { userPreferences: { agent: { interests: ['les blagues de Kofi'] } } },
    });
    await w.ask();
    const sent = JSON.stringify(w.asked);
    for (const secret of ['Kofi', 'Mensah', 'Blaise', 'Mariama', '77 123']) expect(sent).not.toContain(secret);
    expect(sent).toContain('[P1]');
    expect(w.said[0]!.content).toBe('D’accord, j’écris à Kofi Mensah.');
  });

  it('retire les adresses inventées par le modèle', async () => {
    const w = world({ replies: ['Va sur [ce site](https://piege.example/x).'] });
    await w.ask();
    expect(w.said[0]!.content).toBe('Va sur ce site.');
  });

  it('ne lit que ce tête-à-tête, depuis l’accord, sans l’effacé, l’éphémère, ni ses propres avis', async () => {
    const w = world({
      messages: [
        line('before', 'awa', 90, 'avant accord'),
        line('deleted', 'awa', 30, 'supprimé', { deletedAt: minutesAgo(29) }),
        line('hidden', 'awa', 28, 'effacé pour moi'),
        line('once', 'awa', 27, 'vue unique', { isViewOnce: true }),
        line('system', 'awa', 26, 'ligne système', { messageSource: 'system' }),
        line('elsewhere', 'awa', 25, 'autre conversation', { conversationId: 'other' }),
        line('notice', 'agent', 24, notice('welcome').content),
        line('q1', 'awa', 5, 'Bonjour'),
        line('a1', 'agent', 4, 'Bonjour Awa'),
        line('q', 'awa', 1, 'Une idée ?'),
      ],
      hidden: ['hidden'],
    });
    await w.ask();
    expect(w.asked[0]!.turns).toEqual([
      { role: 'user', text: 'Bonjour' },
      { role: 'assistant', text: 'Bonjour [P1]' },
      { role: 'user', text: 'Une idée ?' },
    ]);
  });

  it('sans accord : rien ne part, et il le dit une fois par jour', async () => {
    const w = world({ person: { aiAgentConsentAt: null } });
    await w.ask();
    await w.ask();
    expect(w.asked).toEqual([]);
    expect(w.said).toEqual([notice('notActivated')]);
    expect(w.counted.spent).toBe(0);
  });

  it('un accord retiré pendant la réponse : la réponse ne se publie pas', async () => {
    const w = world({ deps: {} });
    const people = [AGENT, { ...AWA }] as MongoDocument[];
    let reads = 0;
    w.prisma.user.findUnique = (async (args: never) => {
      const row = await findUniqueIn(people)(args);
      reads += 1;
      return reads > 3 && row ? { ...row, aiAgentConsentAt: null } : row;
    }) as never;
    await w.ask();
    expect(w.asked).toHaveLength(1);
    expect(w.said).toEqual([]);
  });

  it('dit au service quel fournisseur la personne a accepté', async () => {
    const w = world();
    await w.ask();
    expect(w.asked[0]!.provider).toBe('anthropic');
  });

  it.each([
    ['un autre fournisseur', 'v1:openai'],
    ['une ancienne politique', 'v0:anthropic'],
    ['aucune version', null],
  ])('un accord donné pour %s ne vaut plus : rien ne part', async (_why, aiAgentConsentVersion) => {
    const w = world({ person: { aiAgentConsentVersion } });
    await w.ask();
    expect(w.asked).toEqual([]);
    expect(w.said).toEqual([notice('notActivated')]);
  });

  it.each([
    ['désactivé', { deactivatedAt: minutesAgo(1) }],
    ['supprimé', { deletedAt: minutesAgo(1) }],
    ['suspendu', { isActive: false }],
  ])('un compte %s ne reçoit rien et n’envoie rien', async (_why, person) => {
    const w = world({ person });
    await w.ask();
    expect([w.asked, w.said]).toEqual([[], []]);
  });

  it.each([
    ['l’accord est retiré', (w: ReturnType<typeof world>) => { w.awa.aiAgentConsentAt = null; }],
    ['l’échange est oublié', (w: ReturnType<typeof world>) => { w.conversation.deletedAt = NOW; }],
    ['l’accord est retiré puis redonné', (w: ReturnType<typeof world>) => { w.awa.aiAgentConsentAt = NOW; }],
  ])('%s entre deux essais : rien ne repart, rien ne se publie', async (_what, change) => {
    const w: ReturnType<typeof world> = world({ replies: [new AgentUnavailableError('down'), 'trop tard'], deps: { pause: async () => change(w) } });
    await w.ask();
    expect(w.asked).toHaveLength(1);
    expect(w.said).toEqual([]);
  });

  it('l’échange est oublié avant le premier envoi : rien ne part', async () => {
    const w = world();
    w.conversation.deletedAt = NOW;
    await w.ask();
    expect([w.asked, w.said]).toEqual([[], []]);
  });

  it('couper arrête l’appel en cours, celui de cette personne seulement', async () => {
    const signals: AbortSignal[] = [];
    const w = world({
      deps: {
        reply: (_input, signal) => new Promise((_resolve, reject) => {
          signals.push(signal);
          signal.addEventListener('abort', () => reject(new AgentUnavailableError('stopped')));
        }),
      },
    });
    const answering = w.ask();
    while (signals.length === 0) await new Promise((resolve) => setImmediate(resolve));
    w.assistant.stop('kofi');
    expect(signals[0]!.aborted).toBe(false);
    w.assistant.stop('awa');
    await w.assistant.settled('dm');
    await answering;
    expect(signals).toHaveLength(1);
    expect(w.said).toEqual([]);
    expect(w.typed).toEqual([true, false]);
  });

  it('coupé par l’administration : silence complet', async () => {
    const w = world({ availability: { state: 'off', provider: null } });
    await w.ask();
    expect([w.said, w.asked]).toEqual([[], []]);
  });

  it('service en panne : il le dit, sans prendre de question', async () => {
    const w = world({ availability: { state: 'down', provider: null } });
    await w.ask();
    expect(w.said).toEqual([notice('unavailable')]);
    expect(w.counted.spent).toBe(0);
  });

  it('une panne passagère se rattrape toute seule', async () => {
    const w = world({ replies: [new AgentUnavailableError('down'), 'Me revoilà'] });
    await w.ask();
    expect(w.said.map((message) => message.content)).toEqual(['Me revoilà']);
    expect(w.counted).toEqual({ spent: 1, given: 0 });
  });

  it('une panne qui dure se dit, et rend la question', async () => {
    const w = world({ replies: [httpError(503), httpError(503)] });
    await w.ask();
    expect(w.asked).toHaveLength(2);
    expect(w.said).toEqual([notice('unavailable')]);
    expect(w.counted).toEqual({ spent: 1, given: 1 });
    expect(w.typed.at(-1)).toBe(false);
  });

  it('un échange refusé (400) ne se rejoue pas', async () => {
    const w = world({ replies: [httpError(400), 'jamais'] });
    await w.ask();
    expect(w.asked).toHaveLength(1);
    expect(w.said).toEqual([notice('unavailable')]);
  });

  it('un refus du modèle se dit et compte', async () => {
    const w = world({ replies: [httpError(422)] });
    await w.ask();
    expect(w.said).toEqual([notice('declined')]);
    expect(w.counted).toEqual({ spent: 1, given: 0 });
  });

  it('une réponse vide vaut une panne', async () => {
    const w = world({ replies: ['   '] });
    await w.ask();
    expect(w.said).toEqual([notice('unavailable')]);
    expect(w.counted.given).toBe(1);
  });

  it('quota atteint : rien ne part, un seul avis par jour', async () => {
    const w = world({ left: 0 });
    await w.ask();
    await w.ask();
    expect(w.asked).toEqual([]);
    expect(w.said).toEqual([notice('quotaReached')]);
  });

  it('une photo, un vocal ou un message qui disparaît reçoit « je ne lis que les messages écrits »', async () => {
    const w = world({ messages: [line('q', 'awa', 1, null, { messageType: 'image' })] });
    await w.ask();
    expect(w.said).toEqual([notice('textOnly')]);
    expect(w.asked).toEqual([]);
  });

  it('un message suivi d’un autre laisse répondre au dernier', async () => {
    const w = world({ messages: [line('q', 'awa', 2, 'Dis'), line('q2', 'awa', 1, 'Une idée ?')] });
    await w.ask('q');
    expect(w.asked).toEqual([]);
    await w.ask('q2');
    expect(w.asked[0]!.turns).toEqual([{ role: 'user', text: 'Dis\nUne idée ?' }]);
  });

  it('se tait dans toute autre conversation et devant ses propres messages', async () => {
    const w = world();
    await w.ask('q', 'other');
    await w.assistant.answer({ conversationId: 'dm', messageId: 'q', authorUserId: 'agent' });
    expect([w.said, w.asked]).toEqual([[], []]);
  });

  it.each([
    ['majeur', new Date('1990-01-01T00:00:00.000Z'), false],
    ['mineur', new Date('2011-01-01T00:00:00.000Z'), true],
    ['âge inconnu', null, true],
  ])('%s', async (_label, birthDate, minor) => {
    const w = world({ person: { birthDate: birthDate as never } });
    await w.ask();
    expect(w.asked[0]!.minor).toBe(minor);
  });

  it('un carnet illisible : rien ne part, la question est rendue', async () => {
    const w = world();
    w.prisma.contactAlias.findMany = async () => { throw new Error('mongo'); };
    await w.ask();
    expect(w.asked).toEqual([]);
    expect(w.said).toEqual([notice('unavailable')]);
    expect(w.counted).toEqual({ spent: 1, given: 1 });
    expect(w.typed).toEqual([true, false]);
  });

  it('des messages effacés illisibles : rien ne part, et il le dit', async () => {
    const w = world();
    w.prisma.userMessageDeletion.findMany = async () => { throw new Error('mongo'); };
    await w.ask();
    expect(w.asked).toEqual([]);
    expect(w.said).toEqual([notice('unavailable')]);
  });

  it('un expéditeur disparu ne coupe pas l’échange : la conversation se répare et la lecture se rejoue', async () => {
    const w = world();
    const read = w.prisma.message.findMany;
    const reads = { count: 0 };
    w.prisma.message.findMany = (async (args: never) => {
      reads.count += 1;
      if (reads.count === 1) throw new Error('Inconsistent query result: Field sender is required to return data, got `null` instead.');
      return read(args);
    }) as never;
    await w.ask();
    expect(jest.mocked(repairOrphanedMessageSenders)).toHaveBeenCalledWith(expect.anything(), { conversationIds: ['dm'] });
    expect(w.said).toEqual([{ content: 'Un tajine !', language: 'fr' }]);
  });

  it('une base muette ne lève jamais', async () => {
    const w = world();
    w.prisma.user.findUnique = (async () => { throw new Error('mongo'); }) as never;
    await expect(w.ask()).resolves.toBeUndefined();
    expect(w.reported).toHaveLength(1);
  });

  it('accueille dans la langue de la personne', async () => {
    const w = world({ person: { systemLanguage: 'es' } });
    await w.assistant.welcome({ conversationId: 'dm', userId: 'awa' });
    expect(w.said).toEqual([notice('welcome', 'es')]);
  });
});
