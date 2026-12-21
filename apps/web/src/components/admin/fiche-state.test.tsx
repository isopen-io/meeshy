import { describe, expect, test } from 'bun:test';

import { adminIdentityFixture } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminFicheState } from './fiche-state';

const { mount } = setupAdminKitTests();
const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });

const trailKinds = (host: ParentNode) => [...host.querySelectorAll('[data-admin-trail-step]')].map((step) => step.getAttribute('data-admin-trail-step'));
const retried: string[] = [];
const state = (status: 'pending' | 'denied' | 'missing' | 'failed') => (
  <AdminFicheState language="fr" section="communities" status={status} notFound="Cette communauté est introuvable" onRetry={() => retried.push(status)} />
);

describe('AdminFicheState — l’en-tête d’une fiche existe avant ses données (#25402)', () => {
  for (const status of ['pending', 'denied', 'missing', 'failed'] as const) {
    test(`${status} : le h1 nomme le genre de la fiche, le fil s’arrête à la section sans la redire`, async () => {
      const host = await mount(state(status), BIGBOSS);
      expect(host.querySelector('h1')?.textContent).toBe('Communauté');
      expect(trailKinds(host)).toEqual(['group', 'section']);
      expect(host.querySelector('[data-admin-page-kind]')).toBeNull();
    });
  }

  test('en vol : un squelette occupé', async () => {
    const host = await mount(state('pending'), BIGBOSS);
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  test('403 : le bloc refusé', async () => {
    const host = await mount(state('denied'), BIGBOSS);
    expect(host.querySelector('[data-admin-denied-inline]')).not.toBeNull();
  });

  test('404 : l’état vide dit seulement l’absence ; le retour à la liste n’existe qu’une fois, dans le fil (#25535)', async () => {
    const host = await mount(state('missing'), BIGBOSS);
    expect(host.querySelector('[data-admin-empty]')?.textContent).toContain('Cette communauté est introuvable');
    expect(host.querySelector('[data-admin-empty] a, [data-admin-empty] button')).toBeNull();
    const toList = [...host.querySelectorAll('a')].filter((link) => link.getAttribute('href') === '/admin/communities');
    expect(toList).toHaveLength(1);
  });

  test('panne : « Réessayer » relit', async () => {
    const host = await mount(state('failed'), BIGBOSS);
    host.querySelector<HTMLButtonElement>('[data-admin-retry]')?.click();
    expect(retried).toContain('failed');
  });
});
