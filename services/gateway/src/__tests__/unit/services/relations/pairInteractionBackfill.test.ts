/**
 * LE RATTRAPAGE HISTORIQUE DE `PairInteractionDay` (#14033) — les paires déjà
 * actives au lancement sont comptées depuis l'historique, par SET et non par
 * incrément, sur les douze dernières semaines. Les témoins lisent l'ÉTAT de
 * l'agrégat après coup : deux passes donnent le même état, `DRY_RUN` ne change
 * rien, une ligne pré-existante est remplacée par la valeur recomputée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { backfillPairInteractionDays } from '../../../../services/relations/pairInteractionBackfill';
import { BORN_MASKED_AT } from '../../../../socketio/maskedReaders';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const oid = (prefix: string, n: number): string => `${prefix}${String(n).padStart(22, '0')}`;

const A = '5f0000000000000000000001';
const B = '5f0000000000000000000002';
const C = '5f0000000000000000000003';
const D = '5f0000000000000000000004';
const E = '5f0000000000000000000005';

const PA = oid('pp', 1);
const PB = oid('pp', 2);
const PC = oid('pp', 3);
const PD = oid('pp', 4);
const PE = oid('pp', 5);

const NOW = new Date('2026-12-30T12:00:00Z');
const DAY = new Date('2026-12-30T00:00:00Z');
const AT = new Date('2026-12-30T10:00:00Z');
const EDGE_IN = new Date('2026-10-08T10:00:00Z'); // now - 83 j
const EDGE_OUT = new Date('2026-10-07T10:00:00Z'); // now - 84 j
const FUTURE = new Date('2026-12-31T10:00:00Z');

const run = (
  store: ReturnType<typeof pairInteractionStore>,
  extra: Partial<{ dryRun: boolean; now: Date; batchSize: number }> = {},
) => backfillPairInteractionDays(store.prisma as never, { dryRun: false, now: NOW, batchSize: 2, ...extra });

const participantRow = (n: number, userId: string, over: Record<string, unknown> = {}) => ({
  id: oid('pp', n),
  userId,
  type: 'user',
  isActive: true,
  user: { username: `user${n}`, role: 'USER' },
  ...over,
});

const directConversation = (participants: readonly unknown[]) => ({ id: 'cv-direct', type: 'direct', participants });
const groupConversation = (participants: readonly unknown[]) => ({ id: 'cv-group', type: 'group', participants });

const msg = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('mm', n),
  conversationId: 'cv-direct',
  senderId: PA,
  sender: { userId: A },
  messageType: 'text',
  messageSource: 'user',
  encryptionMode: null,
  storyReplyToId: null,
  replyToId: null,
  replyTo: null,
  attachments: [],
  mentions: [],
  conversation: directConversation([participantRow(1, A), participantRow(2, B)]),
  createdAt: AT,
  ...over,
});

const groupMsg = (n: number, over: Record<string, unknown> = {}) =>
  msg(n, {
    conversationId: 'cv-group',
    conversation: groupConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)]),
    ...over,
  });

const reaction = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('rr', n),
  messageId: oid('mm', 900 + n),
  participantId: PB,
  participant: { userId: B },
  message: { sender: { userId: A } },
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

const postReaction = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('pr', n),
  postId: oid('po', 1),
  userId: B,
  post: { authorId: A },
  createdAt: AT,
  ...over,
});

const commentReaction = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('cr', n),
  commentId: oid('pc', 1),
  userId: B,
  comment: { authorId: A },
  createdAt: AT,
  ...over,
});

const postView = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('pv', n),
  postId: oid('po', 1),
  userId: B,
  post: { authorId: A },
  viewedAt: AT,
  ...over,
});

const postComment = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('pc', n),
  postId: oid('po', 1),
  authorId: C,
  parentId: null,
  parent: null,
  post: { authorId: A },
  createdAt: AT,
  ...over,
});

const post = (n: number, over: Record<string, unknown> = {}) => ({
  id: oid('po', n),
  authorId: A,
  type: 'POST',
  repostOfId: null,
  repostOf: null,
  shareCount: 0,
  createdAt: AT,
  ...over,
});

const answeredCall = (n: number, answeredAt: Date | null, userIds: readonly (string | null)[]) => {
  const sessionId = oid('cs', n);
  const participants = userIds.map((userId, i) => ({
    id: oid('cp', n * 10 + i + 1),
    callSessionId: sessionId,
    participant: { userId },
  }));
  return {
    session: { id: sessionId, answeredAt, startedAt: answeredAt ? new Date(answeredAt.getTime() - 60_000) : AT, callParticipants: participants },
    participants,
  };
};

const ZERO = {
  byLowMessage: 0, byLowReaction: 0, byLowPostView: 0, byLowComment: 0, byLowShare: 0,
  byLowStoryReply: 0, byLowMention: 0, byLowCall: 0, byLowAudio: 0,
  byHighMessage: 0, byHighReaction: 0, byHighPostView: 0, byHighComment: 0, byHighShare: 0,
  byHighStoryReply: 0, byHighMention: 0, byHighCall: 0, byHighAudio: 0,
} as const;

const dayRow = (n: number, userLowId: string, userHighId: string, day: Date, over: Record<string, unknown> = {}) => ({
  id: oid('dd', n),
  userLowId,
  userHighId,
  day,
  ...ZERO,
  expiresAt: new Date(day.getTime() + 120 * 86_400_000),
  ...over,
});

describe('backfillPairInteractionDays — messages directs', () => {
  it('compte un message de chaque sens sur une ligne, en posant les 18 compteurs et l’expiration', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1), msg(2, { senderId: PB, sender: { userId: B } })],
    });

    const report = await run(store);

    expect(report).toMatchObject({ joursÉcrits: 1, joursDéjàConformes: 0 });
    expect(report.scannedParSource).toMatchObject({ message: 2 });
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({
      userLowId: A, userHighId: B, day: DAY, ...ZERO, byLowMessage: 1, byHighMessage: 1,
      expiresAt: new Date(DAY.getTime() + 120 * 86_400_000),
    });
  });

  it('compte envers CHAQUE autre participant actif d’une conversation directe', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)])],
      messages: [msg(1, { conversation: directConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)]) })],
    });

    await run(store);

    expect(store.days()).toHaveLength(2);
    expect(store.days().map((d) => [d.userHighId, d.byLowMessage])).toEqual([[B, 1], [C, 1]]);
  });

  it('un vocal E2EE et une storyReply comptent en audio / storyReply, jamais en message', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [
        msg(1, { messageType: 'audio', encryptionMode: 'e2ee' }),
        msg(2, { senderId: PB, sender: { userId: B }, storyReplyToId: oid('st', 1) }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowAudio: 1, byHighStoryReply: 1, byLowMessage: 0, byHighMessage: 0 });
  });

  it('hors E2EE, un vocal se reconnaît à la piste audio ; un « audio » déclaré sans elle est un message', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [
        msg(1, { messageType: 'audio', encryptionMode: 'server', attachments: [{ mimeType: 'audio/mp4' }] }),
        msg(2, { messageType: 'audio', encryptionMode: 'server', attachments: [], createdAt: new Date('2026-12-29T10:00:00Z') }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(2);
    expect(store.days().find((d) => d.day.getTime() === DAY.getTime())).toMatchObject({ byLowAudio: 1, byLowMessage: 0 });
    expect(store.days().find((d) => d.day.getTime() === new Date('2026-12-29T00:00:00Z').getTime())).toMatchObject({ byLowMessage: 1, byLowAudio: 0 });
  });

  it('écrire à l’agent officiel ne rapproche de personne ; un homonyme en rôle USER compte', async () => {
    const agent = participantRow(2, E, { user: { username: 'meeshy_ia', role: 'AGENT' } });
    const withAgent = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), agent])],
      messages: [msg(1, { conversation: directConversation([participantRow(1, A), agent]) })],
    });
    await run(withAgent);
    expect(withAgent.days()).toHaveLength(0);

    const homonym = participantRow(2, E, { user: { username: 'meeshy_ia', role: 'USER' } });
    const withHomonym = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), homonym])],
      messages: [msg(1, { conversation: directConversation([participantRow(1, A), homonym]) })],
    });
    await run(withHomonym);
    expect(withHomonym.days()).toHaveLength(1);
    expect(withHomonym.days()[0]).toMatchObject({ userLowId: A, userHighId: E, byLowMessage: 1 });
  });

  it('un participant inactif ou non-utilisateur ne reçoit aucun compte', async () => {
    const inactive = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B, { isActive: false })])],
      messages: [msg(1, { conversation: directConversation([participantRow(1, A), participantRow(2, B, { isActive: false })]) })],
    });
    await run(inactive);
    expect(inactive.days()).toHaveLength(0);

    const bot = participantRow(2, null as never, { type: 'bot' });
    const withBot = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), bot])],
      messages: [msg(1, { conversation: directConversation([participantRow(1, A), bot]) })],
    });
    await run(withBot);
    expect(withBot.days()).toHaveLength(0);
  });

  it('seul un message écrit par la personne compte : ni agent, ni système', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1, { messageSource: 'agent' }), msg(2, { messageSource: 'system' })],
    });

    await run(store);

    expect(store.days()).toHaveLength(0);
  });

  it('accumule dans la journée et pagine par curseur à travers les lots', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1), msg(2), msg(3), msg(4, { senderId: PB, sender: { userId: B } })],
    });

    const report = await run(store, { batchSize: 1 });

    expect(report.scannedParSource).toMatchObject({ message: 4 });
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowMessage: 3, byHighMessage: 1 });
  });

  it('ne lit ni ne stocke aucun contenu : seul le fait compte', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1, { content: 'secret-backfill' })],
    });

    await run(store);

    expect(JSON.stringify(store.days())).not.toContain('secret-backfill');
    expect(store.days()[0]).toMatchObject({ byLowMessage: 1 });
  });
});

describe('backfillPairInteractionDays — messages de groupe', () => {
  it('un message ordinaire de groupe ne compte pour personne', async () => {
    const store = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)])],
      messages: [groupMsg(1)],
    });

    await run(store);

    expect(store.days()).toHaveLength(0);
  });

  it('répondre compte envers l’auteur cité ; mentionner une autre personne compte une mention', async () => {
    const store = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)])],
      messages: [groupMsg(1, { replyToId: oid('mm', 50), replyTo: { sender: { userId: B } }, mentions: [{ mentionedUserId: C }] })],
    });

    await run(store);

    expect(store.days()).toHaveLength(2);
    expect(store.days().find((d) => d.userHighId === B)).toMatchObject({ byLowMessage: 1, byLowMention: 0 });
    expect(store.days().find((d) => d.userHighId === C)).toMatchObject({ byLowMention: 1, byLowMessage: 0 });
  });

  it('la nature d’une réponse suit la priorité audio > storyReply > message', async () => {
    const store = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)])],
      messages: [
        groupMsg(1, {
          messageType: 'audio', attachments: [{ mimeType: 'audio/ogg' }],
          replyToId: oid('mm', 50), replyTo: { sender: { userId: B } },
        }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userHighId: B, byLowAudio: 1, byLowMessage: 0 });
  });

  it('une mention de l’auteur cité est dédupliquée ; répondre à soi-même et se mentionner sont ignorés', async () => {
    const store = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)])],
      messages: [groupMsg(1, { replyToId: oid('mm', 50), replyTo: { sender: { userId: B } }, mentions: [{ mentionedUserId: B }, { mentionedUserId: A }] })],
    });
    await run(store);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userHighId: B, byLowMessage: 1, byLowMention: 0 });

    const self = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [groupMsg(2, { replyToId: oid('mm', 51), replyTo: { sender: { userId: A } }, mentions: [{ mentionedUserId: A }] })],
    });
    await run(self);
    expect(self.days()).toHaveLength(0);
  });

  it('les mentions d’une même personne dans le même message ne comptent qu’une fois', async () => {
    const store = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B), participantRow(3, C)])],
      messages: [groupMsg(1, { mentions: [{ mentionedUserId: C }, { mentionedUserId: C }] })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userHighId: C, byLowMention: 1 });
  });

  it('une réponse non écrite par la personne (agent) ne compte pas en groupe', async () => {
    const store = pairInteractionStore({
      conversations: [groupConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [groupMsg(1, { messageSource: 'agent', replyToId: oid('mm', 50), replyTo: { sender: { userId: B } } })],
    });

    await run(store);

    expect(store.days()).toHaveLength(0);
  });
});

describe('backfillPairInteractionDays — réactions, vues et commentaires', () => {
  it('une Reaction compte du réacteur envers l’auteur du message, datée de createdAt', async () => {
    const store = pairInteractionStore({
      reactions: [
        reaction(1, { updatedAt: FUTURE }),
        reaction(2, { participantId: PA, participant: { userId: A }, message: { sender: { userId: B } } }),
      ],
    });

    const report = await run(store);

    expect(report.scannedParSource).toMatchObject({ reaction: 2 });
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ day: DAY, byLowReaction: 1, byHighReaction: 1 });
  });

  it('une Reaction sur une ligne née masquée ne compte pas, comme en direct ; une suppression ultérieure ne bloque pas', async () => {
    const store = pairInteractionStore({
      reactions: [
        // Masquée à l’époque à la réactrice (B) : le direct ne rapproche pas la paire.
        reaction(1, { message: { sender: { userId: A }, userDeletions: [{ userId: B, deletedAt: BORN_MASKED_AT }] } }),
        // Masquée à l’époque à une tierce personne : `isBornMasked` en direct ne
        // distingue pas le masqué, la paire ne compte pas non plus.
        reaction(2, { message: { sender: { userId: A }, userDeletions: [{ userId: C, deletedAt: BORN_MASKED_AT }] } }),
        // « Supprimer pour moi » posée plus tard : ce n’est pas un masque de
        // naissance, la réaction compte.
        reaction(3, {
          participantId: PA, participant: { userId: A },
          message: { sender: { userId: B }, userDeletions: [{ userId: A, deletedAt: AT }] },
        }),
      ],
    });

    const report = await run(store);

    expect(report.scannedParSource).toMatchObject({ reaction: 3 });
    expect(report.ignorés).toBeGreaterThanOrEqual(2);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowReaction: 1, byHighReaction: 0 });
  });

  it('une Reaction de soi-même, ou sans utilisateur, est ignorée', async () => {
    const store = pairInteractionStore({
      reactions: [
        reaction(1, { participant: { userId: A }, message: { sender: { userId: A } } }),
        reaction(2, { participantId: oid('pp', 99), participant: { userId: null } }),
      ],
    });

    const report = await run(store);

    expect(report.ignorés).toBeGreaterThanOrEqual(2);
    expect(store.days()).toHaveLength(0);
  });

  it('une PostReaction compte envers l’auteur du post ; la sienne est ignorée', async () => {
    const store = pairInteractionStore({
      postReactions: [postReaction(1), postReaction(2, { userId: A, post: { authorId: A } })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byHighReaction: 1, byLowReaction: 0 });
  });

  it('une CommentReaction compte envers l’auteur du commentaire ; la sienne est ignorée', async () => {
    const store = pairInteractionStore({
      commentReactions: [commentReaction(1), commentReaction(2, { userId: A, comment: { authorId: A } })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byHighReaction: 1 });
  });

  it('une PostView compte envers l’auteur du post, datée de viewedAt ; la sienne est ignorée', async () => {
    const store = pairInteractionStore({
      postViews: [postView(1), postView(2, { userId: A, post: { authorId: A } })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ day: DAY, byHighPostView: 1, byLowPostView: 0 });
  });

  it('une PostView née d’une réaction ne compte pas en vue : la réaction seule compte', async () => {
    // B réagit sans jamais afficher le post : le direct note la réaction
    // (`creditEngagedReaderView` crée la PostView, sans `postView` noté).
    const store = pairInteractionStore({
      postReactions: [postReaction(1)],
      postViews: [postView(1)],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byHighReaction: 1, byHighPostView: 0 });

    // Vue explicite AVANT la réaction : les deux comptent.
    const before = pairInteractionStore({
      postReactions: [postReaction(1)],
      postViews: [postView(1, { viewedAt: new Date('2026-12-30T09:00:00Z') })],
    });
    await run(before);
    expect(before.days()[0]).toMatchObject({ byHighReaction: 1, byHighPostView: 1 });
  });

  it('une PostView née d’un commentaire ne compte pas en vue : le commentaire seul compte', async () => {
    const store = pairInteractionStore({
      postComments: [postComment(1, { authorId: B })],
      postViews: [postView(1, { userId: B })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byHighComment: 1, byHighPostView: 0 });
  });

  it('la PostView de la racine d’un repost ne compte pas : seule la vue du repost compte', async () => {
    const rootId = oid('po', 1);
    const repostId = oid('po', 2);
    const store = pairInteractionStore({
      postViews: [
        postView(1, {
          postId: repostId, userId: C,
          post: { authorId: B, repostOfId: rootId, originalRepostOfId: rootId },
          viewedAt: new Date('2026-12-30T09:00:00Z'),
        }),
        postView(2, {
          postId: rootId, userId: C, post: { authorId: A },
          viewedAt: new Date('2026-12-30T09:00:01Z'),
        }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: B, userHighId: C, byHighPostView: 1 });

    // Racine vue AVANT le repost : vue explicite, les deux comptent.
    const before = pairInteractionStore({
      postViews: [
        postView(1, {
          postId: rootId, userId: C, post: { authorId: A },
          viewedAt: new Date('2026-12-30T09:00:00Z'),
        }),
        postView(2, {
          postId: repostId, userId: C,
          post: { authorId: B, repostOfId: rootId, originalRepostOfId: rootId },
          viewedAt: new Date('2026-12-30T09:00:01Z'),
        }),
      ],
    });
    await run(before);
    expect(before.days()).toHaveLength(2);
    expect(before.days().every((d) => d.byHighPostView === 1)).toBe(true);
  });

  it('un PostComment compte envers l’auteur du post ET celui du parent, dédupliqués', async () => {
    const store = pairInteractionStore({
      postComments: [
        postComment(1, { parentId: oid('pc', 90), parent: { authorId: B } }),
        postComment(2, { parentId: oid('pc', 91), parent: { authorId: A } }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(2);
    expect(store.days().filter((d) => d.userLowId === A && d.userHighId === C)).toHaveLength(1);
    expect(store.days().find((d) => d.userLowId === A && d.userHighId === C)).toMatchObject({ byHighComment: 2 });
    expect(store.days().find((d) => d.userLowId === B && d.userHighId === C)).toMatchObject({ byHighComment: 1 });
  });

  it('un PostComment de niveau supérieur compte envers le post seul ; le sien est ignoré', async () => {
    const store = pairInteractionStore({
      postComments: [postComment(1), postComment(2, { authorId: A, post: { authorId: A } })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: A, userHighId: C, byHighComment: 1 });
  });
});

describe('backfillPairInteractionDays — reposts et appels', () => {
  it('un repost compte en share envers l’auteur de la source ; un post simple et un shareCount seul ne comptent pas', async () => {
    const sourceId = oid('po', 1);
    const store = pairInteractionStore({
      posts: [
        post(1),
        post(2, { authorId: B, repostOfId: sourceId, repostOf: { id: sourceId, authorId: A } }),
        post(3, { authorId: B }),
        post(4, { authorId: B, shareCount: 5 }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: A, userHighId: B, byHighShare: 1 });
  });

  it('republier son propre post ne compte pas', async () => {
    const sourceId = oid('po', 1);
    const store = pairInteractionStore({
      posts: [post(1), post(2, { repostOfId: sourceId, repostOf: { id: sourceId, authorId: A } })],
    });

    await run(store);

    expect(store.days()).toHaveLength(0);
  });

  it('un appel à deux décroché compte call dans les deux sens, daté de answeredAt', async () => {
    const call = answeredCall(1, AT, [A, B]);
    const store = pairInteractionStore({ callSessions: [call.session], callParticipants: call.participants });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ day: DAY, byLowCall: 1, byHighCall: 1 });
  });

  it('un appel de groupe et un appel non décroché sont ignorés', async () => {
    const group = answeredCall(1, AT, [A, B, C]);
    const missed = answeredCall(2, null, [A, B]);
    const store = pairInteractionStore({
      callSessions: [group.session, missed.session],
      callParticipants: [...group.participants, ...missed.participants],
    });

    await run(store);

    expect(store.days()).toHaveLength(0);
  });

  it('un appel sans exactement deux userId distincts et non nuls est ignoré', async () => {
    const duplicate = answeredCall(1, AT, [A, A]);
    const withNull = answeredCall(2, AT, [A, null]);
    const store = pairInteractionStore({
      callSessions: [duplicate.session, withNull.session],
      callParticipants: [...duplicate.participants, ...withNull.participants],
    });

    await run(store);

    expect(store.days()).toHaveLength(0);
  });
});

describe('backfillPairInteractionDays — SET, idempotence, DRY_RUN et fenêtre', () => {
  it('écrase une ligne pré-existante par la valeur recomputée, jamais par un incrément', async () => {
    const store = pairInteractionStore({
      days: [dayRow(1, A, B, DAY, { byLowMessage: 5, byHighMessage: 9, expiresAt: new Date(DAY.getTime() + 86_400_000) })],
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1), msg(2)],
    });

    const report = await run(store);

    expect(report).toMatchObject({ joursÉcrits: 1 });
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({
      ...ZERO, byLowMessage: 2,
      expiresAt: new Date(DAY.getTime() + 120 * 86_400_000),
    });
  });

  it('le partage simple vivant n’est pas réinitialisé par le SET : les Share prennent le maximum', async () => {
    const sourceId = oid('po', 1);
    const store = pairInteractionStore({
      // 3 partages simples vivants (sans ligne source) + un message : le
      // recomputé ne voit qu’1 repost et 1 message.
      days: [dayRow(1, A, B, DAY, { byHighShare: 3 })],
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1)],
      posts: [post(1), post(2, { authorId: B, repostOfId: sourceId, repostOf: { id: sourceId, authorId: A } })],
    });

    const first = await run(store);

    expect(first).toMatchObject({ joursÉcrits: 1 });
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowMessage: 1, byHighShare: 3 });

    const second = await run(store);
    expect(second).toMatchObject({ joursÉcrits: 0, joursDéjàConformes: 1 });
    expect(store.days()[0]).toMatchObject({ byLowMessage: 1, byHighShare: 3 });
  });

  it('jouée DEUX fois, laisse exactement le même état et ne réécrit plus rien', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1), msg(2, { createdAt: EDGE_IN })],
    });

    const first = await run(store);
    const afterFirst = store.days();
    const second = await run(store);

    expect(first).toMatchObject({ joursÉcrits: 2, joursDéjàConformes: 0 });
    expect(second).toMatchObject({ joursÉcrits: 0, joursDéjàConformes: 2 });
    expect(store.days()).toEqual(afterFirst);
  });

  it('à blanc, rend le même rapport sans rien écrire', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1), msg(2, { senderId: PB, sender: { userId: B } })],
    });

    const dry = await run(store, { dryRun: true });
    expect(store.days()).toHaveLength(0);
    const real = await run(store);

    expect(dry).toEqual(real);
    expect(store.days()).toHaveLength(1);
  });

  it('à blanc, ne touche pas une ligne pré-existante divergente', async () => {
    const store = pairInteractionStore({
      days: [dayRow(1, A, B, DAY, { byLowMessage: 5 })],
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1), msg(2)],
    });

    const report = await run(store, { dryRun: true });

    expect(report).toMatchObject({ joursÉcrits: 1 });
    expect(store.days()[0]).toMatchObject({ byLowMessage: 5 });
  });

  it('laisse intactes les lignes hors fenêtre et les jours de la fenêtre sans source', async () => {
    const store = pairInteractionStore({
      days: [
        dayRow(1, A, B, new Date('2026-09-01T00:00:00Z'), { byLowMessage: 3 }),
        dayRow(2, C, D, DAY, { byLowMessage: 4 }),
      ],
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [msg(1)],
    });

    const report = await run(store);

    expect(report).toMatchObject({ joursÉcrits: 1 });
    expect(store.days()).toHaveLength(3);
    expect(store.days().find((d) => d.day.getTime() === new Date('2026-09-01T00:00:00Z').getTime())).toMatchObject({ byLowMessage: 3 });
    expect(store.days().find((d) => d.userLowId === C && d.userHighId === D)).toMatchObject({ byLowMessage: 4 });
    expect(store.days().find((d) => d.userLowId === A && d.userHighId === B && d.day.getTime() === DAY.getTime())).toMatchObject({ byLowMessage: 1 });
  });

  it('la fenêtre est de 84 jours inclusifs : now - 83 j compté, now - 84 j et le futur ignorés', async () => {
    const store = pairInteractionStore({
      conversations: [directConversation([participantRow(1, A), participantRow(2, B)])],
      messages: [
        msg(1, { createdAt: EDGE_IN }),
        msg(2, { createdAt: EDGE_OUT }),
        msg(3, { createdAt: FUTURE }),
        msg(4, { createdAt: NOW }),
      ],
    });

    await run(store);

    expect(store.days()).toHaveLength(2);
    expect(store.days().map((d) => d.day)).toEqual([new Date('2026-10-08T00:00:00Z'), DAY]);
    expect(store.days().every((d) => d.byLowMessage === 1)).toBe(true);
  });

  it('chaque source est datée par son propre champ, pas par une autre date', async () => {
    const call = answeredCall(1, EDGE_IN, [A, B]);
    call.session.startedAt = EDGE_OUT;
    const store = pairInteractionStore({
      callSessions: [call.session],
      callParticipants: call.participants,
      postViews: [postView(1, { viewedAt: EDGE_IN, createdAt: new Date('2027-01-01T00:00:00Z') })],
      reactions: [reaction(1, { createdAt: EDGE_IN, updatedAt: FUTURE })],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({
      day: new Date('2026-10-08T00:00:00Z'),
      byLowCall: 1, byHighCall: 1, byHighPostView: 1, byHighReaction: 1,
    });
  });
});

describe('rattrapage historique — opposition à la Connaissance automatique (#14682)', () => {
  const OPPOSED = [{ userId: B, privacy: { autoAcquaintance: false } }];

  it('les compteurs d’une paire opposée sans lien choisi ne sont pas reconstitués', async () => {
    const store = pairInteractionStore({ messages: [msg(1)], preferences: OPPOSED });

    const report = await run(store);

    expect(store.days()).toHaveLength(0);
    expect(report).toMatchObject({ joursÉcrits: 0, ignorés: 1 });
  });

  it('avec une amitié acceptée, la paire opposée est reconstituée', async () => {
    const store = pairInteractionStore({
      messages: [msg(1)],
      preferences: OPPOSED,
      friendRequests: [{ id: oid('fr', 1), senderId: A, receiverId: B, status: 'accepted', respondedAt: AT, updatedAt: AT }],
    });

    await run(store);

    expect(store.days()).toHaveLength(1);
  });
});
