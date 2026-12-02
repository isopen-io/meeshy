/**
 * LES RÉGLAGES EN DEUX STRATES ET LA FICHE QUI ME RENSEIGNE (#18593) — tranche
 * du catalogue `catalog-ar.ts` : le pli « Annexes », ses blocs, « Mon activité »,
 * « Mes contenus » et l'ancienneté sous mon nom. Les valeurs reprennent celles
 * d'iOS (`Localizable.xcstrings`) là où iOS en a. Le catalogue la RÉPAND.
 */
const arSettingsStrata = {
  'settings.annex.title': 'إعدادات إضافية',
  'settings.section.interface_features': 'ميزات الواجهة',
  'settings.section.data_storage': 'البيانات والتخزين',
  'profile.section.activity': 'نشاطي',
  'profile.section.saved_content': 'محتوياتي',
  'profile.stats.conversations': 'المحادثات',
  'profile.membership': 'على Meeshy منذ {date}',
} as const;

export default arSettingsStrata;
