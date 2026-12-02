/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-pt.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const ptSettingsStrata = {
  'settings.annex.title': 'Mais configurações',
  'settings.section.interface_features': 'Recursos da interface',
  'settings.section.data_storage': 'Dados e armazenamento',
  'profile.section.activity': 'MINHA ATIVIDADE',
  'profile.section.saved_content': 'MEUS CONTEÚDOS',
  'profile.stats.conversations': 'Conversas',
  'profile.membership': 'No Meeshy desde {date}',
} as const;

export default ptSettingsStrata;
