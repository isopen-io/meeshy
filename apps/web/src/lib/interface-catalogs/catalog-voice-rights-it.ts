/**
 * LES DROITS DE SA VOIX (#16419), ITALIEN : la section Réglages › Voix
 * et la note sous un vocal. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé à la demande (`i18n-voice-rights-catalog.ts`).
 */
import type { VoiceRightsCatalog } from '../i18n-voice-rights-catalog';

const it = {
  'voiceRights.title': 'Voce',
  'voiceRights.intro': 'Scegli cosa Meeshy può fare con i tuoi messaggi vocali.',
  'voiceRights.orientation': 'Mantieni la tua voce nei messaggi tradotti.',
  'voiceRights.manage': 'Gestisci',
  'voiceRights.right.voice-transcription': 'Trascrivere i miei vocali',
  'voiceRights.caption.voice-transcription': 'Il testo dei tuoi vocali appare, tradotto, per ogni destinatario.',
  'voiceRights.right.voice-translation': 'Tradurre i miei vocali in audio',
  'voiceRights.caption.voice-translation': 'I tuoi vocali si ascoltano nella lingua di ogni destinatario.',
  'voiceRights.right.voice-cloning': 'Mantenere la mia voce nelle traduzioni',
  'voiceRights.caption.voice-cloning': 'I vocali tradotti usano la tua voce.',
  'voiceRights.loading': 'Caricamento…',
  'voiceRights.unavailable': 'Non è stato possibile leggere i tuoi diritti vocali.',
  'voiceRights.retry': 'Riprova',
  'voiceRights.refused': 'La modifica non è stata salvata.',
  'voiceRights.offline': 'Offline: la modifica non è stata inviata.',
  'voiceRights.ageRequired': 'La clonazione della voce è riservata alle persone di almeno 18 anni.',
  'voiceRights.notice.message': 'Attiva il consenso vocale perché i tuoi vocali siano trascritti e tradotti.',
  'voiceRights.notice.action': 'Configura la mia voce',
  'voiceRights.invite.title': 'Trascrivere e tradurre i tuoi vocali?',
  'voiceRights.invite.body': 'Consenti il trattamento della tua voce perché i tuoi vocali siano trascritti e tradotti. La clonazione della tua voce non viene attivata.',
  'voiceRights.invite.accept': 'Attiva',
  'voiceRights.invite.later': 'Più tardi',
  'voiceRights.invite.failed': 'Il consenso non è stato salvato. Il tuo vocale è stato inviato senza trascrizione.',
} as const satisfies VoiceRightsCatalog;

export default it;
