import { describe, expect, test } from 'bun:test';

import { closeConversationPreview, conversationPreviewStore, openConversationPreview } from './conversation-preview';
import { BATTERY_ASK_NOTIFICATION_TYPE, BATTERY_NOTIFICATION_TYPE } from '@meeshy/shared/types/battery-constants';
import { PHONE_REACHABILITY_NOTIFICATION_TYPE } from '@meeshy/shared/types/phone-reachability-constants';

import {
  handBatteryAnnouncer,
  handBatteryAskOpener,
  handPhoneReachabilityAnnouncer,
  IN_APP_BATTERY_ASK_TYPE,
  IN_APP_BATTERY_TYPE,
  openBatteryAskNotification, IN_APP_PHONE_REACHABILITY_TYPE, inAppBannerStore, offerInAppBanner, shouldShowBanner } from './in-app-banner';
import { announceBatteryNotification } from '@/lib/battery/battery-pill';
import { announcePhoneReachabilityNotification } from '@/lib/phone-reachability/phone-reachability-pill';
import { bannerPresentation, bannerSwipeOutcome } from './in-app-banner-view';
import type { NotificationRecord } from './record';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import { pillAnnouncementStore } from '@/lib/view/sync-pill-announcements';

await loadNotificationRowCatalog('fr');

/**
 * LA BANNIÈRE IN-APP (#8727, jumelle de `NotificationToastView` iOS, #8723) —
 * quand l'application est ouverte, une notification réseau descend du haut.
 * Elle ne dit son aperçu qu'UNE fois (« 🎵 Audio • 🎵 Audio · 0:32 » était le
 * défaut de la capture porteur), se tait sur la conversation déjà ouverte et
 * laisse les appels à la couche d'appel.
 */

const NOW = new Date('2026-09-30T10:00:00.000Z');

const record = (partial: Partial<NotificationRecord>): NotificationRecord => ({
  id: 'n1',
  type: 'new_message',
  title: 'Grace',
  content: '🎵 Audio · 0:32 · 193 Ko',
  actor: { id: 'u-grace', username: 'grace', displayName: 'Grace', avatar: null },
  context: { conversationId: 'c1', conversationTitle: 'Les amateurs', conversationType: 'group' },
  metadata: {},
  state: { isRead: false, createdAt: '2026-09-30T09:59:58.000Z' },
  ...partial,
});

describe('quand la bannière descend', () => {
  test('partout, sauf sur le fil de SA conversation', () => {
    expect(shouldShowBanner(record({}), { pathname: '/c' })).toBe(true);
    expect(shouldShowBanner(record({}), { pathname: '/c/c2' })).toBe(true);
    expect(shouldShowBanner(record({}), { pathname: '/c/c1' })).toBe(false);
  });

  test('jamais pour un appel — la couche d’appel le présente elle-même', () => {
    expect(shouldShowBanner(record({ type: 'incoming_call' }), { pathname: '/c' })).toBe(false);
    expect(shouldShowBanner(record({ type: 'call_ended' }), { pathname: '/c' })).toBe(false);
    expect(shouldShowBanner(record({ type: 'missed_call' }), { pathname: '/c' })).toBe(true);
  });

  test('jamais pour une notification déjà lue', () => {
    expect(shouldShowBanner(record({ state: { isRead: true, createdAt: '2026-09-30T09:59:58.000Z' } }), { pathname: '/c' })).toBe(false);
  });
});

describe('ce que la bannière dit — UNE fois', () => {
  test('un vocal : le libellé composé par le serveur paraît une seule fois', () => {
    const banner = bannerPresentation(record({}), { language: 'fr', now: NOW });
    expect(banner.headline).toBe('Grace');
    expect(banner.body).toBe('🎵 Audio · 0:32 · 193 Ko');
  });

  test('une réaction à un post dit le POST, faute de corps', () => {
    const banner = bannerPresentation(
      record({ type: 'post_like', title: 'Awa a aimé votre publication', content: '', metadata: { postPreview: 'Le lac au matin' }, context: { postId: 'p1' } }),
      { language: 'fr', now: NOW },
    );
    expect(banner.body).toBe('Le lac au matin');
    expect(banner.content).toBe('post');
  });

  test('un badge se nomme', () => {
    const banner = bannerPresentation(
      record({ type: 'badge_earned', title: 'Badge débloqué', content: '', actor: null, context: {}, metadata: { axisKey: 'content.story', threshold: 10 } }),
      { language: 'fr', now: NOW },
    );
    expect(banner.headline).toBe('Stories');
    expect(banner.body).toBe('Badge débloqué · palier 10');
  });
});

