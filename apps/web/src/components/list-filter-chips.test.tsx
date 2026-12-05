import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { useState } from 'react';

import { FILTER_HUES, NEUTRAL_SELECTION, toggleFilter, type ListSelection } from '@/lib/lens/filters';
import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ListFilterChips } from './list-filter-chips';

/**
 * LES PUCES DE LA LISTE : QUATRE AU REPOS, LE RARE DERRIÈRE « PLUS » (épure #18361, règle 6).
 * Tous, Non lus, Personnel, Privée restent à l'écran ; Ouvertes, Globales, Channels, Favoris, Épinglés et Archivées
 * se rangent derrière « Plus » — et restent atteignables, et visibles dès que l'une d'elles est posée.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, click, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadRowMenuCatalog('fr');
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

function Host({ initial = NEUTRAL_SELECTION }: { readonly initial?: ListSelection }) {
  const [selection, setSelection] = useState<ListSelection>(initial);
  return <ListFilterChips selection={selection} language="fr" onToggle={(filter) => setSelection((current) => toggleFilter(filter, current))} />;
}

const shown = (host: ParentNode) => [...host.querySelectorAll('[data-list-filter]')].map((node) => node.getAttribute('data-list-filter'));
const more = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-list-filters-more]');

describe('les puces au repos', () => {
  test('quatre puces et « Plus » : les six autres ne sont pas à l’écran', async () => {
    const host = await mount(<Host />);
    expect(shown(host)).toEqual(['all', 'unread', 'personal', 'private']);
    expect(more(host)?.textContent).toBe('Plus');
    expect(more(host)?.getAttribute('aria-expanded')).toBe('false');
  });

  test('« Plus » ouvre les six autres, dans l’ordre des puces, et se referme', async () => {
    const host = await mount(<Host />);
    await click(more(host));
    expect(shown(host)).toEqual(['all', 'unread', 'personal', 'private', 'open', 'global', 'channels', 'favorites', 'pinned', 'archived']);
    expect(more(host)?.getAttribute('aria-expanded')).toBe('true');
    await click(more(host));
    expect(shown(host)).toEqual(['all', 'unread', 'personal', 'private']);
  });

  test('une puce rangée se pose depuis « Plus » et reste visible tant qu’elle est posée', async () => {
    const host = await mount(<Host />);
    await click(more(host));
    await click(host.querySelector('[data-list-filter="archived"]'));
    expect(host.querySelector('[data-list-filter="archived"]')?.getAttribute('aria-pressed')).toBe('true');
    await click(more(host));
    expect(shown(host)).toEqual(['all', 'unread', 'personal', 'private', 'archived']);
    expect(more(host)?.getAttribute('aria-expanded')).toBe('false');
  });

  test('« Plus » n’est jamais inerte : avec une puce rangée posée, il replie les autres et les rouvre', async () => {
    const host = await mount(<Host initial={['pinned']} />);
    expect(shown(host)).toEqual(['all', 'unread', 'personal', 'private', 'pinned']);
    await click(more(host));
    expect(shown(host)).toHaveLength(10);
    await click(more(host));
    expect(shown(host)).toEqual(['all', 'unread', 'personal', 'private', 'pinned']);
  });

  test('une sélection rangée au montage (Épinglés) n’est jamais cachée', async () => {
    const host = await mount(<Host initial={['pinned']} />);
    expect(host.querySelector('[data-list-filter="pinned"]')?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('les puces confirment leur bascule (#21704)', () => {
  const chip = (host: ParentNode, filter: string) => host.querySelector<HTMLButtonElement>(`[data-list-filter="${filter}"]`);
  const fill = (button: HTMLButtonElement | null) => button?.querySelector<HTMLElement>('[data-list-chip-fill]') ?? null;

  test('aucune transition de couleur : l’état actif est une couche de fond en opacité', async () => {
    const host = await mount(<Host />);
    expect(chip(host, 'all')?.className).not.toContain('transition-colors');
    expect(fill(chip(host, 'all'))?.style.opacity).toBe('1');
    expect(fill(chip(host, 'unread'))?.style.opacity).toBe('0');
  });

  test('la puce qu’on allume rebondit, celle qu’on éteint ne rebondit pas', async () => {
    const host = await mount(<Host />);
    expect(chip(host, 'all')?.hasAttribute('data-popped')).toBe(false);
    await click(chip(host, 'unread'));
    expect(chip(host, 'unread')?.getAttribute('aria-pressed')).toBe('true');
    expect(chip(host, 'unread')?.hasAttribute('data-popped')).toBe(true);
    await click(chip(host, 'unread'));
    expect(chip(host, 'unread')?.hasAttribute('data-popped')).toBe(false);
  });

  test('les puces que « Plus » révèle entrent en montée décalée, les quatre du repos restent posées', async () => {
    const host = await mount(<Host />);
    await click(more(host));
    expect(chip(host, 'all')?.closest('li')?.classList.contains('list-chip-rise')).toBe(false);
    const revealed = ['open', 'global', 'channels'].map((filter) => chip(host, filter)?.closest('li') ?? null);
    revealed.forEach((item, index) => {
      expect(item?.classList.contains('list-chip-rise')).toBe(true);
      expect(item?.style.getPropertyValue('--list-chip-rank')).toBe(String(index));
    });
  });

  test('chaque puce étend sa cible verticale à 44 px', async () => {
    const host = await mount(<Host />);
    expect(chip(host, 'all')?.classList.contains('list-chip')).toBe(true);
    expect(more(host)?.classList.contains('list-chip')).toBe(true);
  });
});

describe('chaque filtre porte sa teinte, comme iOS (#21704)', () => {
  test('les puces se teintent chacune de leur couleur, Épinglés reprend celle de Favoris', async () => {
    const host = await mount(<Host />);
    await click(more(host));
    const hueOf = (filter: string) => host.querySelector<HTMLElement>(`[data-list-filter="${filter}"]`)?.style.getPropertyValue('--list-chip-hue');
    expect(hueOf('all')).toBe(FILTER_HUES.all);
    expect(hueOf('unread')).toBe(FILTER_HUES.unread);
    expect(hueOf('all')).not.toBe(hueOf('unread'));
    expect(FILTER_HUES.pinned).toBe(FILTER_HUES.favorites);
    expect(new Set(['all', 'unread', 'personal', 'private', 'open', 'global', 'channels', 'favorites', 'archived'].map(hueOf)).size).toBe(9);
  });

  test('au repos la puce est voilée de sa teinte ; posée, son encre reste celle de l’écran', async () => {
    const host = await mount(<Host />);
    const unread = host.querySelector<HTMLElement>('[data-list-filter="unread"]');
    expect(unread?.hasAttribute('data-list-chip-hued')).toBe(true);
    expect(more(host)?.hasAttribute('data-list-chip-hued')).toBe(false);
    await click(unread);
    expect(host.querySelector<HTMLElement>('[data-list-filter="unread"]')?.style.color).toBe('var(--color-ios-ink)');
  });
});
