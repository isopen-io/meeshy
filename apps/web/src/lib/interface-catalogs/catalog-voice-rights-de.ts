/**
 * LES DROITS DE SA VOIX (#16419), ALLEMAND : la section Réglages › Voix
 * et la note sous un vocal. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé à la demande (`i18n-voice-rights-catalog.ts`).
 */
import type { VoiceRightsCatalog } from '../i18n-voice-rights-catalog';

const de = {
  'voiceRights.title': 'Stimme',
  'voiceRights.intro': 'Wählen Sie, was Meeshy mit Ihren Sprachnachrichten tun darf.',
  'voiceRights.orientation': 'Behalten Sie Ihre Stimme in Ihren übersetzten Nachrichten.',
  'voiceRights.manage': 'Verwalten',
  'voiceRights.right.voice-transcription': 'Meine Sprachnachrichten transkribieren',
  'voiceRights.caption.voice-transcription': 'Der Text Ihrer Sprachnachrichten erscheint übersetzt bei jedem Empfänger.',
  'voiceRights.right.voice-translation': 'Meine Sprachnachrichten als Audio übersetzen',
  'voiceRights.caption.voice-translation': 'Ihre Sprachnachrichten sind in der Sprache jedes Empfängers zu hören.',
  'voiceRights.right.voice-cloning': 'Meine Stimme in Übersetzungen behalten',
  'voiceRights.caption.voice-cloning': 'Übersetzte Sprachnachrichten verwenden Ihre eigene Stimme.',
  'voiceRights.loading': 'Wird geladen…',
  'voiceRights.unavailable': 'Ihre Sprachrechte konnten nicht gelesen werden.',
  'voiceRights.retry': 'Erneut versuchen',
  'voiceRights.refused': 'Die Änderung wurde nicht gespeichert.',
  'voiceRights.offline': 'Offline: Die Änderung wurde nicht gesendet.',
  'voiceRights.ageRequired': 'Das Klonen der Stimme ist Personen ab 18 Jahren vorbehalten.',
  'voiceRights.notice.message': 'Aktivieren Sie die Spracheinwilligung, damit Ihre Sprachnachrichten transkribiert und übersetzt werden.',
  'voiceRights.notice.action': 'Meine Stimme einrichten',
  'voiceRights.invite.title': 'Ihre Sprachnachrichten transkribieren und übersetzen?',
  'voiceRights.invite.body': 'Erlauben Sie die Verarbeitung Ihrer Stimme, damit Ihre Sprachnachrichten transkribiert und übersetzt werden. Das Klonen Ihrer Stimme wird dadurch nicht aktiviert.',
  'voiceRights.invite.accept': 'Aktivieren',
  'voiceRights.invite.later': 'Später',
  'voiceRights.invite.failed': 'Ihre Einwilligung wurde nicht gespeichert. Ihre Sprachnachricht wurde ohne Transkription gesendet.',
} as const satisfies VoiceRightsCatalog;

export default de;
