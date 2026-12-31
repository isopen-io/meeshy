import '@/styles/profile-faces.css';
import { useCallback, useId, useState, type ReactNode } from 'react';

import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PROFILE_TAB_PARAM, resolveProfileTab, type ProfileTabId } from '@/lib/profile/tabs';
import { navigate, useOptionalRoute } from '@/lib/router';

import { PinnedTabs, pinnedTabId, pinnedTabPanelId } from './pinned-tabs';

/**
 * **LA BARRE D'ONGLETS DU PROFIL** (#6330) — `pinnedTabBar`
 * (`UserProfileSheet+Header.swift`) : ses mots et ses pastilles, posés dans la
 * barre commune (`pinned-tabs.tsx`), épinglée en haut du défilement une fois la
 * bannière passée.
 */

const TAB_COPY = {
  posts: { label: 'userProfile.tab.posts' },
  conversations: { label: 'userProfile.tab.conversations' },
  details: { label: 'userProfile.tab.details' },
} as const satisfies Readonly<Record<ProfileTabId, { readonly label: InterfaceCatalogKey }>>;

export function ProfileTabs<T extends ProfileTabId>({
  language,
  tabs,
  active,
  onChange,
  idBase,
  accent = 'var(--color-ios-brand)',
  badges = {},
}: {
  readonly language: InterfaceLanguage;
  readonly tabs: readonly T[];
  readonly active: T;
  readonly onChange: (tab: T) => void;
  readonly idBase: string;
  readonly accent?: string;
  /** Une pastille par onglet (« 3 » demandes en attente), avec ce qu'elle dit au lecteur d'écran. */
  readonly badges?: Partial<Record<T, { readonly text: string; readonly label: string }>>;
}) {
  return (
    <PinnedTabs
      label={translate(language, 'userProfile.tabs.label')}
      tabs={tabs.map((id) => ({ id, label: translate(language, TAB_COPY[id].label), badge: badges[id] }))}
      active={active}
      onChange={onChange}
      idBase={idBase}
      accent={accent}
      marker="profile"
      className="-mx-4"
    />
  );
}

/** Le panneau d'un onglet, nommé par lui. Seul le panneau actif est monté. */
export function ProfileTabPanel({
  idBase,
  tab,
  children,
}: {
  readonly idBase: string;
  readonly tab: ProfileTabId;
  readonly children: ReactNode;
}) {
  return (
    <div role="tabpanel" id={pinnedTabPanelId(idBase, tab)} aria-labelledby={pinnedTabId(idBase, tab)} data-profile-panel={tab} className="grid gap-6">
      {children}
    </div>
  );
}

/**
 * L'onglet ouvert, lu dans `?tab=` et réécrit EN PLACE (`replace`) : changer
 * d'onglet n'empile pas d'entrée d'historique — le retour arrière quitte la
 * fiche, comme sur iOS. Hors routeur (un témoin monte la vue seule), l'onglet
 * vit dans l'état local de l'hôte et l'adresse n'est pas touchée.
 */
export function useProfileTab<T extends ProfileTabId>({
  offered,
  fallback,
}: {
  readonly offered: readonly T[];
  readonly fallback: T;
}): readonly [T, (tab: T) => void, string] {
  const route = useOptionalRoute();
  const [local, setLocal] = useState<T | null>(null);
  const idBase = useId();
  const requested = route === null ? local : route.search.get(PROFILE_TAB_PARAM);
  const active = resolveProfileTab({ requested, offered, fallback });
  const select = useCallback(
    (tab: T) => {
      setLocal(tab);
      if (route === null) return;
      const next = new URLSearchParams(route.search);
      if (tab === fallback) next.delete(PROFILE_TAB_PARAM);
      else next.set(PROFILE_TAB_PARAM, tab);
      const chain = next.toString();
      navigate(`${window.location.pathname}${chain === '' ? '' : `?${chain}`}`, true);
    },
    [fallback, route],
  );
  return [active, select, idBase] as const;
}
