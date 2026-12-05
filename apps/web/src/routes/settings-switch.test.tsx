import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { AppPreferences } from '@/lib/api/app-preferences';
import { loadPublisherPageCatalog } from '@/lib/i18n-publisher-page-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PublisherPageSectionView } from './settings-publisher-page';
import { PrivacySection, type BooleanPreference, type PreferencesView } from './settings-sections';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadPublisherPageCatalog('fr');
});

afterEach(() => {
  unmountAll();
  installHapticsDriver(null);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const preferences: AppPreferences = {
  theme: 'auto',
  pushEnabled: true,
  soundEnabled: true,
  showOnlineStatus: true,
  showLastSeen: false,
  showReadReceipts: true,
  showTypingIndicator: true,
  hideProfileFromSearch: false,
  acceptCallsFromNonContacts: true,
  notifyContactsOnReturn: true,
  contactActivityEnabled: true,
  bringEnabled: true,
  bloodProximityEnabled: true,
  voicemailEnabled: true,
  togetherEnabled: true,
  talkieEnabled: true,
  gameEnabled: true,
  gamePhotoEnabled: true,
  saveMediaToGallery: false,
};

const ready: PreferencesView = { kind: 'ready', preferences };

const recordCues = () => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

describe('une bascule des réglages répond au doigt', () => {
  test('une bascule de confidentialité se retourne, avec une haptique légère et le retour d’appui', async () => {
    const cues = recordCues();
    const toggled: Array<readonly [BooleanPreference, boolean]> = [];
    const host = await mount(<PrivacySection language="fr" view={ready} disabled={false} onToggle={(key, value) => toggled.push([key, value])} onRetry={() => undefined} />);
    const lastSeen = host.querySelector<HTMLButtonElement>('[data-setting="showLastSeen"]');
    expect(lastSeen?.className).toContain('btn-press');
    await click(lastSeen);
    expect(toggled).toEqual([['showLastSeen', true]]);
    expect(cues).toEqual(['light']);
  });

  test('désactivée, elle ne vibre pas et ne bascule rien', async () => {
    const cues = recordCues();
    const toggled: unknown[] = [];
    const host = await mount(<PrivacySection language="fr" view={ready} disabled onToggle={(key) => toggled.push(key)} onRetry={() => undefined} />);
    await click(host.querySelector<HTMLButtonElement>('[data-setting="showLastSeen"]'));
    expect(toggled).toEqual([]);
    expect(cues).toEqual([]);
  });

  test('la page éditeur parle le même geste : retour d’appui et haptique, plus d’opacité au toucher', async () => {
    const cues = recordCues();
    const shown: boolean[] = [];
    const host = await mount(
      <PublisherPageSectionView language="fr" view={{ kind: 'ready', displayName: 'Studio', showOwnerProfile: false }} disabled={false} onToggle={(show) => shown.push(show)} />,
    );
    const toggle = host.querySelector<HTMLButtonElement>('[data-setting="publisher-show-owner"]');
    expect(toggle?.className).toContain('btn-press');
    expect(toggle?.className).not.toContain('active:opacity-80');
    await click(toggle);
    expect(shown).toEqual([true]);
    expect(cues).toEqual(['light']);
  });
});
