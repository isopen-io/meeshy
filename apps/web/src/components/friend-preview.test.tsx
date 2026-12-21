import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PersonSummary } from '@/lib/api/friend-requests';
import { clearBatteryState, receiveBatteryState } from '@/lib/battery/battery-live';
import { appQueryClient } from '@/lib/api/query-client';
import { loadBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { FriendPreview } from './friend-preview';

const { mount, act } = kitMount();

const LINA: PersonSummary = { id: 'u-lina', username: 'lina.haddad', displayName: 'Lina Haddad', avatar: null };
const NOW = new Date('2026-12-06T12:00:00.000Z');
const noop = (): void => undefined;

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadMyFriendsCatalog('fr'), loadCirclesCatalog('fr'), loadBatteryCatalog('fr')]);
});

afterEach(() => clearBatteryState(appQueryClient, LINA.id));

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const preview = async (): Promise<HTMLElement> => {
  mount(
    <FriendPreview
      language="fr"
      person={LINA}
      level="CLOSE"
      presence="online"
      now={NOW}
      today="2026-12-06"
      engagement={undefined}
      mood={undefined}
      restoreFocusTo={null}
      onClose={noop}
      onWrite={noop}
      onRename={noop}
      onBlock={noop}
      announce={noop}
    />,
  );
  await settle();
  const sheet = document.querySelector<HTMLElement>('[data-friend-preview="u-lina"]');
  if (sheet === null) throw new Error('aperçu absent');
  return sheet;
};

describe('l’aperçu d’un ami montre chaque signal une seule fois (#24048)', () => {
  test('la batterie servie se lit sur l’avatar : aucune pastille ne la redit', async () => {
    receiveBatteryState(appQueryClient, { userId: LINA.id, phase: 'low', level: 18, charging: false, lowPower: false, measuredAt: new Date().toISOString() }, Date.now());
    const sheet = await preview();
    expect(sheet.querySelector('[data-avatar-battery]')).not.toBeNull();
    expect(sheet.querySelector('[data-friend-preview-pill="battery"]')).toBeNull();
    expect(sheet.textContent).not.toMatch(/18\s?%/);
    expect(sheet.querySelector('[role="group"]')?.getAttribute('aria-label')).toMatch(/18\s?%/);
  });

  test('le cercle est porté par l’avatar : la rangée « Voir notre cercle » ne l’écrit pas à côté', async () => {
    const sheet = await preview();
    const row = sheet.querySelector('[data-friend-menu-item="circle"]');
    expect(row?.textContent).toBe('Voir notre cercle');
    expect(sheet.querySelector('[role="group"]')?.getAttribute('aria-label')).toContain('cercle Proche');
  });
});
