import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileCardSection } from './user-profile-card';

/**
 * **« SA FICHE » ET « MA FICHE »** (#21806) — la section parle à la première personne sur sa propre fiche,
 * comme iOS, et « Son QR » dit qu'il s'ouvre, ou qu'il n'a pas pu.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const noop = () => undefined;
const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

describe('ProfileCardSection', () => {
  test('sur la fiche d’un autre : « Sa fiche », « Envoyer son profil », « Copier son lien », « Son QR »', async () => {
    const host = await mount(<ProfileCardSection language="fr" username="ada" name="Ada" onSend={noop} onCopied={noop} prepareCode={() => new Promise(noop)} />);
    expect(text(host.querySelector('[data-profile-card] [data-kit-section-title]'))).toBe('Sa fiche');
    expect(text(host.querySelector('[data-profile-card-send]'))).toContain('Envoyer son profil');
    expect(text(host.querySelector('[data-profile-card-copy]'))).toContain('Copier son lien');
    expect(text(host.querySelector('[data-profile-card-qr]'))).toContain('Son QR');
  });

  test('sur sa propre fiche, la section parle à la première personne', async () => {
    const host = await mount(<ProfileCardSection language="fr" username="moi" name="Moi" own onSend={noop} onCopied={noop} prepareCode={() => new Promise(noop)} />);
    expect(text(host.querySelector('[data-profile-card] [data-kit-section-title]'))).toBe('Ma fiche');
    expect(text(host.querySelector('[data-profile-card-send]'))).toContain('Envoyer mon profil');
    expect(text(host.querySelector('[data-profile-card-copy]'))).toContain('Copier mon lien');
    expect(text(host.querySelector('[data-profile-card-qr]'))).toContain('Mon QR');
  });

  test('« Son QR » touché : la rangée tourne un anneau tant que la feuille se prépare', async () => {
    const host = await mount(<ProfileCardSection language="fr" username="ada" name="Ada" onSend={noop} onCopied={noop} prepareCode={() => new Promise(noop)} />);
    expect(host.querySelector('[data-profile-card-qr] [data-kit-progress-ring]')).toBeNull();
    await click(host.querySelector<HTMLElement>('[data-profile-card-qr] button, [data-profile-card-qr]'));
    expect(host.querySelector('[data-profile-card-qr] [data-kit-progress-ring]')).not.toBeNull();
  });

  test('un QR qui ne peut pas s’ouvrir le dit, en erreur, et la rangée revient au repos', async () => {
    const notices: Array<readonly [string, string]> = [];
    const host = await mount(
      <ProfileCardSection language="fr" username="ada" name="Ada" onSend={noop} onCopied={(message, tone) => notices.push([message, tone])} prepareCode={() => Promise.reject(new Error('chunk'))} />,
    );
    await click(host.querySelector<HTMLElement>('[data-profile-card-qr] button, [data-profile-card-qr]'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(notices).toEqual([['Le QR n’a pas pu s’ouvrir', 'error']]);
    expect(host.querySelector('[data-profile-card-qr] [data-kit-progress-ring]')).toBeNull();
  });
});
