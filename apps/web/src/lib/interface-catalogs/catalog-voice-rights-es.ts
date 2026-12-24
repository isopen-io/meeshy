/**
 * LES DROITS DE SA VOIX (#16419), ESPAGNOL : la section Réglages › Voix
 * et la note sous un vocal. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé à la demande (`i18n-voice-rights-catalog.ts`).
 */
import type { VoiceRightsCatalog } from '../i18n-voice-rights-catalog';

const es = {
  'voiceRights.title': 'Voz',
  'voiceRights.intro': 'Elige lo que Meeshy puede hacer con tus mensajes de voz.',
  'voiceRights.orientation': 'Conserva tu voz en tus mensajes traducidos.',
  'voiceRights.manage': 'Gestionar',
  'voiceRights.right.voice-transcription': 'Transcribir mis mensajes de voz',
  'voiceRights.caption.voice-transcription': 'El texto de tus mensajes de voz aparece, traducido, para cada destinatario.',
  'voiceRights.right.voice-translation': 'Traducir mis mensajes de voz a audio',
  'voiceRights.caption.voice-translation': 'Tus mensajes de voz se escuchan en el idioma de cada destinatario.',
  'voiceRights.right.voice-cloning': 'Conservar mi voz en las traducciones',
  'voiceRights.caption.voice-cloning': 'Los mensajes de voz traducidos usan tu propia voz.',
  'voiceRights.loading': 'Cargando…',
  'voiceRights.unavailable': 'No se pudieron leer tus derechos de voz.',
  'voiceRights.retry': 'Reintentar',
  'voiceRights.refused': 'El cambio no se guardó.',
  'voiceRights.offline': 'Sin conexión: el cambio no se envió.',
  'voiceRights.ageRequired': 'La clonación de voz está reservada a personas mayores de 18 años.',
  'voiceRights.notice.message': 'Activa el consentimiento de voz para que tus mensajes de voz se transcriban y traduzcan.',
  'voiceRights.notice.action': 'Configurar mi voz',
  'voiceRights.invite.title': '¿Transcribir y traducir tus mensajes de voz?',
  'voiceRights.invite.body': 'Permite el tratamiento de tu voz para que tus mensajes de voz se transcriban y traduzcan. Esto no activa la clonación de tu voz.',
  'voiceRights.invite.accept': 'Activar',
  'voiceRights.invite.later': 'Más tarde',
  'voiceRights.invite.failed': 'No se guardó tu consentimiento. Tu mensaje de voz se envió sin transcripción.',
} as const satisfies VoiceRightsCatalog;

export default es;
