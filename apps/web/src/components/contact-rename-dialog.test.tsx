import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ContactRenameDialog } from './contact-rename-dialog';

/**
 * RENOMMER QUELQU'UN POUR SOI (#21417) — la règle commune aux trois
 * plateformes : le champ porte le nom personnel (vide s'il n'y en a pas), le
 * nom de profil en indice ; vide rend le nom de profil ; inchangé n'écrit rien.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const mount = async (contactName: string | null) => {
  const saved: (string | null)[] = [];
  const cancelled: number[] = [];
  const host = await mounter.mount(
    <ContactRenameDialog
      language="fr"
      contactName={contactName}
      profileName="Ada Lovelace"
      onSave={(name) => saved.push(name)}
      onCancel={() => cancelled.push(1)}
    />,
  );
  return { host, saved, cancelled };
};

const submit = (host: ParentNode) =>
  act(() => {
    host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

describe('ContactRenameDialog', () => {
  test('le champ porte le nom personnel, le nom de profil en indice', async () => {
    const { host } = await mount('Tata Ada');
    const input = host.querySelector<HTMLInputElement>('input');
    expect(input?.value).toBe('Tata Ada');
    expect(input?.placeholder).toBe('Ada Lovelace');
  });

  test('sans nom personnel le champ s’ouvre VIDE : le nom de profil n’est qu’un indice', async () => {
    const { host } = await mount(null);
    const input = host.querySelector<HTMLInputElement>('input');
    expect(input?.value).toBe('');
    expect(input?.placeholder).toBe('Ada Lovelace');
  });

  test('un nom saisi part ROGNÉ', async () => {
    const { host, saved, cancelled } = await mount(null);
    typeInto(host.querySelector('input'), '  Tata Ada ');
    await submit(host);
    expect(saved).toEqual(['Tata Ada']);
    expect(cancelled).toEqual([]);
  });

  test('vide (ou blanc) rend le nom de profil : `null`', async () => {
    const { host, saved } = await mount('Tata Ada');
    typeInto(host.querySelector('input'), '   ');
    await submit(host);
    expect(saved).toEqual([null]);
  });

  test('valider sans rien changer ferme sans rien écrire, avec ou sans nom personnel', async () => {
    const named = await mount('Tata Ada');
    typeInto(named.host.querySelector('input'), ' Tata Ada ');
    await submit(named.host);
    expect(named.saved).toEqual([]);
    expect(named.cancelled).toEqual([1]);
    mounter.unmountAll();
    const bare = await mount(null);
    await submit(bare.host);
    expect(bare.saved).toEqual([]);
    expect(bare.cancelled).toEqual([1]);
  });

  test('« Annuler » ne sauve rien', async () => {
    const { host, saved } = await mount('Tata Ada');
    act(() => host.querySelector<HTMLButtonElement>('[data-contact-rename="cancel"]')?.click());
    expect(saved).toEqual([]);
  });
});