describe('le geste', () => {
  test('vers le HAUT ferme ; en deçà, rien', () => {
    expect(bannerSwipeOutcome(-40)).toBe('dismiss');
    expect(bannerSwipeOutcome(-10)).toBe('none');
    expect(bannerSwipeOutcome(20)).toBe('none');
  });

  test('vers le BAS, au-delà de 36 px (seuil d’iOS `NotificationBannerSwipe`), ouvre l’aperçu (#8821)', () => {
    expect(bannerSwipeOutcome(36)).toBe('none');
    expect(bannerSwipeOutcome(37)).toBe('preview');
    expect(bannerSwipeOutcome(120)).toBe('preview');
  });
});

describe('le magasin', () => {
  test('une nouvelle bannière REMPLACE la précédente ; une notification refusée ne pose rien', () => {
    inAppBannerStore.setState({ current: null });
    offerInAppBanner(record({ id: 'a' }), { pathname: '/c' });
    offerInAppBanner(record({ id: 'b' }), { pathname: '/c' });
    offerInAppBanner(record({ id: 'c' }), { pathname: '/c/c1' });
    expect(inAppBannerStore.getState().current?.id).toBe('b');
    inAppBannerStore.getState().dismiss();
    expect(inAppBannerStore.getState().current).toBeNull();
  });
});

describe('l’aperçu de conversation (#8821)', () => {
  test('ouvrir puis fermer l’aperçu pose puis retire SA conversation', () => {
    openConversationPreview('c1');
    expect(conversationPreviewStore.getState().conversationId).toBe('c1');
    closeConversationPreview();
    expect(conversationPreviewStore.getState().conversationId).toBeNull();
  });

  test('la bannière se tait sur la conversation OUVERTE EN APERÇU, comme sur son fil', () => {
    openConversationPreview('c1');
    expect(shouldShowBanner(record({}), { pathname: '/c' })).toBe(false);
    expect(shouldShowBanner(record({ context: { conversationId: 'c2' } }), { pathname: '/c' })).toBe(true);
    closeConversationPreview();
    expect(shouldShowBanner(record({}), { pathname: '/c' })).toBe(true);
  });
});

describe('la bannière d’une notification du jeu (#9490)', () => {
  test('un résultat de ligue : la phrase du serveur, la Signature à la place de l’avatar', () => {
    const banner = bannerPresentation(
      record({ type: 'game_league_result', title: null, content: 'Ligue Jade : tu montes en ligue Ambre.', actor: null, context: {}, metadata: { gameSection: 'league' } }),
      { language: 'fr', now: NOW },
    );
    expect(banner.game).toBe(true);
    expect(banner.milestone).toBeNull();
    expect(banner.body).toBe('Ligue Jade : tu montes en ligue Ambre.');
  });

  test('une invitation de duo garde l’avatar de l’ami ; un message ordinaire n’est pas du jeu', () => {
    const mission = bannerPresentation(record({ type: 'game_mission_window', title: null, content: 'Ta mission du jour : lire 5 messages, entre 18:00 et 20:00.', actor: null, context: {}, metadata: { gameSection: 'missions' } }), { language: 'fr', now: NOW });
    expect(mission.game).toBe(true);
    expect(mission.body).toContain('Ta mission du jour');
    const duo = bannerPresentation(record({ type: 'game_duo_invited', title: 'Amina t’invite', content: 'Ouvre la mission.', context: {} }), { language: 'fr', now: NOW });
    expect(duo.game).toBe(false);
    expect(bannerPresentation(record({}), { language: 'fr', now: NOW }).game).toBe(false);
  });
});

