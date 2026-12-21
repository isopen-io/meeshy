import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { ENGAGEMENT_ACHIEVEMENT_KEYS } from '@meeshy/shared/types/engagement';
import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';

import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import type { PhotoEnv } from '@/lib/game-photo/env';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GameDetailHost } from '@/components/game-detail-sheet';
import { succesDetail } from '@/lib/view/game-detail';

import { SuccesBody } from './progression-succes';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression/succes' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 15)));
const afterExit = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 30)));
const progress = resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE);

const env = {
  notebook: { defer: async () => true, keep: async () => true, list: async () => [], remove: async () => true },
  referral: async () => 'https://meeshy.me/signup/affiliate/aff_abc',
  now: () => new Date('2026-10-05T10:00:00.000Z'),
  playOptions: { reducedMotion: false, haptics: false, schedule: (run: () => void) => (run(), () => undefined) },
} as unknown as PhotoEnv;

/**
 * LA RÉVÉLATION D'UN SUCCÈS SE PHOTOGRAPHIE (#7742) — conception XII.3 : « toute
 * image partagée depuis un moment photo ou une révélation de succès porte le
 * lien de parrainage ». Un succès obtenu propose la MÊME carte ; un succès
 * verrouillé n'a rien à immortaliser.
 */
describe('les succès proposent la carte', () => {
  const unlocked = progress.achievements.filter((a) => a.unlocked);
  const locked = progress.achievements.filter((a) => !a.unlocked);

  const rowOf = (host: HTMLElement, key: string): HTMLElement | null =>
    [...host.querySelectorAll<HTMLElement>('li')].find((row) => row.textContent?.includes(succesDetail(progress.achievements.find((a) => a.key === key) ?? progress.achievements[0]!).name))?.querySelector<HTMLElement>('button') ?? null;
  const tree = () => (
    <>
      <SuccesBody progress={progress} env={env} />
      <GameDetailHost progress={progress} />
    </>
  );

  test('la liste ne porte AUCUN bouton photo : un geste par ligne (#25400)', async () => {
    const host = await mount(tree());
    await settle();
    expect(host.querySelectorAll('[data-achievement-photo]')).toHaveLength(0);
    expect(ENGAGEMENT_ACHIEVEMENT_KEYS.length).toBe(progress.achievements.length);
  });

  test('la fiche d’un succès obtenu propose la photo ; celle d’un succès verrouillé, non', async () => {
    const first = unlocked[0];
    const closed = locked[0];
    if (first === undefined || closed === undefined) throw new Error('un succès obtenu et un verrouillé attendus');
    const host = await mount(tree());
    await settle();
    await click(rowOf(host, first.key));
    expect(document.querySelector('dialog[data-game-detail] [data-detail-action]')).not.toBeNull();
    await click(document.querySelector('dialog[data-game-detail] button[data-sheet-close]'));
    await settle();
    await click(rowOf(host, closed.key));
    expect(document.querySelector('dialog[data-game-detail]')).not.toBeNull();
    expect(document.querySelector('dialog[data-game-detail] [data-detail-action]')).toBeNull();
  });

  test('toucher la photo dans la fiche ouvre le déroulé sur ce succès, et le fermer le rend', async () => {
    const first = unlocked[0];
    if (first === undefined) throw new Error('un succès obtenu attendu');
    const host = await mount(tree());
    await settle();
    await click(rowOf(host, first.key));
    await click(document.querySelector('dialog[data-game-detail] [data-detail-action]'));
    await settle();
    expect(document.querySelector('dialog[data-game-detail]')).toBeNull();
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Haut fait accompli');
    await click(host.querySelector('[data-photo-close]'));
    await afterExit();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
});

/**
 * LA RARETÉ D'UN SUCCÈS (#9390) — un liseré par rareté, une règle de vie privée :
 * sous 20 titulaires ou 1 000 comptes, aucun liseré, « rareté en cours de mesure ».
 */
describe('la rareté sur les succès', () => {
  const key = progress.achievements[0]?.key ?? 'x';

  test('une rareté mesurée assez large : le liseré, le nom, la part des comptes', async () => {
    const host = await mount(<SuccesBody progress={progress} env={env} rarities={{ [key]: { rarity: 'epic', holders: 60, population: 1500 } }} />);
    await settle();
    const row = host.querySelector('[data-game-rim="epic"]');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('Épique');
    expect(row?.textContent).toContain('4 % des comptes');
  });

  test('sous le seuil de titulaires : AUCUN liseré, la rareté se dit en cours de mesure', async () => {
    const host = await mount(<SuccesBody progress={progress} env={env} rarities={{ [key]: { rarity: 'mythic', holders: 2, population: 5000 } }} />);
    await settle();
    expect(host.querySelector('[data-game-rim]')).toBeNull();
    expect(host.textContent).toContain('Rareté en cours de mesure');
    expect(host.textContent).not.toContain('Mythique');
  });

  test('un serveur qui ne sert pas la rareté : l’écran d’avant, intact', async () => {
    const host = await mount(<SuccesBody progress={progress} env={env} />);
    await settle();
    expect(host.querySelector('[data-game-rim]')).toBeNull();
    expect(host.querySelector('[data-game-rarity]')).toBeNull();
  });

  test('le nom de la rareté est lu en toutes lettres, la couleur n’est jamais la seule information', async () => {
    const host = await mount(<SuccesBody progress={progress} env={env} rarities={{ [key]: { rarity: 'legendary', holders: 25, population: 5000 } }} />);
    await settle();
    expect(host.querySelector('[data-game-rarity="legendary"]')?.getAttribute('aria-label')).toContain('Légendaire');
  });
});
