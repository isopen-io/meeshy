/**
 * Un compte que l'équipe désactive ou supprime efface son écoute et sa batterie chez ceux qui les
 * voyaient (#20805) : l'audience se capture AVANT l'écriture (après, la loi ne sert plus personne),
 * l'effacement part APRÈS. Une capture qui échoue ne retient jamais le geste.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { UserManagementService } from '../../../../services/admin/user-management.service';
import { logger } from '../../../../utils/logger';
import { makeUser, makePrisma } from './user-management-mocks';

const service = (prepareAccountExit: (userId: string) => Promise<(options: { readonly forget: boolean }) => Promise<void>>, order: string[]) => {
  const update = jest.fn(async () => {
    order.push('written');
    return makeUser({});
  });
  return new UserManagementService(makePrisma({ update }), { prepareAccountExit });
};

const journal = (order: string[]) =>
  jest.fn(async (userId: string) => {
    order.push(`captured:${userId}`);
    return async ({ forget }: { readonly forget: boolean }) => {
      order.push(`cleared:${userId}:${forget}`);
    };
  });

describe('UserManagementService — l\'écoute et la batterie s\'effacent avec le compte', () => {
  it.each([
    ['updateStatus (désactivation)', (svc: UserManagementService) => svc.updateStatus('user-id', { isActive: false })],
    ['deleteUser', (svc: UserManagementService) => svc.deleteUser('user-id', 'admin-id')],
  ] as const)('%s capture AVANT l\'écriture et efface APRÈS, sans oublier l\'épisode (geste réversible)', async (_name, gesture) => {
    const order: string[] = [];
    await gesture(service(journal(order), order));
    expect(order).toEqual(['captured:user-id', 'written', 'cleared:user-id:false']);
  });

  it('réactiver, restaurer ou changer un rôle ne capture ni n\'efface rien', async () => {
    const order: string[] = [];
    const prepare = journal(order);
    const svc = service(prepare, order);
    await svc.updateStatus('user-id', { isActive: true });
    await svc.restoreUser('user-id');
    await svc.updateRole('user-id', { role: 'USER' } as never);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('une capture qui lève ne fait pas échouer la désactivation, et se journalise', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const order: string[] = [];
    const prepare = jest.fn(async (): Promise<(options: { readonly forget: boolean }) => Promise<void>> => {
      throw new Error('redis down');
    });
    await expect(service(prepare, order).updateStatus('user-id', { isActive: false })).resolves.toBeDefined();
    expect(order).toEqual(['written']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('user-id'), expect.anything());
    warn.mockRestore();
  });

  it.each([
    ['updateStatus (désactivation)', (svc: UserManagementService) => svc.updateStatus('user-id', { isActive: false })],
    ['deleteUser', (svc: UserManagementService) => svc.deleteUser('user-id', 'admin-id')],
  ] as const)('%s remet la MÊME lecture des émetteurs à la sortie et à l\'extinction qui la suit (#20973)', async (_name, gesture) => {
    const recues: unknown[] = [];
    const prepareAccountExit = async () => async (options: { readonly forget: boolean; readonly formerEmitters?: unknown }) => {
      recues.push(options.formerEmitters);
    };
    const revokeTeamShares = async (_userId: string, options?: { readonly formerEmitters?: unknown }) => {
      recues.push(options?.formerEmitters);
    };
    const svc = new UserManagementService(makePrisma({ update: jest.fn(async () => makeUser({})) }), { prepareAccountExit, revokeTeamShares } as never);

    await gesture(svc);

    expect(recues).toHaveLength(2);
    expect(typeof recues[0]).toBe('function');
    expect(recues[1]).toBe(recues[0]);
  });

  it.each([
    ['soldée', true, true],
    ['ratée', false, false],
    ['sans verdict (double ancien)', undefined, false],
  ] as const)('une sortie %s : l\'extinction des partages d\'équipe le sait (#21019)', async (_name, issue, attendu) => {
    const recues: unknown[] = [];
    const prepareAccountExit = async () => async () => issue;
    const revokeTeamShares = async (_userId: string, options?: { readonly reconciledByExit?: boolean }) => {
      recues.push(options?.reconciledByExit);
    };
    const svc = new UserManagementService(makePrisma({ update: jest.fn(async () => makeUser({})) }), { prepareAccountExit, revokeTeamShares } as never);

    await svc.updateStatus('user-id', { isActive: false });
    await svc.deleteUser('user-id', 'admin-id');

    expect(recues).toEqual([attendu, attendu]);
  });
});
