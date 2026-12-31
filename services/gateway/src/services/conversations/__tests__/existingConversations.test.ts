/**
 * #26888 — une appartenance peut survivre à sa conversation. Lue par la
 * relation Prisma, qui est requise, une seule ligne de ce genre fait rejeter la
 * lecture entière : le compte perd toutes ses conversations d'un coup.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { withExistingConversations } from '../existingConversations';

const row = (conversationId: string) => ({ conversationId, role: 'member' });
const reading = (existing: readonly string[]) =>
  jest.fn(async (ids: string[]) => ids.filter((id) => existing.includes(id)).map((id) => ({ id, type: 'group' })));

describe('withExistingConversations', () => {
  it('pose sa conversation sur chaque appartenance, dans l’ordre reçu', async () => {
    expect(await withExistingConversations([row('b'), row('a')], reading(['a', 'b']))).toEqual([
      { ...row('b'), conversation: { id: 'b', type: 'group' } },
      { ...row('a'), conversation: { id: 'a', type: 'group' } },
    ]);
  });

  it('écarte la seule appartenance dont la conversation n’existe plus', async () => {
    const kept = await withExistingConversations([row('a'), row('gone'), row('b')], reading(['a', 'b']));
    expect(kept.map((member) => member.conversationId)).toEqual(['a', 'b']);
  });

  it('demande chaque conversation une seule fois, et ne lit rien pour une liste vide', async () => {
    const read = reading(['a']);
    await withExistingConversations([row('a'), row('a')], read);
    expect(read.mock.calls).toEqual([[['a']]]);
    const idle = reading([]);
    expect(await withExistingConversations([], idle)).toEqual([]);
    expect(idle).not.toHaveBeenCalled();
  });
});
