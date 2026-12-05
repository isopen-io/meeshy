import { describe, expect, test } from 'bun:test';

import { mount, push } from '@/test-support/sw-push-harness';

import { CALL_AVAILABILITY_PUSH_TYPES_WEB } from '@/lib/api/call-availability';

/**
 * « DISPO POUR UN APPEL », ONGLET FERMÉ (#18743, TEL-07) — la passerelle pousse `call_availability` (« Awa est dispo
 * pour un appel », composé et traduit par elle) puis, à l'extinction manuelle ou au retrait d'accès,
 * `call_availability_ended` sur le même fil. Le worker montre la première comme toute bannière ; la fin RETIRE la bannière
 * de la même personne et n'affiche RIEN ; la toucher ouvre la personne. Le client ne compose aucune notification.
 */

const AWA = 'b'.repeat(24);
const ADA = 'c'.repeat(24);
const THREAD = 'ca-0123456789abcdef';

const available = (userId = AWA) => ({
  notification: { title: 'Awa est dispo pour un appel', body: 'Jusqu’à 18:30', tag: THREAD },
  data: { type: CALL_AVAILABILITY_PUSH_TYPES_WEB.available, userId },
});
const ended = (userId = AWA) => ({
  notification: { title: 'Awa n’est plus dispo', body: 'Le statut est éteint', tag: THREAD },
  data: { type: CALL_AVAILABILITY_PUSH_TYPES_WEB.ended, userId },
});
const click = (data: Record<string, unknown>) => ({ action: '', notification: { data, close: () => undefined } });

describe('« dispo pour un appel », onglet fermé', () => {
  test('la pose s’affiche comme toute bannière, et garde qui elle nomme', async () => {
    const worker = mount();
    await worker.dispatch('push', push(available()));
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]?.title).toBe('Awa est dispo pour un appel');
    expect(worker.shown[0]?.options).toMatchObject({ tag: THREAD, data: { type: 'call_availability', userId: AWA } });
  });

  test('la fin retire la bannière de la même personne et n’affiche rien', async () => {
    const worker = mount();
    await worker.dispatch('push', push(available()));
    await worker.dispatch('push', push(ended()));
    expect(worker.shown).toHaveLength(1);
    expect(worker.tray).toEqual([]);
  });

  test('la fin ne touche ni la bannière d’une autre personne ni une autre notification', async () => {
    const worker = mount({ already: [{ type: 'call_availability', userId: ADA }, { type: 'circle_signal', userId: AWA }] });
    await worker.dispatch('push', push(ended()));
    expect(worker.tray.map((banner) => banner.data)).toEqual([
      { type: 'call_availability', userId: ADA },
      { type: 'circle_signal', userId: AWA },
    ]);
    expect(worker.shown).toEqual([]);
  });

  test('une fin sans personne nommée ne retire rien et n’affiche rien', async () => {
    const worker = mount({ already: [{ type: 'call_availability', userId: AWA }] });
    await worker.dispatch('push', push({ notification: { title: 'x', body: 'y' }, data: { type: 'call_availability_ended' } }));
    expect(worker.tray).toHaveLength(1);
    expect(worker.shown).toEqual([]);
  });

  test('toucher la bannière ouvre la personne, d’où l’appeler ou lui écrire', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click({ type: 'call_availability', userId: AWA }));
    expect(worker.opened).toEqual([`/u/${AWA}`]);
  });

  test('toucher une bannière sans personne nommée ouvre l’application', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click({ type: 'call_availability' }));
    expect(worker.opened).toHaveLength(1);
    expect(worker.opened[0]?.includes('/u/')).toBe(false);
  });
});
