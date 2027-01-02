/**
 * Un changement de rôle ou de date de naissance réécrite par l’administration
 * éteint ou rejoue la position partagée (#17164) : la capture part AVANT
 * l’écriture, la fin APRÈS — comme `prepareAccountExit` — et un échec de
 * capture ou de fin ne fait jamais échouer le geste. Sans `birthDate`, pas
 * de préparation ; sans dépendance, no-op.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { UserManagementService } from '../../../../services/admin/user-management.service';
import { logger } from '../../../../utils/logger';
import { makeUser, makePrisma } from './user-management-mocks';

type Prepare = (userId: string) => Promise<() => Promise<void>>;

const service = (prepare: Prepare, order: string[] = []) => {
  const update = jest.fn(async () => {
    order.push('written');
    return makeUser({});
  });
  return new UserManagementService(makePrisma({ update }), { prepareSharedLocationRefresh: prepare });
};

const prepareRecording = (order: string[]): Prepare =>
  jest.fn(async (userId: string) => {
    order.push(`prepared:${userId}`);
    return async () => {
      order.push(`finished:${userId}`);
    };
  });

describe('UserManagementService — la position partagée suit un rôle ou une date de naissance (#17164)', () => {
  it('updateRole capture AVANT l’écriture et rejoue APRÈS', async () => {
    const order: string[] = [];
    const prepare = prepareRecording(order);

    await service(prepare, order).updateRole('user-id', { role: 'USER' } as never);

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith('user-id');
    expect(order).toEqual(['prepared:user-id', 'written', 'finished:user-id']);
  });

  it('updateUser avec birthDate capture AVANT l’écriture et rejoue APRÈS', async () => {
    const order: string[] = [];
    const prepare = prepareRecording(order);

    await service(prepare, order).updateUser('user-id', { birthDate: new Date('2012-01-01T00:00:00Z') } as never);

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['prepared:user-id', 'written', 'finished:user-id']);
  });

  it('la position passe en dernier : elle ne retarde ni les cercles ni les partages d’équipe', async () => {
    const order: string[] = [];
    const svc = new UserManagementService(makePrisma({ update: jest.fn(async () => makeUser({})) }), {
      prepareSharedLocationRefresh: prepareRecording(order),
      forgetTeamCircles: async () => void order.push('circles'),
      revokeTeamShares: async () => void order.push('shares'),
    });

    await svc.updateRole('user-id', { role: 'USER' } as never);
    await svc.updateUser('user-id', { birthDate: new Date('2012-01-01T00:00:00Z') } as never);

    expect(order).toEqual(['prepared:user-id', 'circles', 'shares', 'finished:user-id', 'prepared:user-id', 'circles', 'finished:user-id']);
  });

  it('updateUser sans birthDate ne prépare rien', async () => {
    const prepare = jest.fn(async () => async () => undefined);

    await service(prepare).updateUser('user-id', { bio: 'bonjour' } as never);

    expect(prepare).not.toHaveBeenCalled();
  });

  it('updateRole ne fait toujours pas passer par endSharedLocation', async () => {
    const order: string[] = [];
    const end = jest.fn(async () => undefined);
    const update = jest.fn(async () => {
      order.push('written');
      return makeUser({});
    });
    const svc = new UserManagementService(makePrisma({ update }), {
      endSharedLocation: end,
      prepareSharedLocationRefresh: prepareRecording(order),
    });

    await svc.updateRole('user-id', { role: 'USER' } as never);

    expect(end).not.toHaveBeenCalled();
    expect(order).toEqual(['prepared:user-id', 'written', 'finished:user-id']);
  });

  it('une capture qui échoue ne fait pas échouer updateRole, et se journalise', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const prepare: Prepare = jest.fn(async () => {
      throw new Error('redis down');
    });

    await expect(service(prepare).updateRole('user-id', { role: 'USER' } as never)).resolves.toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('user-id'), expect.anything());
    warn.mockRestore();
  });

  it('une capture qui échoue ne fait pas échouer updateUser avec birthDate, et se journalise', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const prepare: Prepare = jest.fn(async () => {
      throw new Error('base injoignable');
    });

    await expect(service(prepare).updateUser('user-id', { birthDate: new Date('2012-01-01T00:00:00Z') } as never)).resolves.toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('user-id'), expect.anything());
    warn.mockRestore();
  });

  it('un rejeu qui échoue ne fait pas échouer le geste, et se journalise', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const prepare: Prepare = jest.fn(async () => async () => {
      throw new Error('redis down');
    });

    await expect(service(prepare).updateUser('user-id', { birthDate: new Date('2012-01-01T00:00:00Z') } as never)).resolves.toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('user-id'), expect.anything());
    warn.mockRestore();
  });

  it('sans dépendance, un changement de rôle ou de date de naissance reste un no-op', async () => {
    const update = jest.fn(async () => makeUser({}));
    const svc = new UserManagementService(makePrisma({ update }), {});

    await expect(svc.updateRole('user-id', { role: 'USER' } as never)).resolves.toBeDefined();
    await expect(svc.updateUser('user-id', { birthDate: new Date('2012-01-01T00:00:00Z') } as never)).resolves.toBeDefined();
  });
});
