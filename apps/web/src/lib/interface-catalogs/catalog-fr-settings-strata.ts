/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-fr.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const frSettingsStrata = {
  'settings.annex.title': 'Annexes',
  'settings.section.interface_features': "Fonctions de l'interface",
  'settings.section.data_storage': 'Données et stockage',
  'profile.section.activity': 'MON ACTIVITÉ',
  'profile.section.saved_content': 'MES CONTENUS',
  'profile.stats.conversations': 'Conversations',
  'profile.membership': 'Sur Meeshy depuis {date}',
} as const;

export default frSettingsStrata;
