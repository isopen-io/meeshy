/**
 * LES SOUS-TITRES D'UN APPEL ET SA TRANSCRIPTION (#8048) — tranche du catalogue,
 * RÉPANDUE par `catalog-de.ts` comme `catalog-de-call-quality.ts` : le bouton
 * Sous-titres de l'écran d'appel, le panneau et son journal
 * (`call-captions-panel.tsx`), la transcription d'après l'appel dans la bulle
 * du fil (`call-transcript-panel.tsx`).
 */
const deCallCaptions = {
  'call.captions.original': 'Originale Untertitel anzeigen',
  'call.captions.invited': 'Untertitel anzeigen — dein Gegenüber liest sie bereits',
  'callCaptions.footer.touchForOriginal': '{pair} · Tippen = Original',
  'callCaptions.footer.translating': '{language} · Übersetzung läuft',
  'callCaptions.footer.translatedLanguages.one': 'Übersetzt · {count} Sprache',
  'callCaptions.footer.translatedLanguages.two': 'Übersetzt · zwei Sprachen',
  'callCaptions.footer.translatedLanguages.few': 'Übersetzt · {count} Sprachen',
  'callCaptions.footer.translatedLanguages.many': 'Übersetzt · {count} Sprachen',
  'callCaptions.footer.translatedLanguages.other': 'Übersetzt · {count} Sprachen',
  'callCaptions.self': 'Ich',
  'callCaptions.regionLabel': 'Untertitel des Anrufs',
  'callCaptions.translating': 'Übersetzung läuft',
  'callCaptions.region': 'Untertitel',
  'callCaptions.waiting': 'Untertitel erscheinen hier, sobald jemand spricht',
  'callCaptions.listening': 'Deine Stimme wird transkribiert',
  'callCaptions.unsupported': 'Deine Stimme wird auf diesem Gerät nicht transkribiert: Du liest die anderen',
  'callCaptions.denied': 'Spracherkennung abgelehnt: Du liest die anderen',
  'callCaptions.sealed': 'Untertitel nicht verfügbar: Diese Unterhaltung ist Ende-zu-Ende-verschlüsselt, oder ihre Verschlüsselung konnte nicht geprüft werden',
  'callCaptions.journal.title': 'Anrufprotokoll',
  'callCaptions.participant': 'Teilnehmer',
  'callTranscript.show': 'Transkript anzeigen',
  'callTranscript.hide': 'Transkript ausblenden',
  'callTranscript.title': 'Transkript des Anrufs',
  'callTranscript.loading': 'Transkript wird geladen…',
  'callTranscript.empty': 'Keine Transkription',
  'callTranscript.error': 'Transkript nicht verfügbar',
  'callTranscript.retry': 'Erneut versuchen',
  'callTranscript.showOriginal': 'Original anzeigen',
  'callTranscript.showTranslated': 'Übersetzung anzeigen',
  'callJournal.capture.screenshot': 'hat einen Screenshot gemacht',
  'callJournal.capture.recording': 'hat eine Bildschirmaufnahme gestartet',
  'callJournal.recording.started': 'Anrufaufzeichnung gestartet',
  'callJournal.recording.stopped': 'Anrufaufzeichnung beendet',
  'callJournal.capture.recordingStopped': 'hat die Bildschirmaufnahme beendet',
  'callJournal.screenShare.started': 'hat den Bildschirm geteilt',
  'callJournal.screenShare.stopped': 'hat die Bildschirmfreigabe beendet',
  'callJournal.audio.off': 'hat das Mikrofon stummgeschaltet',
  'callJournal.audio.on': 'hat das Mikrofon eingeschaltet',
  'callJournal.video.off': 'hat die Kamera ausgeschaltet',
  'callJournal.video.on': 'hat die Kamera eingeschaltet',
} as const;

export default deCallCaptions;
