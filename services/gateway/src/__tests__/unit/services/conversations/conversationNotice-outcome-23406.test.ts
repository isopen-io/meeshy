/**
 * #23406 — `postSystemNotice` rend `null` dans DEUX cas, et ils ne s'arbitrent
 * pas pareil.
 *
 * | cas | ce qui s'est passé |
 * |---|---|
 * | `not-persisted` | `message.create` a LEVÉ — rien n'a été écrit |
 * | `sealed` | la ligne A ÉTÉ écrite, puis scellée parce que la conversation est obsolète (#14643) |
 *
 * Le second n'est pas une panne : c'est une décision produit appliquée à un
 * avis parfaitement écrit, et il atteint le MÊME `null`. Un appelant qui rend
 * un jeton de débit « parce que rien n'a été écrit » rendrait donc aussi celui
 * d'un geste qui a écrit — d'où ce type somme, déclaré par l'unité qui SAIT.
 *
 * `postSystemNotice` reste la projection « le message ou `null` » : ses quatre
 * autres appelants ne demandent rien de plus, et un lot de budget n'a pas à
 * les réécrire.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  postSystemNotice,
  postSystemNoticeWithOutcome,
} from '../../../../services/conversations/conversationNotice';

const CONV_ID = '507f1f77bcf86cd799439022';
const ACTOR = '507f1f77bcf86cd799439033';
const CREATED_AT = new Date('2026-12-12T10:00:00.000Z');

const INPUT = {
  conversationId: CONV_ID,
  senderParticipantId: ACTOR,
  content: 'avis',
  metadata: { kind: 'member-left' as const, actor: { participantId: ACTOR, displayName: 'Ada' } },
  advanceConversationClock: false as const,
};

function harness(options: { readonly create?: jest.Mock; readonly deletedAt?: Date } = {}) {
  const create = options.create ?? jest.fn<any>().mockImplementation(async ({ data }: any) => ({ id: 'msg-1', createdAt: CREATED_AT, ...data }));
  const deps = {
    prisma: {
      message: { create, updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }) },
      conversation: {
        update: jest.fn<any>().mockResolvedValue(undefined),
        findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: options.deletedAt ?? null }),
        count: jest.fn<any>().mockResolvedValue(0),
      },
      participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    },
    broadcast: jest.fn<any>().mockResolvedValue(undefined),
  };
  return { deps, create };
}

describe('postSystemNoticeWithOutcome — les deux façons de ne rien servir (#23406)', () => {
  it('ÉCRIT : l’issue porte le message', async () => {
    const h = harness();

    const outcome = await postSystemNoticeWithOutcome(h.deps as never, INPUT);

    expect(outcome.kind).toBe('written');
    expect(outcome.kind === 'written' ? outcome.message : null).toMatchObject({ id: 'msg-1' });
  });

  it('NON PERSISTÉ : la création a levé — rien n’a été écrit, et l’issue le DIT', async () => {
    const h = harness({ create: jest.fn<any>().mockRejectedValue(new Error('base indisponible')) });

    const outcome = await postSystemNoticeWithOutcome(h.deps as never, INPUT);

    expect(outcome).toEqual({ kind: 'not-persisted' });
  });

  it('SCELLÉ : la ligne a été écrite PUIS scellée par l’obsolescence — distinct du précédent', async () => {
    const h = harness({ deletedAt: new Date('2026-12-11T09:00:00.000Z') });

    const outcome = await postSystemNoticeWithOutcome(h.deps as never, INPUT);

    expect(outcome).toEqual({ kind: 'sealed' });
    /* La preuve que ce n'est PAS « rien n'a été écrit » : la création a eu lieu. */
    expect(h.create).toHaveBeenCalledTimes(1);
  });

  it('la projection historique reste « le message ou null » pour ses quatre autres appelants', async () => {
    const ecrit = harness();
    const panne = harness({ create: jest.fn<any>().mockRejectedValue(new Error('x')) });
    const scelle = harness({ deletedAt: new Date() });

    expect(await postSystemNotice(ecrit.deps as never, INPUT)).toMatchObject({ id: 'msg-1' });
    expect(await postSystemNotice(panne.deps as never, INPUT)).toBeNull();
    expect(await postSystemNotice(scelle.deps as never, INPUT)).toBeNull();
  });
});
