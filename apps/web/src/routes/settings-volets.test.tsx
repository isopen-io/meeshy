import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

import type { AppPreferences } from '@/lib/api/app-preferences';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AccountSection, NotificationsEntrySection, NotificationsSection, SettingsHeaderBar, SettingsPanelFallback, type PreferencesView } from './settings-sections';

/**
 * LES VOLETS DES RÉGLAGES (#21807) — comme `SettingsView` d'iOS, l'accueil ne
 * déroule plus les bascules : Confidentialité et Notifications sont des
 * rangées qui ouvrent leur volet (`?volet=`), et chaque volet a son retour.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all([loadCircleNotifyCatalog('fr'), loadCircleNotifyCatalog('en'), loadInterfaceCatalog('en')]);
});

afterAll(async () => {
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

describe('l’accueil des réglages porte des rangées, pas des bascules', () => {
  test('« Compte » ouvre d’abord la Confidentialité, puis la Sécurité, puis les bloqués — l’ordre d’iOS', () => {
    const host = dom(<AccountSection language="fr" />);
    const rows = [...host.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')]);
    expect(rows).toEqual([
      ['Confidentialité', '/settings?volet=confidentialite'],
      ['Sécurité', '/settings?volet=securite'],
      ['Bloqués', '/discover?onglet=blocked'],
    ]);
    expect(host.querySelector('[role="switch"]')).toBeNull();
  });

  test('« Notifications » est une seule rangée vers son volet', () => {
    const host = dom(<NotificationsEntrySection language="fr" />);
    const links = [...host.querySelectorAll('a')];
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['Notifications', '/settings?volet=notifications']]);
    expect(host.querySelector('[role="switch"]')).toBeNull();
  });
});

describe('le volet Notifications, dans l’ordre d’iOS', () => {
  test('push nommé « Notifications push », puis l’e-mail, puis les sons', () => {
    const email = { checked: true, disabled: false, onToggle: () => undefined };
    const host = dom(<NotificationsSection language="fr" view={ready} email={email} disabled={false} onToggle={() => undefined} onRetry={() => undefined} />);
    const controls = [...host.querySelectorAll('[role="switch"]')].map((node) => node.getAttribute('data-setting'));
    expect(controls.slice(0, 3)).toEqual(['pushEnabled', 'emailEnabled', 'soundEnabled']);
    expect(host.querySelector('[data-setting="pushEnabled"]')?.getAttribute('aria-label')).toBe('Notifications push');
  });

  test('le titre de la section et la bascule ne disent plus deux fois le même mot', () => {
    const host = dom(<NotificationsSection language="en" view={ready} disabled={false} onToggle={() => undefined} onRetry={() => undefined} />);
    expect(host.querySelector('[data-setting="pushEnabled"]')?.getAttribute('aria-label')).toBe('Push notifications');
  });

  test('l’en-tête d’un volet ramène aux réglages et dit son titre', () => {
    const host = dom(<SettingsHeaderBar language="fr" back="settings" title="Notifications" />);
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/settings');
    expect(host.querySelector('h1')?.textContent).toBe('Notifications');
  });
});

describe('un volet qui se charge ne laisse pas un écran vide', () => {
  test('l’en-tête et son retour sont là, et des squelettes du kit tiennent la place', () => {
    const host = dom(<SettingsPanelFallback language="fr" />);
    const fallback = host.querySelector('[data-settings-panel-fallback]');
    expect(fallback?.getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/settings');
    expect(host.querySelector('h1')?.textContent).toBe('Réglages');
    expect(host.querySelectorAll('[data-kit-skeleton]').length).toBeGreaterThanOrEqual(2);
  });

  test('le titre du repli est déjà celui du volet qui arrive', () => {
    expect(dom(<SettingsPanelFallback language="fr" panel="notifications" />).querySelector('h1')?.textContent).toBe('Notifications');
    expect(dom(<SettingsPanelFallback language="fr" panel="confidentialite" />).querySelector('h1')?.textContent).toBe('Confidentialité');
  });
});
