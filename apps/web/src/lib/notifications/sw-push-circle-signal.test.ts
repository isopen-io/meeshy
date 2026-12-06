import { describe, expect, test } from 'bun:test';

import { mount, push } from '@/test-support/sw-push-harness';

import { CIRCLE_SIGNAL_PUSH_TYPES_WEB } from '@/lib/api/unwell';

/**
 * « JE NE ME SENS PAS BIEN », ONGLET FERMÉ (#18749, SAN-02) — la passerelle pousse `circle_signal` (« Awa a besoin de
 * vous », rien de la santé) puis, quand ça va mieux ou que l'accès est retiré, `circle_signal_cleared`. Le worker
 * montre la première comme toute bannière ; la levée RETIRE la bannière de la même personne et n'affiche RIEN ; la
 * toucher ouvre le profil de la personne. Le client n'écrit jamais lui-même un texte de santé dans une notification.
 */

const AWA = 'b'.repeat(24);
const ADA = 'c'.repeat(24);
const THREAD = 'cs-0123456789abcdef';

const declared = (userId = AWA) => ({
  notification: { title: 'Awa a besoin de vous', body: 'Ouvrez Meeshy', tag: THREAD },
  data: { type: CIRCLE_SIGNAL_PUSH_TYPES_WEB.declared, userId },
});
const cleared = (userId = AWA) => ({
  notification: { title: 'Ouvrez Meeshy', body: 'Awa va mieux', tag: THREAD },
  data: { type: CIRCLE_SIGNAL_PUSH_TYPES_WEB.cleared, userId },
});
const click = (data: Record<string, unknown>) => ({ action: '', notification: { data, close: () => undefined } });

describe('le signal d’un Sang, onglet fermé', () => {
  test('la déclaration s’affiche comme toute bannière, et garde qui elle nomme', async () => {
    const worker = mount();
    await worker.dispatch('push', push(declared()));
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]?.title).toBe('Awa a besoin de vous');
    expect(worker.shown[0]?.options).toMatchObject({ tag: THREAD, data: { type: 'circle_signal', userId: AWA } });
  });

  test('la levée retire la bannière de la même personne et n’affiche rien', async () => {
    const worker = mount();
    await worker.dispatch('push', push(declared()));
    await worker.dispatch('push', push(cleared()));
    expect(worker.shown).toHaveLength(1);
    expect(worker.tray).toEqual([]);
  });

  test('la levée ne touche ni la bannière d’une autre personne ni une autre notification', async () => {
    const worker = mount({ already: [{ type: 'circle_signal', userId: ADA }, { type: 'new_message', userId: AWA }] });
    await worker.dispatch('push', push(cleared()));
    expect(worker.tray.map((banner) => banner.data)).toEqual([
      { type: 'circle_signal', userId: ADA },
      { type: 'new_message', userId: AWA },
    ]);
    expect(worker.shown).toEqual([]);
  });

  test('une levée sans personne nommée ne retire rien et n’affiche rien', async () => {
    const worker = mount({ already: [{ type: 'circle_signal', userId: AWA }] });
    await worker.dispatch('push', push({ notification: { title: 'x', body: 'y' }, data: { type: 'circle_signal_cleared' } }));
    expect(worker.tray).toHaveLength(1);
    expect(worker.shown).toEqual([]);
  });

  test('toucher la bannière ouvre le profil de la personne', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click({ type: 'circle_signal', userId: AWA }));
    expect(worker.opened).toEqual([`/u/${AWA}`]);
  });

  test('toucher une bannière sans personne nommée ouvre l’application', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click({ type: 'circle_signal' }));
    expect(worker.opened).toHaveLength(1);
    expect(worker.opened[0]?.includes('/u/')).toBe(false);
  });
});
