import type { DeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';

/** Die Übersetzung auf dem Gerät (#9898) — siehe `catalog-device-translation-fr.ts`. */
const deDeviceTranslation = {
  'settings.auto_translation': 'Automatisch übersetzen: {language}',
  'settings.auto_translation.info': 'Übersetzungen können Fehler enthalten. Ein Tipp zeigt das Original.',
  'settings.device_translation': 'Auf diesem Gerät übersetzen',
  'settings.device_translation.summary': 'Nachrichten werden hier übersetzt, mit einem Modell, das nur einmal geladen wird.',
  'settings.device_translation.info': 'Nachrichten werden hier übersetzt, mit einem Modell, das nur einmal geladen wird – etwa 110 MB pro Sprachpaar. Unterstützte Sprachen: Französisch, Englisch, Spanisch, Portugiesisch, Deutsch, Italienisch und Arabisch. Andere Sprachen übersetzt weiterhin der Server, in Unterhaltungen ohne Ende-zu-Ende-Verschlüsselung. Was dieses Gerät übersetzt, wird mit den anderen Mitgliedern der Unterhaltung geteilt – außer bei ausgeschalteten Lesebestätigungen.',
  'settings.device_translation.question': 'Was macht die Übersetzung auf diesem Gerät?',
  'settings.section.messages': 'Nachrichten',
  'settings.suggested_replies': 'Antwortvorschläge',
  'settings.suggested_replies.question': 'Was machen Antwortvorschläge?',
  'settings.suggested_replies.info': 'Vorschläge entstehen und verschwinden auf diesem Gerät; nichts verlässt es.',
} satisfies DeviceTranslationCatalog;

export default deDeviceTranslation;
