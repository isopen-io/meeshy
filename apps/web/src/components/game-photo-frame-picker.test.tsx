import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import type { FrameRef } from '@meeshy/shared/utils/game/glory-frames';

import type { GloryOffer, GloryOfferTile, TilePresence } from '@/lib/game-photo/glory-choice';
import { INITIAL_CHOICE } from '@/lib/game-photo/glory-choice';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GamePhotoFramePicker } from './game-photo-frame-picker';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

const thumb: PackAssetRef = { src: '0123456789abcdef.webp', bytes: 1, sha256: '0'.repeat(64) };
const ref = (frameId: string): FrameRef => ({ pack: 'afrique', frameId });

const tile = (frameId: string, overrides: Partial<GloryOfferTile> = {}): GloryOfferTile => ({
  ref: ref(frameId),
  name: frameId,
  usage: 'Rang Ambassadeur II uniquement',
  thumb,
  poses: ['perches', 'pied'],
  defaultPose: 'perches',
  squareSimple: false,
  message: false,
  ready: true,
  missingBytes: 0,
  ...overrides,
});

const offer: GloryOffer = { tiles: [tile('savane.ambassadeur-2'), tile('royaumes.ambassadeur-2')], preselected: ref('savane.ambassadeur-2') };

const render = (presence: (ref: FrameRef) => TilePresence = () => 'ready') =>
  mount(
    <GamePhotoFramePicker
      offer={offer}
      choice={{ ...INITIAL_CHOICE, frame: ref('savane.ambassadeur-2') }}
      presence={presence}
      onChooseFrame={() => undefined}
      onChoosePose={() => undefined}
      onRetry={() => undefined}
    />,
  );

describe('les tuiles du sélecteur répondent au toucher (#18328)', () => {
  test('chaque tuile de cadre, la carte simple et chaque pose portent PRESS', async () => {
    const host = await render();
    for (const option of host.querySelectorAll<HTMLElement>('[data-photo-frame-option]')) {
      expect(option.className).toContain('game-press');
    }
    expect(host.querySelectorAll('[data-photo-frame-option]').length).toBe(3);
    for (const pose of host.querySelectorAll<HTMLElement>('[data-photo-pose-option]')) {
      expect(pose.className).toContain('game-press');
    }
    expect(host.querySelectorAll('[data-photo-pose-option]').length).toBe(2);
  });

  test('« Réessayer » sur une tuile en échec porte PRESS', async () => {
    const host = await render((frame) => (frame.frameId === 'royaumes.ambassadeur-2' ? 'failed' : 'ready'));
    const retry = host.querySelector<HTMLElement>('[data-photo-frame-retry="royaumes.ambassadeur-2"]');
    expect(retry).not.toBeNull();
    expect(retry?.className).toContain('game-press');
  });
});
