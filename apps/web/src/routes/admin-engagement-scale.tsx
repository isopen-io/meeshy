import { lazy, Suspense, useId } from 'react';

import { AdminAnnouncement } from '@/components/admin/announcement';
import { AdminPageHeader } from '@/components/admin/page-header';
import { AdminSectionScreen } from '@/components/admin/section-screen';
import { AdminTabPanel, AdminTabs, useAdminTab } from '@/components/admin/tabs';
import { AdminOfflineNotice, AdminSkeleton } from '@/components/admin/states';
import { apiDeps } from '@/lib/api/deps';
import { currentAdminLanguage, suspendForAdminInterfaceCatalog, translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { AdminEngagementScalePanel } from '@/routes/admin-engagement-scale-parts';
import { adminListRoute } from '@/lib/admin/admin-routes';
import type { AdminReach } from '@/lib/admin/use-admin-reach';
import { href } from '@/routes/route-table';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';

/* Le calendrier des saisons (#10232) : un bloc, chargé à la demande, jamais une route neuve (budget du module d'entrée). */
const GameSeasonsBlock = lazy(() => import('@/routes/admin-game-seasons-lazy'));
const PacksRegistryBlock = lazy(() => import('@/routes/admin-packs-registry-block'));

/**
 * **LE BARÈME DE POINTS** (#8906, rangé dans « Plateforme » par #8876, servi en quatre langues — D-162) —
 * `/adm/engagement-scale` et `/admin/engagement-scale`.
 *
 * Il passe par le MÊME cadre que tous les écrans de section : `AdminSectionScreen` (la garde — identité en
 * vol, section non ouverte ⇒ le refus unique qui ne dit pas pourquoi), `AdminPageHeader` (titre, aide, fil
 * « Plateforme › Barème de points »), des blocs `AdminFicheSection`, des tableaux qui se plient en cartes.
 * La garde est LUE ICI (on entre aussi par un lien profond) et le seuil est celui de la passerelle — ADMIN
 * ou BIGBOSS (`adminRankOnly` de la section). Le retour reste dans l'espace où l'on est (`/adm` ne saute
 * pas vers `/admin`).
 *
 * Le CALENDRIER DES SAISONS du Jeu (#10232) et le registre des packs ont chacun leur onglet, offerts à qui porte `canManageGame` (#25402).
 */
const SCREEN_TABS = ['scale', 'seasons', 'packs'] as const;
type ScreenTab = (typeof SCREEN_TABS)[number];

function EngagementScaleTabs({ language, reach }: { readonly language: AdminLanguage; readonly reach: AdminReach }) {
  const tabsBase = useId();
  const [tab, setTab] = useAdminTab<ScreenTab>(SCREEN_TABS, 'scale');
  const game = reach.can('canManageGame');
  const active = game ? tab : 'scale';
  const announcer = useLiveAnnouncer();
  return (
    <>
      {game ? (
        <AdminTabs
          idBase={tabsBase}
          label={translateAdmin(language, 'admin.scale.title')}
          tabs={SCREEN_TABS.map((id) => ({ id, label: translateAdmin(language, `admin.scale.screenTab.${id}`) }))}
          active={active}
          onChange={setTab}
        />
      ) : null}
      {active === 'scale' ? (
        <AdminTabPanel idBase={tabsBase} tab="scale">
          <AdminEngagementScalePanel language={language} deps={apiDeps} />
        </AdminTabPanel>
      ) : null}
      {active === 'seasons' ? (
        <AdminTabPanel idBase={tabsBase} tab="seasons">
          <Suspense fallback={<AdminSkeleton rows={4} />}>
            <GameSeasonsBlock language={language} onAnnounce={announcer.announce} />
          </Suspense>
        </AdminTabPanel>
      ) : null}
      {active === 'packs' ? (
        <AdminTabPanel idBase={tabsBase} tab="packs">
          <Suspense fallback={<AdminSkeleton rows={4} />}>
            <PacksRegistryBlock
              language={language}
              auditHref={reach.can('canViewAuditLogs') ? `${href(adminListRoute('audit', reach.space))}?family=packs` : null}
              onAnnounce={announcer.announce}
            />
          </Suspense>
        </AdminTabPanel>
      ) : null}
      {active === 'scale' ? null : <AdminAnnouncement text={announcer.text} tone={announcer.tone} />}
    </>
  );
}

export default function AdminEngagementScaleScreen() {
  const language = currentAdminLanguage();
  suspendForAdminInterfaceCatalog(language);

  return (
    <AdminSectionScreen section="engagementScale" language={language} title={translateAdmin(language, 'admin.scale.title')}>
      {(reach) => (
        <div className="grid gap-4" data-admin-screen="engagement-scale">
          <AdminPageHeader
            language={language}
            title={translateAdmin(language, 'admin.scale.title')}
            subtitle={translateAdmin(language, 'admin.scale.subtitle')}
            place={{ section: 'engagementScale' }}
          />
          <AdminOfflineNotice language={language} />
          <EngagementScaleTabs language={language} reach={reach} />
        </div>
      )}
    </AdminSectionScreen>
  );
}
