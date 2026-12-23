import type { CallRecordingCatalog } from '@/lib/i18n-call-recording-catalog';

const de = {
  'callRecording.stop': 'Aufnahme beenden',
  'callRecording.stopShort': 'Beenden',
  'callRecording.active': 'Aufnahme läuft',
  'callRecording.waiting': 'Warten auf die Zustimmung aller…',
  'callRecording.ask': '{name} möchte den Anruf aufnehmen',
  'callRecording.askVideo': '{name} möchte den Anruf als Video aufnehmen',
  'callRecording.accept': 'Zustimmen',
  'callRecording.refuse': 'Ablehnen',
  'callRecording.cancel': 'Abbrechen',
  'callRecording.someone': 'Ein Teilnehmer',
  'callRecording.stopped.refused': 'Aufnahme abgelehnt',
  'callRecording.stopped.timeout': 'Nicht alle haben geantwortet: keine Aufnahme',
  'callRecording.stopped.joined': 'Jemand ist dem Anruf beigetreten: Aufnahme beendet',
  'callRecording.stopped.other': 'Aufnahme beendet',
  'callRecording.unavailable': 'Aufnahme derzeit nicht möglich',
  'callRecording.sealed': 'Aufnahme nicht verfügbar: Diese Unterhaltung ist Ende-zu-Ende-verschlüsselt, oder ihre Verschlüsselung konnte nicht geprüft werden',
  'callRecording.saved': 'Die Aufnahme wurde zur Unterhaltung hinzugefügt',
  'callRecording.saveFailed': 'Die Aufnahme konnte nicht hinzugefügt werden',
  'callRecording.close': 'Schließen',
} satisfies CallRecordingCatalog;

export default de;
