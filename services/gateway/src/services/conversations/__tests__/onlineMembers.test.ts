/**
 * #26479 — « qui est en ligne ici ? » : une lecture tombée est une erreur, jamais « personne ».
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { onlineMembersWhere } from '../onlineMembers';

const prismaWith = (participants: () => Promise<unknown[]>) => ({
  participant: { findMany: participants },
  user: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id !== 'absent').map((id) => ({ id })) },
}) as never;

describe('onlineMembersWhere', () => {
  it('nomme les comptes en ligne, et laisse les invités à leur propre ligne', async () => {
    const where = await onlineMembersWhere(prismaWith(async () => [{ userId: 'anne' }, { userId: 'absent' }, { userId: null }]), 'c1');

    expect(where).toEqual({ OR: [{ userId: { in: ['anne'] } }, { type: 'anonymous', isOnline: true }] });
  });

  it('rejette quand les membres ne se lisent pas', async () => {
    await expect(onlineMembersWhere(prismaWith(async () => { throw new Error('mongo down'); }), 'c1')).rejects.toThrow('mongo down');
  });
});
