/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-es.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const esSettingsStrata = {
  'settings.annex.title': 'Más ajustes',
  'settings.section.interface_features': 'Funciones de la interfaz',
  'settings.section.data_storage': 'Datos y almacenamiento',
  'profile.section.activity': 'MI ACTIVIDAD',
  'profile.section.saved_content': 'MIS CONTENIDOS',
  'profile.stats.conversations': 'Conversaciones',
  'profile.membership': 'En Meeshy desde {date}',
} as const;

export default esSettingsStrata;
