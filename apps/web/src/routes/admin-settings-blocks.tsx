import { useId, useState } from 'react';

import { AdminGlyph } from '@/components/admin/admin-glyph';
import { AdminButton } from '@/components/admin/button';
import { AdminFicheSection } from '@/components/admin/fiche';
import { AdminNoted } from '@/components/admin/admin-glyph';
import { AdminSwitch } from '@/components/admin/form';
import { readSidebarFolded, writeSidebarFolded } from '@/lib/admin/admin-space';
import { useAdminAction } from '@/lib/admin/use-admin-action';
import type { AdminDeps } from '@/lib/api/admin';
import { ADMIN_DASHBOARD_KEYS, recomputeAdminDashboard } from '@/lib/api/admin-settings';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

/**
 * **LES DEUX BLOCS QUI AGISSENT** (#8876, #6732) — recalculer les compteurs du tableau de
 * bord, et la préférence du menu latéral. Chacun a un effet, et le DIT : un réglage sans
 * effet serait un contrôle qui ment (loi 4).
 *
 * Aucune « configuration de la plateforme » n'est dessinée ici : aucune ressource ne la
 * sert, et une page de réglages qui ne règle rien est pire qu'une page absente.
 */
type Announce = (message: string, tone?: AnnouncementTone) => void;

/**
 * **RECALCULER LES COMPTEURS** — la plateforme garde ceux du tableau de bord dix minutes ;
 * le geste vide ce cache, puis relit les lectures du tableau de bord (les deux familles de
 * clés) et ANNONCE le résultat. Non destructif et sans effet de bord (le prochain affichage
 * recalcule simplement) : pas de confirmation. Hors ligne, le bouton est désactivé.
 *
 * Le bloc n'est posé que pour qui porte `canManageNotifications` : la route l'exige, et un
 * bouton voué au 403 n'a pas à exister.
 */
export function DashboardBlock({
  language,
  deps,
  online,
  announce,
}: {
  readonly language: AdminLanguage;
  readonly deps: AdminDeps;
  readonly online: boolean;
  readonly announce: Announce;
}) {
  const action = useAdminAction<{ readonly recomputed: true }>({ language, onAnnounce: announce });
  /* `run` ne rend la main qu'APRÈS la relecture : tant qu'elle dure, le geste est « en cours »
     pour l'écran, sans quoi un second appui partirait sur des compteurs que le premier rafraîchit. */
  const [settling, setSettling] = useState(false);
  const running = action.state.phase === 'running' || settling;

  const recompute = async () => {
    setSettling(true);
    try {
      await action.run({
        call: () => recomputeAdminDashboard(deps),
        success: 'admin.settings.dash.done',
        invalidate: ADMIN_DASHBOARD_KEYS,
      });
    } finally {
      setSettling(false);
    }
  };

  return (
    <AdminFicheSection id="settings-dashboard" title={translateAdmin(language, 'admin.settings.dash.title')}>
      <div className="flex flex-wrap items-center gap-3">
        <AdminNoted question={translateAdmin(language, 'admin.settings.dash.why')} text={translateAdmin(language, 'admin.settings.dash.body')}>
          <AdminButton tone="primary" busy={running} disabled={!online} data={{ 'data-admin-action': 'recompute-dashboard' }} onClick={() => void recompute()}>
            {running ? null : <AdminGlyph name="arrowClockwise" size={16} />}
            {translateAdmin(language, running ? 'admin.settings.dash.busy' : 'admin.settings.dash.action')}
          </AdminButton>
        </AdminNoted>
      </div>
    </AdminFicheSection>
  );
}

/**
 * **L'ESPACE D'ADMINISTRATION** — « Menu latéral replié par défaut » : le menu de grand
 * écran démarre réduit à ses icônes. C'est la MÊME préférence que le bouton de repli du
 * menu (`readSidebarFolded` / `writeSidebarFolded`, `admin-space.ts`), retenue par
 * navigateur — une commodité, jamais un état partagé. Elle s'applique à la prochaine
 * ouverture de l'administration, et le message du geste le dit.
 */
export function SpaceBlock({ language, announce }: { readonly language: AdminLanguage; readonly announce: Announce }) {
  const [folded, setFolded] = useState(readSidebarFolded);
  const switchId = useId();

  const toggle = () => {
    const next = !folded;
    writeSidebarFolded(next);
    setFolded(next);
    announce(translateAdmin(language, next ? 'admin.settings.space.foldedOn' : 'admin.settings.space.foldedOff'));
  };

  return (
    <AdminFicheSection id="settings-space" title={translateAdmin(language, 'admin.settings.space.title')}>
      <AdminSwitch
        id={switchId}
        label={translateAdmin(language, 'admin.settings.space.folded')}
        hint={translateAdmin(language, 'admin.settings.space.foldedHint')}
        hintQuestion={translateAdmin(language, 'admin.kit.info.setting')}
        checked={folded}
        onToggle={toggle}
        data={{ 'data-admin-action': 'toggle-folded-sidebar' }}
      />
    </AdminFicheSection>
  );
}
