import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { AppPreferences } from '@/lib/api/app-preferences';
import { loadPublisherPageCatalog } from '@/lib/i18n-publisher-page-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { pressEffectOf } from '@/test-support/style-effects';

import { PublisherPageSectionView } from './settings-publisher-page';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';

import { SwitchAccountButton } from './settings-accounts';
import { CircleNotifySectionView } from './settings-circle-notify';
import { DeleteAccountButton, LogoutButton, PrivacySection, ProfileCard, type BooleanPreference, type PreferencesView } from './settings-sections';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadPublisherPageCatalog('fr'), loadCircleNotifyCatalog('fr')]);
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
  attachCityToPublications: true,
  contactActivityEnabled: true,
  bringEnabled: true,
  bloodProximityEnabled: true,
  voicemailEnabled: true,
  togetherEnabled: true,
  talkieEnabled: true,
  gameEnabled: true,
  gamePhotoEnabled: true,
  newMessageEnabled: true,
  missedCallEnabled: true,
  conversationEnabled: true,
  replyEnabled: true,
  mentionEnabled: true,
  reactionEnabled: true,
  contactRequestEnabled: true,
  groupInviteEnabled: true,
  memberJoinedEnabled: true,
  memberLeftEnabled: true,
  deviceBatteryEnabled: true,
  deviceUnreachableEnabled: true,
  postLikeEnabled: true,
  postCommentEnabled: true,
  postRepostEnabled: true,
  storyReactionEnabled: true,
  commentReplyEnabled: true,
  commentLikeEnabled: true,
  friendContentEnabled: true,
  callsEnabled: true,
  systemEnabled: true,
  showPreview: true,
  showSenderName: true,
  groupNotifications: true,
  saveMediaToGallery: false,
  suggestedRepliesEnabled: true,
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
    expect(pressEffectOf(lastSeen)).toBe('scale');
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
    expect(pressEffectOf(toggle)).toBe('scale');
    await click(toggle);
    expect(shown).toEqual([true]);
    expect(cues).toEqual(['light']);
  });
});

describe('les gestes de session des réglages enfoncent et vibrent', () => {
  test('« Déconnexion » enfonce et vibre ferme : le geste ferme une session', async () => {
    const cues = recordCues();
    const pressed: string[] = [];
    const host = await mount(<LogoutButton language="fr" busy={false} onPress={() => pressed.push('logout')} />);
    const button = host.querySelector<HTMLButtonElement>('[data-settings-logout]');
    expect(pressEffectOf(button)).toBe('scale');
    await click(button);
    expect(pressed).toEqual(['logout']);
    expect(cues).toEqual(['rigid']);
  });

  test('« Supprimer le compte » enfonce et vibre ferme', async () => {
    const cues = recordCues();
    const host = await mount(<DeleteAccountButton language="fr" />);
    const link = host.querySelector<HTMLAnchorElement>('[data-settings-account-deletion]');
    expect(pressEffectOf(link)).toBe('scale');
    link?.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await click(link);
    expect(cues).toEqual(['rigid']);
  });

  test('« Changer de compte » enfonce et vibre léger : rien n’est perdu', async () => {
    const cues = recordCues();
    const pressed: string[] = [];
    const host = await mount(<SwitchAccountButton language="fr" onPress={() => pressed.push('switch')} />);
    const button = host.querySelector<HTMLButtonElement>('[data-settings-switch-account]');
    expect(pressEffectOf(button)).toBe('scale');
    await click(button);
    expect(pressed).toEqual(['switch']);
    expect(cues).toEqual(['light']);
  });

  test('une rangée qui pousse un écran, et la carte Profil, enfoncent et vibrent léger dès le toucher', async () => {
    const cues = recordCues();
    const host = await mount(
      <>
        <ProfileCard language="fr" user={{ username: 'ana', displayName: 'Ana', avatar: null }} />
        <PrivacySection language="fr" view={{ kind: 'loading' }} disabled={false} onToggle={() => undefined} onRetry={() => undefined} />
      </>,
    );
    for (const selector of ['[data-settings-profile]', '[data-settings-privacy-e2ee-devices]']) {
      const link = host.querySelector<HTMLAnchorElement>(selector);
      expect(pressEffectOf(link)).toBe('scale');
      link?.addEventListener('click', (event) => event.preventDefault(), { once: true });
      await click(link);
    }
    expect(cues).toEqual(['light', 'light']);
  });

  test('« Réessayer » des réglages et de « Qui est prévenu » enfonce et vibre léger', async () => {
    const cues = recordCues();
    const retries: string[] = [];
    const host = await mount(
      <>
        <PrivacySection language="fr" view={{ kind: 'error' }} disabled={false} onToggle={() => undefined} onRetry={() => retries.push('reglages')} />
        <CircleNotifySectionView language="fr" view={{ kind: 'error' }} disabled={false} onChoose={() => undefined} onRetry={() => retries.push('cercles')} />
      </>,
    );
    for (const selector of ['[data-settings-retry]', '[data-circle-retry]']) {
      const retry = host.querySelector<HTMLButtonElement>(selector);
      expect(pressEffectOf(retry)).toBe('scale');
      await click(retry);
    }
    expect(retries).toEqual(['reglages', 'cercles']);
    expect(cues).toEqual(['light', 'light']);
  });
});
