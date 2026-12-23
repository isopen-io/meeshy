import { describe, it, expect, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { emitConversationActivityUpdate } from '../emitConversationActivityUpdate';

/**
 * #20986 — L'EXTRAIT D'UNE RÉACTION IGNORAIT LE MASQUAGE PERSONNEL.
 *
 * `resolveConversationLastReaction` n'appliquait que trois gardes : le
 * « supprimer pour TOUS » (`deletedAt`), le plancher d'historique, et la
 * protection du message (éphémère / vue unique / flouté / chiffré). Mesuré :
 * zéro occurrence de `userMessageDeletion`, `clearHistoryBefore` ou
 * `resolvePersonalPreviewOverrides` dans ce fichier comme dans ses DEUX
 * consommateurs.
 *
 * Or « supprimer pour moi » et « effacer l'historique » sont une loi réelle,
 * appliquée partout ailleurs sur la MÊME ligne de liste
 * (`resolveVisibleLastMessages` pour l'aperçu REST,
 * `resolvePersonalPreviewOverrides` pour l'aperçu poussé — dont le
 * doc-comment énonce le symptôme mot pour mot).
 *
 * **Et c'est PIRE ici que sur l'aperçu** : l'aperçu ne porte que le DERNIER
 * message du fil, l'extrait de réaction porte le message RÉAGI, qui peut être
 * n'importe lequel. Je retire un message de ma vue ; n'importe qui y réagit, à
 * n'importe quel moment ; son texte revient dans ma ligne de liste — et
 * `GET /conversations` était d'accord, donc aucun rafraîchissement ne réparait.
 *
 * Ce que ces témoins gèlent, dans l'ordre des deux formes de masquage, plus
 * l'arbitrage d'une lecture TOMBÉE — fail-CLOSED ici, à l'inverse de l'aperçu
 * poussé, et la raison est écrite sur place : ce qu'on perd en se taisant est
 * une ligne « Alice a réagi ❤️ », ce qu'on risque est le TEXTE d'un message
 * retiré.
 *
 * @jest-environment node
 */

type Emitted = { room: string; event: string; payload: Record<string, unknown> };

const REACTION_AT = new Date('2026-11-29T11:00:00Z');
const MESSAGE_AT = new Date('2026-11-29T10:00:00Z');

const makeIo = (sink: Emitted[]) => ({
  to: (room: string) => ({
    emit: (event: string, payload: Record<string, unknown>) => void sink.push({ room, event, payload }),
  }),
});

const reactionRow = {
  id: 'r1',
  emoji: '❤️',
  createdAt: REACTION_AT,
  participantId: 'p-alice',
  participant: { id: 'p-alice', userId: 'u-alice', displayName: 'Alice', user: null },
  message: {
    id: 'm1',
    senderId: 'p-bob',
    createdAt: MESSAGE_AT,
    deletedAt: null,
    content: 'Le code est 4521',
    originalLanguage: 'fr',
    translations: null,
    sender: { userId: 'u-bob' },
  },
};

const participants = [
  { id: 'p-bob', userId: 'u-bob', joinedAt: new Date('2026-01-01'), user: { systemLanguage: 'fr', role: 'USER' } },
  { id: 'p-carol', userId: 'u-carol', joinedAt: new Date('2026-01-01'), user: { systemLanguage: 'fr', role: 'USER' } },
];

type Masking = {
  readonly deletedBy?: readonly string[];
  readonly clearedBy?: readonly string[];
  readonly probeFails?: boolean;
};

const makePrisma = (masking: Masking = {}) => ({
  conversation: {
    findUnique: jest.fn(async () => ({
      lastReactionId: 'r1',
      activeCallId: null,
      lastMessageAt: new Date('2026-11-29T10:30:00Z'),
      lastActivityAt: REACTION_AT,
    })),
  },
  reaction: { findUnique: jest.fn(async () => reactionRow) },
  callSession: { findUnique: jest.fn(async () => null) },
  participant: { findMany: jest.fn(async () => participants) },
  conversationShareLink: { findMany: jest.fn(async () => []) },
  userMessageDeletion: {
    findMany: jest.fn(async (_args: unknown) => {
      if (masking.probeFails) throw new Error('mongo down');
      return (masking.deletedBy ?? []).map((userId) => ({ userId }));
    }),
  },
  userConversationPreferences: {
    findMany: jest.fn(async (_args: unknown) => (masking.clearedBy ?? []).map((userId) => ({ userId }))),
  },
});

const pushTo = async (masking: Masking = {}) => {
  const emitted: Emitted[] = [];
  const prisma = makePrisma(masking);
  await emitConversationActivityUpdate(prisma as never, makeIo(emitted) as never, {
    conversationId: 'c1',
    updatedByUserId: 'u-alice',
    reaction: true,
  });
  const forReader = (userId: string) =>
    emitted.find((e) => e.room === `user:${userId}` && e.event === SERVER_EVENTS.CONVERSATION_UPDATED)?.payload;
  return { emitted, prisma, forReader };
};

describe('#20986 — l’extrait de réaction respecte le masquage PERSONNEL de chaque lecteur', () => {
  it('se TAIT pour qui a fait « supprimer pour moi » sur le message réagi, et sert les autres', async () => {
    const h = await pushTo({ deletedBy: ['u-bob'] });

    // #26042 — ni extrait ni rang : l'événement entier ne lui est plus adressé.
    expect(h.forReader('u-bob')).toBeUndefined();
    // Le masquage est PAR LECTEUR : resserrer pour Bob ne retire rien à Carol.
    expect(h.forReader('u-carol')?.lastReaction).toMatchObject({ emoji: '❤️', excerpt: 'Le code est 4521' });
  });

  it('se TAIT pour qui a effacé son historique AVANT le message réagi', async () => {
    const h = await pushTo({ clearedBy: ['u-carol'] });

    expect(h.forReader('u-carol')?.lastReaction).toBeNull();
    expect(h.forReader('u-bob')?.lastReaction).toMatchObject({ emoji: '❤️' });
  });

  it('se TAIT pour TOUS quand la sonde tombe — fail-CLOSED, à l’inverse de l’aperçu poussé', async () => {
    const h = await pushTo({ probeFails: true });

    // L'aperçu poussé dégrade en OUVERT parce qu'un échec y ferait disparaître
    // la ligne de liste entière. Ici la ligne reste, seul l'extrait se tait :
    // les deux plateaux n'ont pas le même poids, donc les deux consommateurs
    // de la sonde n'arbitrent pas pareil — et c'est pour ça qu'elle rend un
    // VERDICT au lieu de décider.
    expect(h.forReader('u-bob')?.lastReaction).toBeNull();
    expect(h.forReader('u-carol')?.lastReaction).toBeNull();
    // La remontée de la ligne ne dépend pas du lecteur : elle survit.
    expect(h.forReader('u-bob')?.listRankAt).toBe(REACTION_AT.toISOString());
  });

  it('ne masque RIEN quand personne n’a rien masqué — le témoin de non-régression', async () => {
    const h = await pushTo();

    expect(h.forReader('u-bob')?.lastReaction).toMatchObject({ emoji: '❤️', excerpt: 'Le code est 4521' });
    expect(h.forReader('u-carol')?.lastReaction).toMatchObject({ emoji: '❤️', excerpt: 'Le code est 4521' });
  });

  it('sonde sur le message RÉAGI, jamais sur le dernier du fil, et le seuil se compare à SA date', async () => {
    const h = await pushTo();

    expect(h.prisma.userMessageDeletion.findMany).toHaveBeenCalledWith({
      where: { messageId: 'm1', userId: { in: ['u-bob', 'u-carol'] } },
      select: { userId: true },
    });
    expect(h.prisma.userConversationPreferences.findMany).toHaveBeenCalledWith({
      where: { conversationId: 'c1', userId: { in: ['u-bob', 'u-carol'] }, clearHistoryBefore: { gt: MESSAGE_AT } },
      select: { userId: true },
    });
  });

  it('ne sonde RIEN quand la mise à jour ne parle pas de réaction — coût nul hors du chemin gardé', async () => {
    const emitted: Emitted[] = [];
    const prisma = makePrisma();
    await emitConversationActivityUpdate(prisma as never, makeIo(emitted) as never, {
      conversationId: 'c1',
      updatedByUserId: 'u-alice',
      rank: true,
    });

    expect(prisma.userMessageDeletion.findMany).not.toHaveBeenCalled();
    expect(prisma.userConversationPreferences.findMany).not.toHaveBeenCalled();
  });
});
