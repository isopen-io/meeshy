import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { ReactNode } from 'react';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { SettingsBlockId } from '@/lib/settings/strata';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SettingsStrata } from './settings-strata';

/**
 * LES RÉGLAGES EN DEUX STRATES, MONTÉS (#18593, iso #18589) — la vie de Meeshy
 * en haut, UN pli « Annexes » replié qui se déplie d'un toucher, la session puis
 * la suppression du compte en pied.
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

const IDS: readonly SettingsBlockId[] = ['account', 'notifications', 'agent', 'appearance', 'messages', 'voice', 'media', 'interfaceFeatures', 'dataStorage', 'about', 'session', 'deleteAccount'];

const blocks = Object.fromEntries(IDS.map((id) => [id, <p data-block={id}>{id}</p>])) as Record<SettingsBlockId, ReactNode>;

const shown = (host: HTMLElement): readonly string[] => [...host.querySelectorAll('[data-block]')].map((node) => node.getAttribute('data-block') ?? '');

const fold = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[data-settings-annex]');

describe('les strates', () => {
  test('replié : la vie, le pli, puis le pied — aucune annexe montée', async () => {
    const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded={false} />);
    expect(shown(host)).toEqual(['account', 'notifications', 'agent', 'appearance', 'messages', 'voice', 'media', 'session', 'deleteAccount']);
    expect(fold(host)?.getAttribute('aria-expanded')).toBe('false');
    const order = [...host.querySelectorAll('[data-block], button[data-settings-annex]')].map((node) => node.getAttribute('data-block') ?? 'fold');
    expect(order.indexOf('fold')).toBe(order.indexOf('media') + 1);
  });

  test('le pli nomme ce qu’il contient sans qu’on le déplie', async () => {
    const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded={false} />);
    expect(fold(host)?.textContent).toContain('Annexes');
    expect(fold(host)?.textContent).toContain("Fonctions de l'interface · Données et stockage · À propos");
  });

  test('un toucher le déplie à sa place, entre la vie et le pied ; un second le replie', async () => {
    const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded={false} />);
    await click(fold(host));
    expect(fold(host)?.getAttribute('aria-expanded')).toBe('true');
    expect(shown(host)).toEqual(IDS);
    const region = host.querySelector(`#${fold(host)?.getAttribute('aria-controls') ?? 'absent'}`);
    expect(region?.querySelector('[data-block="about"]')).not.toBeNull();
    await click(fold(host));
    expect(fold(host)?.getAttribute('aria-expanded')).toBe('false');
    expect(region?.querySelector('[data-layer-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    expect(shown(host)).not.toContain('about');
  });

  test('le pli s’ouvre en mouvement : les annexes entrent en fondu, la flèche tourne sur le ressort, le doigt sent le geste', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    try {
      const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded={false} />);
      const caret = () => fold(host)?.querySelector('.settings-caret');
      expect(caret()?.hasAttribute('data-open')).toBe(false);
      await click(fold(host));
      expect(cues).toEqual(['light']);
      expect(caret()?.hasAttribute('data-open')).toBe(true);
      expect(caret()?.getAttribute('style') ?? '').not.toContain('transform');
      const region = host.querySelector(`#${fold(host)?.getAttribute('aria-controls') ?? 'absent'}`);
      expect(region?.querySelector('[data-layer-motion]')?.hasAttribute('data-leaving')).toBe(false);
    } finally {
      installHapticsDriver(null);
    }
  });

  test('désigné vers une annexe, il s’ouvre déplié', async () => {
    const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded />);
    expect(shown(host)).toContain('interfaceFeatures');
  });

  test('un bloc absent (aucune session) ne laisse aucune trace', async () => {
    const host = await mount(<SettingsStrata language="fr" blocks={{ ...blocks, session: null }} initiallyUnfolded={false} />);
    expect(shown(host)).toEqual(['account', 'notifications', 'agent', 'appearance', 'messages', 'voice', 'media', 'deleteAccount']);
  });

  /* Repliées, les annexes ne sont pas montées : ce qu'elles chargent à la
     demande (le catalogue de la traduction sur l'appareil) se prépare dès
     l'ouverture, en ligne, sans quoi un pli déplié hors ligne après un
     rechargement perdrait sa bascule locale (#9898). */
  test('repliées, les annexes se préparent dès l’ouverture, dans la langue de l’écran', async () => {
    const asked: string[] = [];
    const prepare = (language: string) => {
      asked.push(language);
      return Promise.resolve();
    };
    const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded={false} prepareAnnex={prepare} />);
    expect(shown(host)).not.toContain('interfaceFeatures');
    expect(asked).toEqual(['fr']);
  });

  test('une préparation qui échoue ne casse pas l’écran', async () => {
    const host = await mount(<SettingsStrata language="fr" blocks={blocks} initiallyUnfolded={false} prepareAnnex={() => Promise.reject(new Error('hors ligne'))} />);
    expect(fold(host)).not.toBeNull();
  });
});
