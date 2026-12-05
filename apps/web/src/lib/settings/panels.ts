import { settingRequestedIn } from '@/lib/view/setting-focus';

/**
 * **LES VOLETS DES RÉGLAGES** (#21807) — `?volet=<nom>` sur `/settings`, comme
 * les feuilles qu'iOS pousse depuis `SettingsView` : Notifications
 * (`NotificationSettingsView`) et Confidentialité (`PrivacySettingsView`)
 * quittent l'accueil. Un réglage désigné par `?reglage=<clé>` qui vit dans un
 * volet l'ouvre, pour que le focus le trouve.
 */
export const PANEL_PARAM = 'volet';
export const NOTIFICATIONS_PANEL = 'notifications';
export const PRIVACY_PANEL = 'confidentialite';
export const PACKS_SEGMENT_PARAM = 'type';
export const PACKS_SHOP_SEGMENT = 'boutique';

export const NOTIFICATIONS_PANEL_SETTINGS: readonly string[] = [
  'pushEnabled',
  'soundEnabled',
  'contactActivityEnabled',
  'bloodProximityEnabled',
  'bringEnabled',
  'togetherEnabled',
  'talkieEnabled',
  'voicemailEnabled',
];

export const PRIVACY_PANEL_SETTINGS: readonly string[] = [
  'showOnlineStatus',
  'showLastSeen',
  'showReadReceipts',
  'showTypingIndicator',
  'hideProfileFromSearch',
  'acceptCallsFromNonContacts',
  'notifyContactsOnReturn',
  'saveMediaToGallery',
  'publisher-show-owner',
];

const panelForSetting = (key: string | null): string | null => {
  if (key === null) return null;
  if (NOTIFICATIONS_PANEL_SETTINGS.includes(key)) return NOTIFICATIONS_PANEL;
  return PRIVACY_PANEL_SETTINGS.includes(key) ? PRIVACY_PANEL : null;
};

export const settingsPanelIn = (search: string): string | null =>
  new URLSearchParams(search).get(PANEL_PARAM) ?? panelForSetting(settingRequestedIn(search));
