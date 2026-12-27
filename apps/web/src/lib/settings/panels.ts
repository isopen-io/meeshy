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
export const E2EE_DEVICES_PANEL = 'appareils-chiffres';
export const VOICE_PANEL = 'voix';
export const MEDIA_PANEL = 'medias';
export const AGENT_PANEL = 'agent';
export const PACKS_SEGMENT_PARAM = 'type';
export const PACKS_SHOP_SEGMENT = 'boutique';

export const NOTIFICATIONS_PANEL_SETTINGS: readonly string[] = [
  'pushEnabled',
  'emailEnabled',
  'soundEnabled',
  'bringEnabled',
  'voicemailEnabled',
  'togetherEnabled',
  'talkieEnabled',
  'contactActivityEnabled',
  'bloodProximityEnabled',
  'newMessageEnabled',
  'missedCallEnabled',
  'conversationEnabled',
  'replyEnabled',
  'mentionEnabled',
  'reactionEnabled',
  'contactRequestEnabled',
  'groupInviteEnabled',
  'memberJoinedEnabled',
  'memberLeftEnabled',
  'deviceBatteryEnabled',
  'deviceUnreachableEnabled',
  'postLikeEnabled',
  'postCommentEnabled',
  'postRepostEnabled',
  'storyReactionEnabled',
  'commentReplyEnabled',
  'commentLikeEnabled',
  'friendContentEnabled',
  'callsEnabled',
  'systemEnabled',
  'showPreview',
  'showSenderName',
  'groupNotifications',
  'dndEnabled',
  'syncPill-typingInDirect',
  'syncPill-typingInGroups',
  'syncPill-typingInCommunities',
  'syncPill-showsConnection',
  'syncPill-showsOutbox',
  'syncPill-showsCloseOnes',
  'syncPill-showsGame',
];

export const PRIVACY_PANEL_SETTINGS: readonly string[] = [
  'showOnlineStatus',
  'notifyContactsOnReturn',
  'attachCityToPublications',
  'showLastSeen',
  'showReadReceipts',
  'showTypingIndicator',
  'hideProfileFromSearch',
  'acceptCallsFromNonContacts',
  'hideIPAddress',
  'allowAnalytics',
  'publisher-show-owner',
];

const panelForSetting = (key: string | null): string | null => {
  if (key === null) return null;
  if (NOTIFICATIONS_PANEL_SETTINGS.includes(key)) return NOTIFICATIONS_PANEL;
  if (key.startsWith('voice-')) return VOICE_PANEL;
  if (key.startsWith('agent-')) return AGENT_PANEL;
  if (key === 'saveMediaToGallery') return MEDIA_PANEL;
  return PRIVACY_PANEL_SETTINGS.includes(key) ? PRIVACY_PANEL : null;
};

export const settingsPanelIn = (search: string): string | null =>
  new URLSearchParams(search).get(PANEL_PARAM) ?? panelForSetting(settingRequestedIn(search));
