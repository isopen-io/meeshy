import { ADMIN_POST_VISIBILITIES, adminAudiencesOffered, type AdminSettableVisibility } from '@meeshy/shared/types/admin-publication-states';

import { loadModerationVisibilityCatalog, translateModerationVisibility } from '@/lib/i18n-moderation-visibility-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import type { VisibilityModeration } from './content-removal';

/**
 * **LES NIVEAUX QUE LA MODÉRATION PEUT POSER** (#26974) — ceux que la passerelle accepte depuis l'audience SERVIE,
 * sans le niveau courant. Une audience inconnue n'en offre aucun. Chargé à la demande (`content-removal.ts`).
 */
export function moderationAudiences(visibility: string | null | undefined): readonly AdminSettableVisibility[] {
  const served = ADMIN_POST_VISIBILITIES.find((known) => known === visibility);
  if (served === undefined) return [];
  return adminAudiencesOffered({ visibility: served, moderationPriorVisibility: null }).filter((offered) => offered !== served);
}

/** La loi et ses mots, ensemble : l'entrée n'apparaît qu'une fois les deux là. */
export async function loadVisibilityModeration(language: InterfaceLanguage): Promise<VisibilityModeration> {
  await loadModerationVisibilityCatalog(language);
  return {
    audiencesFor: moderationAudiences,
    actionLabel: translateModerationVisibility(language, 'moderationVisibility.action'),
    noticeOf: ({ changed, rule, reason }) =>
      translateModerationVisibility(
        language,
        !changed ? 'moderationVisibility.failed' : rule === 'optional-silent' && reason === null ? 'moderationVisibility.done' : 'moderationVisibility.done.told',
      ),
  };
}
