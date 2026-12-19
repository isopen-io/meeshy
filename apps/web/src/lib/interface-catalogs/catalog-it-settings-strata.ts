/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-it.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const itSettingsStrata = {
  'settings.annex.title': 'Altre impostazioni',
  'settings.section.interface_features': "Funzioni dell'interfaccia",
  'settings.section.data_storage': 'Dati e archiviazione',
  'profile.section.activity': 'LA MIA ATTIVITÀ',
  'profile.section.saved_content': 'I MIEI CONTENUTI',
  'profile.stats.conversations': 'Conversazioni',
  'profile.membership': 'Su Meeshy da {date}',
} as const;

export default itSettingsStrata;
