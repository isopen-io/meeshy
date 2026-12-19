import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileCallButtons } from './user-profile-call';

const noop = () => undefined;

beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const render = (props: { readonly pending: 'audio' | 'video' | null; readonly online: boolean }) => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<ProfileCallButtons language="fr" name="Amina Diallo" pending={props.pending} online={props.online} onCall={noop} />);
  return host;
};

const action = (host: Element, label: string) => host.querySelector(`[data-kit-action] button[aria-label^="${label}"]`)?.closest('[data-kit-action]');

describe('les appels de la fiche sont des actions libellées du kit, comme iOS', () => {
  test('vocal et vidéo vivent dans une grille d’actions, nommés pour le lecteur d’écran', () => {
    const host = render({ pending: null, online: true });
    expect(host.querySelector('[data-profile-call] [data-kit-action-grid], [data-profile-call][data-kit-action-grid]')).not.toBeNull();
    expect(action(host, 'Appel vocal à Amina Diallo')).not.toBeNull();
    expect(action(host, 'Appel vidéo à Amina Diallo')).not.toBeNull();
  });

  test('seule l’action touchée attend, l’autre ne part pas en double', () => {
    const host = render({ pending: 'video', online: true });
    expect(action(host, 'Appel vidéo')?.hasAttribute('data-pending')).toBe(true);
    expect(action(host, 'Appel vocal')?.hasAttribute('data-pending')).toBe(false);
    expect(host.querySelector('button[aria-label^="Appel vocal"]')?.getAttribute('aria-disabled')).toBe('true');
  });

  test('hors ligne, aucune des deux ne s’offre', () => {
    const host = render({ pending: null, online: false });
    expect(host.querySelectorAll('[data-kit-action] button[aria-disabled="true"]').length).toBe(2);
  });
});
