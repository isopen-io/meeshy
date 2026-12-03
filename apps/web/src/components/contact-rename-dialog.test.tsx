import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ContactRenameDialog } from './contact-rename-dialog';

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

const mount = async (shownName: string, profileName: string | null) => {
  const saved: (string | null)[] = [];
  const cancelled: number[] = [];
  const host = await mounter.mount(
    <ContactRenameDialog language="fr" shownName={shownName} profileName={profileName} onSave={(name) => saved.push(name)} onCancel={() => cancelled.push(1)} />,
  );
  return { host, saved, cancelled };
};

describe('ContactRenameDialog (#21417)', () => {
  test('le champ est prérempli du nom affiché, le nom de profil en indice, et la règle se lit', async () => {
    const { host } = await mount('Tata Ada', 'Ada Lovelace');
    const dialog = host.querySelector('dialog[data-contact-rename-dialog]');
    const titleId = dialog?.getAttribute('aria-labelledby') ?? '';
    expect(host.querySelector(`[id="${titleId}"]`)?.textContent).toBe('Renommer');
    const input = host.querySelector<HTMLInputElement>('input');
    expect(input?.value).toBe('Tata Ada');
    expect(input?.placeholder).toBe('Ada Lovelace');
    expect(input?.maxLength).toBe(80);
    expect(host.textContent).toContain('Ce nom n’est visible que par toi. Laisse vide pour retrouver son nom de profil.');
  });

  test('un nom saisi part ROGNÉ', async () => {
    const { host, saved } = await mount('Ada Lovelace', 'Ada Lovelace');
    typeInto(host.querySelector('input'), '  Tata Ada  ');
    await mounter.submit(host);
    expect(saved).toEqual(['Tata Ada']);
  });

  test('vide ou blanc part `null`', async () => {
    const { host, saved } = await mount('Tata Ada', 'Ada Lovelace');
    typeInto(host.querySelector('input'), '   ');
    await mounter.submit(host);
    expect(saved).toEqual([null]);
  });

  test('Annuler ne sauve rien', async () => {
    const { host, saved, cancelled } = await mount('Tata Ada', 'Ada Lovelace');
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-contact-rename="cancel"]'));
    expect(saved).toEqual([]);
    expect(cancelled.length).toBeGreaterThan(0);
  });
});
