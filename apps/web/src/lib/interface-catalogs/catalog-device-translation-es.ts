import type { DeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';

/** La traducción en el dispositivo (#9898) — véase `catalog-device-translation-fr.ts`. */
const esDeviceTranslation = {
  'settings.auto_translation': 'Traducir automáticamente al {language}',
  'settings.auto_translation.info': 'Una traducción puede contener errores. El original está a un toque.',
  'settings.device_translation': 'Traducir en este dispositivo',
  'settings.device_translation.summary': 'Los mensajes se traducen aquí, con un modelo que se descarga una sola vez.',
  'settings.device_translation.info': 'Los mensajes se traducen aquí, con un modelo que se descarga una sola vez: unos 110 MB por par de idiomas. Idiomas compatibles: francés, inglés, español, portugués, alemán, italiano y árabe. Los demás idiomas los sigue traduciendo el servidor, en las conversaciones sin cifrado de extremo a extremo. Lo que traduce este dispositivo se comparte con los demás miembros de la conversación, salvo si tienes desactivadas las confirmaciones de lectura.',
  'settings.device_translation.question': '¿Qué hace la traducción en este dispositivo?',
  'settings.section.messages': 'Mensajes',
  'settings.suggested_replies': 'Respuestas sugeridas',
  'settings.suggested_replies.question': '¿Qué hacen las respuestas sugeridas?',
  'settings.suggested_replies.info': 'Las sugerencias se crean y se borran en este dispositivo; nada sale de él.',
} satisfies DeviceTranslationCatalog;

export default esDeviceTranslation;
