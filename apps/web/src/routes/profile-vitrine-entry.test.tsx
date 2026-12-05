import { beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { VitrineEntry } from './profile-vitrine-entry';

const { mount, act } = kitMount();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

describe('« Voir comme… » : le doigt posé prépare la feuille', () => {
  test('l’appui prépare, le toucher ouvre', () => {
    const calls: string[] = [];
    const root = mount(<VitrineEntry language="fr" onOpen={() => calls.push('open')} onPrepare={() => calls.push('prepare')} />);
    const entry = root.querySelector<HTMLButtonElement>('[data-profile-vitrine-entry]');
    act(() => {
      entry?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    act(() => entry?.click());
    expect(calls).toEqual(['prepare', 'open']);
  });
});