describe('la batterie d’un Proche, onglet ouvert (#14147)', () => {
  test('le type écrit dans la première peinture est celui que la passerelle sert', () => {
    expect(IN_APP_BATTERY_TYPE).toBe(BATTERY_NOTIFICATION_TYPE);
  });

  const battery = () =>
    record({ type: 'device_battery', title: 'Ada n’a presque plus de batterie', content: 'Batterie à 4 %', context: {}, metadata: { batteryKind: 'critical' } });

  test('ne descend jamais en bannière : la pastille la dit à sa place, une seule fois', () => {
    inAppBannerStore.getState().dismiss();
    pillAnnouncementStore.setState({ queue: [] });
    const release = handBatteryAnnouncer((notification) => void announceBatteryNotification(notification));
    offerInAppBanner(battery(), { pathname: '/c' });
    release();
    expect(inAppBannerStore.getState().current).toBeNull();
    expect(pillAnnouncementStore.getState().queue.map((entry) => entry.text)).toEqual(['Ada n’a presque plus de batterie · Batterie à 4 %']);
    pillAnnouncementStore.setState({ queue: [] });
  });

  test('avant que l’hôte de la batterie ne confie son annonceur, la notification se tait sans bannière', () => {
    inAppBannerStore.getState().dismiss();
    pillAnnouncementStore.setState({ queue: [] });
    offerInAppBanner(battery(), { pathname: '/c' });
    expect(inAppBannerStore.getState().current).toBeNull();
    expect(pillAnnouncementStore.getState().queue).toEqual([]);
  });
});

describe('le téléphone injoignable d’un Proche, onglet ouvert (#18737)', () => {
  test('le type écrit dans la première peinture est celui que la passerelle sert', () => {
    expect(IN_APP_PHONE_REACHABILITY_TYPE).toBe(PHONE_REACHABILITY_NOTIFICATION_TYPE);
  });

  const unreachable = () =>
    record({ type: 'device_unreachable', title: 'Téléphone injoignable', content: 'Ada a un téléphone injoignable depuis 14:10', context: {}, metadata: { reachabilityKind: 'unreachable' } });

  test('ne descend jamais en bannière : la pastille le dit à sa place', () => {
    inAppBannerStore.getState().dismiss();
    pillAnnouncementStore.setState({ queue: [] });
    const release = handPhoneReachabilityAnnouncer((notification) => void announcePhoneReachabilityNotification(notification));
    offerInAppBanner(unreachable(), { pathname: '/c' });
    release();
    expect(inAppBannerStore.getState().current).toBeNull();
    expect(pillAnnouncementStore.getState().queue.map((entry) => entry.text)).toEqual(['Téléphone injoignable · Ada a un téléphone injoignable depuis 14:10']);
    pillAnnouncementStore.setState({ queue: [] });
  });

  test('avant que l’hôte ne confie son annonceur, la notification se tait sans bannière', () => {
    inAppBannerStore.getState().dismiss();
    pillAnnouncementStore.setState({ queue: [] });
    offerInAppBanner(unreachable(), { pathname: '/c' });
    expect(inAppBannerStore.getState().current).toBeNull();
    expect(pillAnnouncementStore.getState().queue).toEqual([]);
  });
});

describe('« Tu as la charge ? », onglet ouvert (spec 2026-12-06)', () => {
  test('le type écrit dans la première peinture est celui que la passerelle sert', () => {
    expect(IN_APP_BATTERY_ASK_TYPE).toBe(BATTERY_ASK_NOTIFICATION_TYPE);
  });

  const ask = (partial: Partial<NotificationRecord> = {}) =>
    record({ type: 'device_battery_ask', title: 'Ada demande si tu as la charge', content: '', context: {}, metadata: { batteryKind: 'ask', askId: 'a'.repeat(32) }, ...partial });

  test('ne descend pas en bannière : elle ouvre la modale Oui / Non', () => {
    inAppBannerStore.getState().dismiss();
    const opened: NotificationRecord[] = [];
    const release = handBatteryAskOpener((notification) => void opened.push(notification));
    offerInAppBanner(ask(), { pathname: '/' });
    release();
    expect(inAppBannerStore.getState().current).toBeNull();
    expect(opened).toHaveLength(1);
  });

  test('déjà lue, elle n’ouvre rien en arrivant ; touchée dans la cloche, elle ouvre la modale', () => {
    const opened: NotificationRecord[] = [];
    const release = handBatteryAskOpener((notification) => void opened.push(notification));
    offerInAppBanner(ask({ state: { isRead: true, createdAt: NOW.toISOString() } }), { pathname: '/' });
    expect(opened).toHaveLength(0);
    expect(openBatteryAskNotification(ask({ state: { isRead: true, createdAt: NOW.toISOString() } }))).toBe(true);
    expect(openBatteryAskNotification(record({}))).toBe(false);
    release();
    expect(opened).toHaveLength(1);
  });
});
