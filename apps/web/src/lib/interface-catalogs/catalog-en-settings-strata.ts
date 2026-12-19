/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-en.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const enSettingsStrata = {
  'settings.annex.title': 'More settings',
  'settings.section.interface_features': 'Interface features',
  'settings.section.data_storage': 'Data and storage',
  'profile.section.activity': 'MY ACTIVITY',
  'profile.section.saved_content': 'MY CONTENT',
  'profile.stats.conversations': 'Conversations',
  'profile.membership': 'On Meeshy since {date}',
} as const;

export default enSettingsStrata;
