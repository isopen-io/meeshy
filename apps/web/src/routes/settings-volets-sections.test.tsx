import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, type ReactElement } from 'react';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';

import type { AppPreferences } from '@/lib/api/app-preferences';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { ApiResult } from '@/lib/api/http';

import { useEmailNotificationsToggle } from './settings-email-toggle';
import { MediaSection, NotificationsSection, PrivacySection, SettingsOfflineNotice, type PreferencesView } from './settings-sections';
import { MEDIA_PANEL, NOTIFICATIONS_PANEL_SETTINGS, PRIVACY_PANEL_SETTINGS, VOICE_PANEL, settingsPanelIn } from '@/lib/settings/panels';
import { loadVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import { VoiceEntrySection } from './settings-voice';
import { MediaDownloadSection } from './settings-media-download';
import { QueryClient } from '@tanstack/react-query';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCircleNotifyCatalog('fr'), loadInterfaceCatalog('fr'), loadInterfaceCatalog('en')]);
});

afterEach(() => unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const preferences: AppPreferences = {
  theme: 'auto',
  pushEnabled: true,
  soundEnabled: true,
  showOnlineStatus: true,
  showLastSeen: true,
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

const dom = (element: ReactElement): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};

const sectionTitleOf = (host: HTMLElement, selector: string): string | undefined =>
  host.querySelector(selector)?.closest('section')?.querySelector('h2')?.textContent ?? undefined;

const settingsIn = (section: Element | null | undefined): Array<string | null> =>
  [...(section?.querySelectorAll('[data-setting]') ?? [])].map((node) => node.getAttribute('data-setting'));

const noop = () => undefined;

describe('le volet Notifications range ses bascules comme iOS', () => {
  const email = { checked: true, disabled: false, onToggle: noop };

  test('Général, Messages, Conversations, Contacts et groupes, Fil social : les réceptions d’iOS, dans son ordre', () => {
    const host = dom(<NotificationsSection language="fr" view={ready} email={email} disabled={false} onToggle={noop} onRetry={noop} />);
    const sections = [...host.querySelectorAll('section')];
    expect(sections.map((section) => section.querySelector('h2')?.textContent)).toEqual(['GÉNÉRAL', 'MESSAGES', 'CONVERSATIONS', 'CONTACTS ET GROUPES', 'FIL SOCIAL', 'AFFICHAGE']);
    expect(settingsIn(sections[0])).toEqual(['pushEnabled', 'emailEnabled', 'soundEnabled']);
    expect(settingsIn(sections[1])).toEqual(['newMessageEnabled', 'callsEnabled', 'missedCallEnabled', 'bringEnabled', 'voicemailEnabled', 'togetherEnabled', 'talkieEnabled', 'systemEnabled']);
    expect(settingsIn(sections[2])).toEqual(['conversationEnabled', 'replyEnabled', 'mentionEnabled', 'reactionEnabled']);
    expect(settingsIn(sections[3])).toEqual([
      'contactRequestEnabled',
      'contactActivityEnabled',
      'bloodProximityEnabled',
      'deviceBatteryEnabled',
      'deviceUnreachableEnabled',
      'groupInviteEnabled',
      'memberJoinedEnabled',
      'memberLeftEnabled',
    ]);
    expect(settingsIn(sections[4])).toEqual(['postLikeEnabled', 'postCommentEnabled', 'postRepostEnabled', 'storyReactionEnabled', 'commentReplyEnabled', 'commentLikeEnabled', 'friendContentEnabled']);
  });

  test('les réceptions par type se nomment en un mot, sans légende, à l’état servi', () => {
    const host = dom(<NotificationsSection language="fr" view={{ kind: 'ready', preferences: { ...preferences, reactionEnabled: false } }} email={email} disabled={false} onToggle={noop} onRetry={noop} />);
    const reactions = host.querySelector('[data-setting="reactionEnabled"]');
    expect(reactions?.getAttribute('aria-label')).toBe('Réactions');
    expect(reactions?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-setting="mentionEnabled"]')?.getAttribute('aria-label')).toBe('Mentions');
    expect(reactions?.hasAttribute('aria-describedby') && reactions.getAttribute('aria-describedby') !== '').toBe(false);
    expect(host.querySelector('[data-setting="newMessageEnabled"]')?.closest('div')?.querySelector('[data-row-caption]')).toBeNull();
  });

  test('chaque section a son identifiant propre', () => {
    const host = dom(<NotificationsSection language="fr" view={ready} email={email} disabled={false} onToggle={noop} onRetry={noop} />);
    expect([...host.querySelectorAll('h2')].map((title) => title.id)).toEqual([
      'settings-notifications',
      'settings-notifications-messages',
      'settings-notifications-conversations',
      'settings-notifications-contacts',
      'settings-notifications-feed',
      'settings-notifications-display',
    ]);
  });

  test('couper les réactions part par l’édition des réglages, sous sa clé', async () => {
    const toggled: Array<readonly [string, boolean]> = [];
    const host = await mount(<NotificationsSection language="fr" view={ready} disabled={false} onToggle={(key, value) => toggled.push([key, value])} onRetry={noop} />);
    await click(host.querySelector('[data-setting="reactionEnabled"]'));
    expect(toggled).toEqual([['reactionEnabled', false]]);
  });

  test('l’adresse d’une réception par type ouvre le volet Notifications', () => {
    for (const key of ['reactionEnabled', 'mentionEnabled', 'friendContentEnabled']) expect(settingsPanelIn(`?reglage=${key}`)).toBe('notifications');
  });

  test('l’e-mail est une bascule en place, plus un lien vers une autre page', () => {
    const host = dom(<NotificationsSection language="fr" view={ready} email={email} disabled={false} onToggle={noop} onRetry={noop} />);
    const toggle = host.querySelector('[data-setting="emailEnabled"]');
    expect(toggle?.getAttribute('role')).toBe('switch');
    expect(toggle?.getAttribute('aria-label')).toBe('E-mail');
    expect(host.querySelector('a[href="/settings/notifications"]')).toBeNull();
  });

  test('l’adresse d’un réglage e-mail ouvre le volet Notifications', () => {
    expect(NOTIFICATIONS_PANEL_SETTINGS).toContain('emailEnabled');
  });
});

describe('le volet Confidentialité range ses bascules comme iOS', () => {
  test('« Annoncer mon retour » suit « Statut en ligne », et les appels ont leur section', () => {
    const host = dom(<PrivacySection language="fr" view={ready} disabled={false} onToggle={noop} onRetry={noop} />);
    const sections = [...host.querySelectorAll('section')];
    expect(settingsIn(sections[0]).slice(0, 2)).toEqual(['showOnlineStatus', 'notifyContactsOnReturn']);
    expect(sectionTitleOf(host, '[data-setting="acceptCallsFromNonContacts"]')).toBe('APPELS');
    expect(settingsIn(sections[0])).not.toContain('acceptCallsFromNonContacts');
  });

  test('le chiffrement mène à « Mes appareils chiffrés »', () => {
    const host = dom(<PrivacySection language="fr" view={ready} disabled={false} onToggle={noop} onRetry={noop} />);
    const link = host.querySelector('[data-settings-privacy-e2ee-devices]');
    expect(link?.getAttribute('href')).toBe('/settings?volet=appareils-chiffres');
    expect(link?.textContent).toBe('Mes appareils chiffrés');
    expect(sectionTitleOf(host, '[data-settings-privacy-e2ee-devices]')).toBe('CHIFFREMENT');
  });

  test('l’enregistrement des médias a quitté la Confidentialité', () => {
    const host = dom(<PrivacySection language="fr" view={ready} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(host.querySelector('[data-setting="saveMediaToGallery"]')).toBeNull();
    expect(PRIVACY_PANEL_SETTINGS).not.toContain('saveMediaToGallery');
    expect(PRIVACY_PANEL_SETTINGS.slice(0, 2)).toEqual(['showOnlineStatus', 'notifyContactsOnReturn']);
  });
});

type Pending = { resolve: (result: ApiResult<boolean>) => void };

function EmailProbe({ deps }: { readonly deps: Parameters<typeof useEmailNotificationsToggle>[0] }) {
  const email = useEmailNotificationsToggle(deps);
  return (
    <NotificationsSection
      language="fr"
      view={ready}
      email={email}
      disabled={false}
      onToggle={noop}
      onRetry={noop}
    />
  );
}

const settle = async () => {
  for (let round = 0; round < 5; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('la bascule de l’e-mail est optimiste', () => {
  test('le toucher retourne la bascule tout de suite, et un refus la rend', async () => {
    const saves: Pending[] = [];
    const refused: string[] = [];
    const deps = {
      queryClient: new QueryClient(),
      online: true,
      load: async (): Promise<ApiResult<boolean>> => ({ ok: true, data: true }),
      save: () => new Promise<ApiResult<boolean>>((resolve) => saves.push({ resolve })),
      onRefused: () => refused.push('refused'),
    };
    const host = await mount(<EmailProbe deps={deps} />);
    await settle();
    const toggle = () => host.querySelector<HTMLElement>('[data-setting="emailEnabled"]');
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    await click(toggle());
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    saves[0]?.resolve({ ok: false, status: 500, error: 'refus' });
    await settle();
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    expect(refused).toEqual(['refused']);
  });

  test('hors ligne, la bascule est grisée', async () => {
    const deps = {
      queryClient: new QueryClient(),
      online: false,
      load: async (): Promise<ApiResult<boolean>> => ({ ok: true, data: false }),
      save: async (): Promise<ApiResult<boolean>> => ({ ok: true, data: true }),
      onRefused: noop,
    };
    const host = await mount(<EmailProbe deps={deps} />);
    await settle();
    expect(host.querySelector<HTMLButtonElement>('[data-setting="emailEnabled"]')?.disabled).toBe(true);
  });
});

describe('les médias tiennent en une rangée sur l’accueil, le téléchargement auto vit dans son volet (iso iOS)', () => {
  test('l’accueil : « Téléchargement auto », une rangée vers le volet des médias, sans sélecteur ni bascule', () => {
    const host = dom(<MediaSection language="fr" />);
    expect([...host.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['Téléchargement auto', '/settings?volet=medias']]);
    expect(host.querySelector('select')).toBeNull();
    expect(host.querySelector('[role="switch"]')).toBeNull();
  });

  test('le volet : les politiques d’images et de vidéos, puis la galerie, sans redire le titre de l’en-tête', () => {
    const host = dom(<MediaDownloadSection language="fr" gallery={{ checked: true, disabled: false, onToggle: noop }} />);
    expect([...host.querySelectorAll('select')].map((select) => select.getAttribute('data-media-download'))).toEqual(['image', 'video']);
    const toggle = host.querySelector('[data-settings-media-download] [data-setting="saveMediaToGallery"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('h2')).toBeNull();
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe('Médias');
  });

  test('la galerie dit, derrière son (i), qu’un média éphémère, flouté ou à vue unique n’y entre jamais', async () => {
    const host = await mount(<MediaDownloadSection language="fr" gallery={{ checked: false, disabled: false, onToggle: noop }} />);
    const button = [...host.querySelectorAll('button')].find((candidate) => candidate.getAttribute('aria-label') === 'Quels médias sont enregistrés ?');
    expect(host.querySelector(`[id="${button?.getAttribute('aria-controls') ?? 'absent'}"]`)?.textContent).toContain('Jamais un média éphémère, flouté ou à vue unique.');
    const toggle = host.querySelector('[data-setting="saveMediaToGallery"]');
    expect(toggle?.getAttribute('aria-describedby')).toBe(button?.getAttribute('aria-controls'));
  });

  test('l’adresse de la galerie ouvre le volet des médias', () => {
    expect(settingsPanelIn('?reglage=saveMediaToGallery')).toBe(MEDIA_PANEL);
    expect(settingsPanelIn('?volet=medias')).toBe(MEDIA_PANEL);
  });
});

describe('hors ligne, la carte des réglages ne redit pas la pastille', () => {
  test('elle ne dit que la conséquence', () => {
    for (const [language, offline] of [
      ['fr', 'Hors ligne'],
      ['en', 'Offline'],
    ] as const) {
      const text = dom(<SettingsOfflineNotice language={language} online={false} />).querySelector('[data-settings-offline]')?.textContent ?? '';
      expect(text).not.toBe('');
      expect(text).not.toContain(offline);
    }
  });

  test('en ligne, la carte sort en fondu puis disparaît ; d’emblée en ligne, elle n’existe pas', async () => {
    expect(dom(<SettingsOfflineNotice language="fr" online />).querySelector('[data-settings-offline]')).toBeNull();
    const Host = ({ online }: { readonly online: boolean }) => <SettingsOfflineNotice language="fr" online={online} />;
    const host = await mount(<Host online={false} />);
    const layer = host.querySelector('[data-settings-offline]')?.closest<HTMLElement>('[data-layer-motion]');
    expect(layer?.hasAttribute('data-leaving')).toBe(false);
    expect([layer?.style.getPropertyValue('--layer-scale'), layer?.style.getPropertyValue('--layer-shift')]).toEqual(['1', '0 0']);
    await rerender(host, <Host online />);
    expect(host.querySelector('[data-settings-offline]')?.closest('[data-layer-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40)));
    expect(host.querySelector('[data-settings-offline]')).toBeNull();
  });
});

describe('la voix tient en une rangée sur l’accueil, comme sur iOS', () => {
  test('une seule rangée vers le volet Voix, aucune bascule', async () => {
    await loadVoiceRightsCatalog('fr');
    const host = dom(<VoiceEntrySection language="fr" />);
    const links = [...host.querySelectorAll('a')];
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['Gérer', '/settings?volet=voix']]);
    expect(host.querySelector('[role="switch"]')).toBeNull();
  });

  test('le titre dit « Voix », la phrase dit la voix gardée, la rangée nomme le geste : rien n’est dit deux fois', async () => {
    await loadVoiceRightsCatalog('fr');
    const host = dom(<VoiceEntrySection language="fr" />);
    expect(host.querySelector('h2')?.textContent).toBe('VOIX');
    expect(host.textContent).toContain('Gardez votre voix dans vos messages traduits.');
    expect(host.textContent?.match(/voix/gi)?.length).toBe(2);
  });

  test('l’adresse d’un droit de la voix ouvre son volet', () => {
    expect(settingsPanelIn('?reglage=voice-cloning')).toBe(VOICE_PANEL);
    expect(settingsPanelIn('?volet=voix')).toBe(VOICE_PANEL);
  });
});
