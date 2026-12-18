/**
 * `emitMentionCreated` — le seul éventail `mention:created` des chemins
 * d'édition, quel qu'en soit le transport.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { emitMentionCreated } from '../../../socketio/emitMentionCreated';
import { namedMentionMembers } from '../../helpers/named-mention-members';

/**
 * La porte des destinataires NOMMÉS (#20897, #24377) ne retient personne ici :
 * chaque nommé est un participant vivant (`namedMentionMembers`), sans lien ni
 * demande en attente. Ses propres témoins sont dans
 * `emitMentionCreated.recipients.test.ts`. Les attentes de ce
 * fichier portent sur les gardes qui PRÉCÈDENT cette porte, et elles sont
 * inchangées.
 */
const noParticipants = () => ({
  participant: { findMany: jest.fn(async (args: { where: unknown; select: unknown }) => namedMentionMembers(args) as never[]) },
  conversation: { findUnique: jest.fn(async (_args: { where: unknown; select: unknown }) => ({ type: 'group' })) },
  conversationShareLink: { findMany: jest.fn(async (_args: { where: unknown; select: unknown }) => [] as never[]) },
});

const CONTEXT = {
  prisma: noParticipants(),
  messageId: 'msg-1',
  conversationId: 'conv-1',
  editorUserId: 'u-editor',
  content: 'salut @bob',
  timestamp: new Date('2026-08-08T10:00:00.000Z'),
};

function makeIO() {
  const byRoom = new Map<string, { emit: jest.Mock<any> }>();
  const io = {
    to: jest.fn((room: string) => {
      const known = byRoom.get(room);
      if (known) return known;
      const target = { emit: jest.fn<any>() };
      byRoom.set(room, target);
      return target;
    }),
  };
  return { io, emitsTo: (room: string) => byRoom.get(room)?.emit.mock.calls ?? [] };
}

