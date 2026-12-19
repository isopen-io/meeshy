/**
 * LES DROITS DE SA VOIX (#16419), ANGLAIS : la section Réglages › Voix
 * et la note sous un vocal. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé à la demande (`i18n-voice-rights-catalog.ts`).
 */
import type { VoiceRightsCatalog } from '../i18n-voice-rights-catalog';

const en = {
  'voiceRights.title': 'Voice',
  'voiceRights.intro': 'Choose what Meeshy may do with your voice messages.',
  'voiceRights.orientation': 'Keep your own voice in your translated messages.',
  'voiceRights.manage': 'Manage',
  'voiceRights.right.voice-transcription': 'Transcribe my voice messages',
  'voiceRights.caption.voice-transcription': 'The text of your voice messages appears, translated, for each recipient.',
  'voiceRights.right.voice-translation': 'Translate my voice messages into audio',
  'voiceRights.caption.voice-translation': 'Your voice messages can be heard in each recipient’s language.',
  'voiceRights.right.voice-cloning': 'Keep my voice in translations',
  'voiceRights.caption.voice-cloning': 'Translated voice messages use your own voice. For ages 18 and over.',
  'voiceRights.loading': 'Loading…',
  'voiceRights.unavailable': 'Your voice rights could not be read.',
  'voiceRights.retry': 'Try again',
  'voiceRights.refused': 'The change was not saved.',
  'voiceRights.offline': 'Offline: the change was not sent.',
  'voiceRights.ageRequired': 'Voice cloning is reserved for people aged 18 and over.',
  'voiceRights.notice.message': 'Enable voice consent so your voice messages are transcribed and translated.',
  'voiceRights.notice.action': 'Set up my voice',
} as const satisfies VoiceRightsCatalog;

export default en;
