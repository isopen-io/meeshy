/**
 * LA FEUILLE DE TRADUCTION (K58, #26313), FRANÇAIS — la SOURCE des clés. Chargée à la première
 * ouverture (`i18n-translation-sheet-catalog.ts`), jamais au démarrage.
 */
const frTranslationSheet = {
  'translation_sheet.title': 'Traduire',
  'translation_sheet.close': 'Fermer',
  'translation_sheet.original': 'Original',
  'translation_sheet.available': 'Disponibles',
  'translation_sheet.running': 'En cours',
  'translation_sheet.others': 'Traduire en',
  'translation_sheet.allLanguages': 'Toutes les langues',
  'translation_sheet.search': 'Rechercher une langue',
  'translation_sheet.clearSearch': 'Effacer la recherche',
  'translation_sheet.noResult': 'Aucune langue ne correspond.',
  'translation_sheet.retry': 'Réessayer',
  'translation_sheet.retryIn': 'Réessayer en {language}',
  'translation_sheet.translateInto': 'Traduire en {language}',
  'translation_sheet.partial': 'Traduit en partie',
  'translation_sheet.loading': 'Chargement des langues',
  'translation_sheet.transcribe': 'Transcrire',
  'translation_sheet.correctSpokenLanguage': 'Corriger la langue parlée',
  'translation_sheet.report': 'Traduction incorrecte',
  'translation_sheet.progress': '{percent} %',
  'translation_sheet.stage.transcription': 'Transcription',
  'translation_sheet.stage.text': 'Traduction du texte',
  'translation_sheet.stage.voice': 'Traduction de la voix',
  'translation_sheet.failure.generic': 'La traduction n’a pas abouti.',
  'translation_sheet.failure.unsupported-pair': 'Cette langue n’est pas prise en charge pour ce contenu.',
  'translation_sheet.failure.timeout': 'La traduction a pris trop de temps.',
  'translation_sheet.failure.offline': 'Pas de connexion pendant la demande.',
  'translation_sheet.failure.consent-required': 'L’auteur n’a pas autorisé le traitement de sa voix.',
  'translation_sheet.failure.not-allowed': 'Vous n’avez plus accès à ce contenu.',
  'translation_sheet.failure.content-gone': 'Ce contenu n’existe plus.',
  'translation_sheet.refusal.deleted': 'Ce contenu n’existe plus.',
  'translation_sheet.refusal.protected': 'Ce contenu est protégé : il ne se traduit pas.',
  'translation_sheet.refusal.encrypted': 'Cette conversation est chiffrée de bout en bout et cet appareil ne sait pas traduire dans d’autres langues.',
  'translation_sheet.refusal.offline': 'Vous êtes hors ligne. Les versions déjà prêtes restent disponibles.',
  'translation_sheet.privacy.on-device': 'Traduit sur cet appareil. Rien n’est envoyé.',
  'translation_sheet.privacy.meeshy-server': 'Traduit par Meeshy, sans service tiers. Le texte est traité sur nos serveurs.',
} as const;

export default frTranslationSheet;