describe('emitMentionCreated', () => {
  it('émet dans le salon PERSONNEL de chaque entrant', async () => {
    const { io, emitsTo } = makeIO();

    await emitMentionCreated({ io, newlyMentionedUserIds: ['u-bob', 'u-carol'], ...CONTEXT });

    expect(emitsTo('user:u-bob')).toEqual([[
      'mention:created',
      {
        messageId: 'msg-1',
        conversationId: 'conv-1',
        senderId: 'u-editor',
        mentionedUserId: 'u-bob',
        content: 'salut @bob',
        timestamp: '2026-08-08T10:00:00.000Z',
      },
    ]]);
    expect(emitsTo('user:u-carol')).toHaveLength(1);
  });

  // Se notifier soi-même est un bruit pur : l'auteur SAIT qu'il vient de se nommer.
  it('saute l’auteur quand il se nomme lui-même', async () => {
    const { io, emitsTo } = makeIO();

    await emitMentionCreated({ io, newlyMentionedUserIds: ['u-editor', 'u-bob'], ...CONTEXT });

    expect(emitsTo('user:u-editor')).toEqual([]);
    expect(emitsTo('user:u-bob')).toHaveLength(1);
  });

  it('ne touche à rien sans entrant', async () => {
    const { io } = makeIO();

    await emitMentionCreated({ io, newlyMentionedUserIds: [], ...CONTEXT });

    expect(io.to).not.toHaveBeenCalled();
  });

  it('ne lève pas sans couche Socket.IO', async () => {
    // `not.toThrow()` sur une fonction ASYNC ne peut pas tomber — elle ne lève
    // jamais de façon synchrone, et la promesse partirait non gardée. Le témoin
    // interroge donc la PROMESSE, et vérifie en plus qu'aucune lecture n'a eu
    // lieu : sans couche Socket.IO, l'éventail sort avant de payer quoi que ce
    // soit.
    const prisma = noParticipants();
    await expect(
      emitMentionCreated({ ...CONTEXT, prisma, io: null, newlyMentionedUserIds: ['u-bob'] }),
    ).resolves.toBeUndefined();
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  // Un éventail en panne ne doit pas défaire une édition déjà commise.
  it('signale une émission en échec sans lever, et continue vers les suivants', async () => {
    const onError = jest.fn();
    const boom = new Error('socket closed');
    const emits: Record<string, jest.Mock<any>> = {};
    const io = {
      to: jest.fn((room: string) => {
        emits[room] ??= jest.fn<any>(() => {
          if (room === 'user:u-bob') throw boom;
        });
        return { emit: emits[room] };
      }),
    };

    await expect(emitMentionCreated({
      io, newlyMentionedUserIds: ['u-bob', 'u-carol'], ...CONTEXT, onError,
    })).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledWith(boom);
    expect(emits['user:u-carol']).toHaveBeenCalled();
  });
});

/**
 * Le PLANCHER D'HISTORIQUE sur cette charge, qui porte `content` — le texte
 * APRÈS édition.
 *
 * Un audit adversarial a mesuré que la garde n'avait AUCUN témoin :
 * neutralisée, 2 400 témoins de `src/socketio` restaient verts, et aucun
 * fichier de test du gateway ne nommait son paramètre. Elle était juste, et le
 * prochain refactor l'aurait retirée en silence.
 *
 * Elle prend le VERDICT entier, jamais l'ensemble de clés qu'il contient : un
 * `ReadonlySet` ne peut pas dire « je ne sais pas », donc l'aplatir rendait un
 * ensemble VIDE sur `'unknown'` et poussait le texte à TOUS les nommés
 * exactement quand `message:edited` se taisait — deux sorties de la même
 * résolution, arbitrées en sens opposés. Les trois témoins ci-dessous couvrent
 * les trois états du verdict.
 */
describe('emitMentionCreated — le plancher d’historique', () => {
  it('n’émet RIEN vers un nommé que le plancher écarte', async () => {
    const { io, emitsTo } = makeIO();

    await emitMentionCreated({
      io,
      newlyMentionedUserIds: ['u-bob', 'u-carol'],
      ...CONTEXT,
      readership: { kind: 'readers', rooms: ['user:u-carol'], excludedQueueKeys: new Set(['u-bob']) },
    });

    expect(emitsTo('user:u-bob')).toEqual([]);
    // Et l'autre nommé est servi : la garde retire un lecteur, pas le canal.
    expect(emitsTo('user:u-carol')).toHaveLength(1);
  });

  it('sur `unknown`, rien ne part — l’ignorance ne vaut pas « personne n’est bloqué »', async () => {
    const { io, emitsTo } = makeIO();

    await emitMentionCreated({
      io,
      newlyMentionedUserIds: ['u-bob', 'u-carol'],
      ...CONTEXT,
      readership: { kind: 'unknown' },
    });

    expect(emitsTo('user:u-bob')).toEqual([]);
    expect(emitsTo('user:u-carol')).toEqual([]);
  });

  it('sur `room`, tout le monde est servi — le verdict nominal ne restreint rien', async () => {
    const { io, emitsTo } = makeIO();

    await emitMentionCreated({
      io,
      newlyMentionedUserIds: ['u-bob', 'u-carol'],
      ...CONTEXT,
      readership: { kind: 'room' },
    });

    expect(emitsTo('user:u-bob')).toHaveLength(1);
    expect(emitsTo('user:u-carol')).toHaveLength(1);
  });

  /**
   * Un verdict ABSENT ne restreint rien : c'est le défaut d'un véritable chemin
   * d'ENVOI. Ce témoin est ce qui rend le précédent vérifiable — sans lui,
   * « rien ne part » ne distingue pas « écarté » de « cette fonction n'émet
   * plus ».
   */
  it('sans verdict, le comportement d’origine est intact', async () => {
    const { io, emitsTo } = makeIO();

    await emitMentionCreated({ io, newlyMentionedUserIds: ['u-bob'], ...CONTEXT });

    expect(emitsTo('user:u-bob')).toHaveLength(1);
  });
});
