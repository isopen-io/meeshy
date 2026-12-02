/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-de.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const deSettingsStrata = {
  'settings.annex.title': 'Weitere Einstellungen',
  'settings.section.interface_features': 'Oberflächenfunktionen',
  'settings.section.data_storage': 'Daten und Speicher',
  'profile.section.activity': 'MEINE AKTIVITÄT',
  'profile.section.saved_content': 'MEINE INHALTE',
  'profile.stats.conversations': 'Unterhaltungen',
  'profile.membership': 'Auf Meeshy seit {date}',
} as const;

export default deSettingsStrata;
