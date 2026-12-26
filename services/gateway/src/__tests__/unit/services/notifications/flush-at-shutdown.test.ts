/**
 * @jest-environment node
 *
 * À l'arrêt, ce qui attend dans la file d'appareil (pastilles, bannières à retirer) part avant que la base ferme. Rien
 * ne l'appelait : chaque déploiement perdait la file.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

import { flushNotificationsAtShutdown } from '../../../../services/notifications/flushAtShutdown';
import { setSharedNotificationService } from '../../../../services/notifications/notification-service-registry';

const share = (flushPendingRevocations: () => Promise<void>) => {
  const flush = jest.fn(flushPendingRevocations);
  setSharedNotificationService({ flushPendingRevocations: flush } as never);
  return flush;
};

describe('la file des notifications à l’arrêt', () => {
  afterEach(() => { setSharedNotificationService(undefined); });

  it('attend que la file soit partie', async () => {
    let sent = false;
    share(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      sent = true;
    });
    await flushNotificationsAtShutdown();

    expect(sent).toBe(true);
  });

  it('une file bloquée ne retient pas l’arrêt', async () => {
    const flush = share(() => new Promise(() => undefined));

    await expect(flushNotificationsAtShutdown(20)).resolves.toBeUndefined();
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('une file en panne, ou un service jamais monté, ne casse pas l’arrêt', async () => {
    share(() => Promise.reject(new Error('push fermé')));
    await expect(flushNotificationsAtShutdown()).resolves.toBeUndefined();

    setSharedNotificationService(undefined);
    await expect(flushNotificationsAtShutdown()).resolves.toBeUndefined();
  });

  it('closeServices la vide après les sockets et avant la base', () => {
    const source = readFileSync(join(__dirname, '../../../../server.ts'), 'utf8');
    const close = source.slice(source.indexOf('private async closeServices()'), source.indexOf('// APPLICATION BOOTSTRAP'));
    const steps = ['this.socketIOHandler.close()', 'flushNotificationsAtShutdown()', 'this.prisma.$disconnect()'].map((step) => close.indexOf(step));

    expect(steps.every((position) => position > -1)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });
});
