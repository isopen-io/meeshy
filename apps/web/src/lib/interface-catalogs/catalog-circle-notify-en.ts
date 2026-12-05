/**
 * « QUI EST PRÉVENU » (#14063), ANGLAIS : la section de Réglages ›
 * Notifications. Hors du catalogue d'interface, arrivé à son plafond : chargé
 * par la section (`i18n-circle-notify-catalog.ts`), jamais au démarrage.
 */
import type { CircleNotifyCatalog } from '../i18n-circle-notify-catalog';

const en = {
  'circleNotify.title': 'Who gets notified',
  'circleNotify.intro': 'Choose, action by action, which circle of your people receives a notification.',
  'circleNotify.family.publication': 'My publications',
  'circleNotify.family.onMyContent': 'Others’ activity on my content',
  'circleNotify.family.elsewhere': 'My activity elsewhere',
  'circleNotify.summary.mixed': 'Depends on the action',
  'circleNotify.action.post': 'Post',
  'circleNotify.action.reel': 'Reel',
  'circleNotify.action.story': 'Story',
  'circleNotify.action.mood': 'Mood',
  'circleNotify.action.repost': 'Repost',
  'circleNotify.action.share': 'Share',
  'circleNotify.action.comment': 'Comment',
  'circleNotify.action.reaction': 'Reaction',
  'circleNotify.action.quote': 'Quote',
  'circleNotify.action.reference': 'Reference',
  'circleNotify.action.mention': 'Mention',
  'circleNotify.choice.NOBODY': 'Nobody',
  'circleNotify.explain.NOBODY': 'No one around you is notified.',
  'circleNotify.explain.COMMUNITY': 'All your connections, from Blood to Acquaintance, and members of the communities you share.',
  'circleNotify.explain.PUBLIC': 'The same people as Community: Meeshy has no followers, so no stranger is notified.',
  'circleNotify.loading': 'Loading…',
  'circleNotify.unavailable': 'These settings could not be read.',
  'circleNotify.retry': 'Try again',
  'settings.notif.push': 'Push notifications',
  'settings.notif.email': 'Email',
  'settings.notif.general': 'General',
  'settings.privacy.visibility': 'Visibility',
  'settings.privacy.calls': 'Calls',
  'settings.privacy.encryption': 'Encryption',
  'settings.privacy.e2ee_devices': 'My encrypted devices',
  'settings.notif.messages': 'Messages',
  'settings.notif.contacts_groups': 'Contacts and groups',
  'settings.privacy.notify_contacts_on_return.question': 'What if my online status is hidden?',
  'settings.privacy.notify_contacts_on_return.more': 'Your return is never announced.',
  'settings.notif.bring.question': 'What happens if I turn it off?',
  'settings.notif.bring.more': 'Off, no one can ring you.',
  'settings.notif.together.question': 'What happens if I turn it off?',
  'settings.notif.together.more': 'Off, your close friends no longer can.',
  'settings.notif.talkie.question': 'What happens if I turn it off?',
  'settings.notif.talkie.more': 'Off, your close friends no longer can.',
  'settings.privacy.encryption.summary': 'You choose it per conversation, and it can’t be undone.',
  'settings.privacy.encryption.question': 'What changes when a conversation is encrypted?',
  'settings.privacy.encryption.note': 'The server never sees the plain text: translation happens on your device, and features that need to read the message are absent. A plain message is refused there.',
  'settings.privacy.data': 'Data',
  'settings.privacy.analytics': 'Analytics',
  'settings.privacy.analytics.question': 'What does analytics measure?',
  'settings.privacy.analytics.info': 'Anonymous usage metrics: screens opened, features used, crashes. Never your message content or your contacts. The setting takes effect immediately.',
} as const satisfies CircleNotifyCatalog;

export default en;
