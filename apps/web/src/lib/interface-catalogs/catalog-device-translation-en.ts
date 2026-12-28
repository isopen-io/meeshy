import type { DeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';

/** The on-device translation (#9898) — see `catalog-device-translation-fr.ts`. */
const enDeviceTranslation = {
  'settings.auto_translation': 'Automatically translate into {language}',
  'settings.auto_translation.info': 'A translation may contain mistakes. The original is one tap away.',
  'settings.device_translation': 'Translate on this device',
  'settings.device_translation.summary': 'Messages are translated here, by a model downloaded only once.',
  'settings.device_translation.info': 'Messages are translated here, with a model downloaded only once — about 110 MB per language pair. Supported languages: French, English, Spanish, Portuguese, German, Italian and Arabic. Other languages are still translated by the server, in conversations that are not end-to-end encrypted. What this device translates is shared with the other members of the conversation, unless your read receipts are off.',
  'settings.device_translation.question': 'What does on-device translation do?',
  'settings.section.messages': 'Messages',
  'settings.suggested_replies': 'Suggested replies',
  'settings.suggested_replies.question': 'What do suggested replies do?',
  'settings.suggested_replies.info': 'Suggestions are created and discarded on this device; nothing leaves it.',
} satisfies DeviceTranslationCatalog;

export default enDeviceTranslation;
