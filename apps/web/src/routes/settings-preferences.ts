import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand/react';

import { performPreferenceEdit, type PreferenceActionDeps } from '@/lib/api/app-preferences-actions';
import { appPreferencesQueryOptions, withPreferenceDefaults, type PreferencesPatch } from '@/lib/api/app-preferences';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type SessionUser } from '@/lib/api/session';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import type { BooleanPreference, PreferencesView } from '@/routes/settings-sections';

const notices = {
  offline: 'settings.offline.body',
  refused: 'settings.save.error',
} as const satisfies Readonly<Record<string, InterfaceCatalogKey>>;

export type PreferenceOutcome = { readonly status: keyof typeof notices | 'saved' };

export const preferenceActionDeps = (): PreferenceActionDeps => ({
  ...apiDeps,
  queryClient: appQueryClient,
  isOnline: () => navigator.onLine,
});

const togglePatch = (key: BooleanPreference, value: boolean): PreferencesPatch => ({ [key]: value });

/**
 * **LES PRÉFÉRENCES SYNCHRONISÉES D'UN ÉCRAN DES RÉGLAGES** (#21807) — l'accueil
 * et ses volets (Notifications, Confidentialité) lisent le même cache persisté,
 * basculent de la même façon (optimiste, défaite sur un refus) et disent l'issue
 * dans la même annonce, qui s'efface d'elle-même.
 */
export function useSettingsPreferences(language: InterfaceLanguage) {
  const online = useOnline();
  const sessionUser: SessionUser | null = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user : null));
  const enabled = apiDeps.source === 'fixtures' || sessionUser !== null;
  const query = useQuery({ ...appPreferencesQueryOptions(apiDeps), enabled }, appQueryClient);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (notice === null) return undefined;
    const handle = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(handle);
  }, [notice]);

  const view: PreferencesView =
    query.data !== undefined ? { kind: 'ready', preferences: withPreferenceDefaults(query.data) } : query.status === 'error' ? { kind: 'error' } : { kind: 'loading' };

  const reportOutcome = (outcome: PreferenceOutcome) => {
    if (outcome.status !== 'saved') setNotice(translate(language, notices[outcome.status]));
  };

  const edit = (patch: PreferencesPatch) => {
    void performPreferenceEdit({ patch, deps: preferenceActionDeps() }).then(reportOutcome);
  };
  const toggle = (key: BooleanPreference, value: boolean) => edit(togglePatch(key, value));

  return { online, sessionUser, enabled, view, notice, setNotice, edit, toggle, reportOutcome, refetch: () => void query.refetch() };
}
