import { useQuery, type QueryClient } from '@tanstack/react-query';
import { memo, useState } from 'react';

import type { LocalTimeEmitterSettings } from '@meeshy/shared/types/local-time';

import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { LOCAL_TIME_EMITTER_SETTINGS_QUERY_KEY, loadLocalTimeEmitterSettings, saveLocalTimeEmitterSettings, type LocalTimeDeps } from '@/lib/api/local-time';
import { appQueryClient } from '@/lib/api/query-client';
import { translateLocalTime, useLocalTimeCatalog } from '@/lib/i18n-local-time-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useLocalTimeDetail } from '@/lib/local-time/use-local-time';

import { SwitchRow } from './conversation-settings-section';
import { SECTION_INK, SECTION_INK_2 } from './grouped-section';
import { LocalTimeGlyph } from './local-time-glyph';

/**
 * **L'HEURE LOCALE D'UN AMI DANS LA FICHE, LE PROFIL ET « MOI »** (#18739, TEL-03) — même forme qu'« en appel »
 * (`phone-call-panel.tsx`, #18753), sans réglage par personne : un fuseau se partage avec tous les Amis à la fois.
 *
 * - **La ligne** « Heure locale · 3:10 (UTC+9) » n'existe que quand le fuseau est servi ET que son décalage diffère du
 *   mien à l'instant (`timeZonesDiffer`). Sinon rien : la même heure n'a rien à dire.
 * - **Mon partage** (`/me`) : « Partager mon heure locale avec mes Amis », pour tous à la fois, activé par défaut.
 *   OPTIMISTE : il bascule au geste, revient en arrière si le serveur refuse, et le dit.
 */

type ViewOptions = { readonly client?: QueryClient; readonly mine?: string | null };

const viewOptions = ({ client = appQueryClient, mine }: ViewOptions) => ({ client, ...(mine === undefined ? {} : { mine }) });

export const LocalTimeDetailRow = memo(function LocalTimeDetailRow({ language, detail }: { readonly language: InterfaceLanguage; readonly detail: string }) {
  const label = translateLocalTime(language, 'localTime.detail.title');
  return (
    <div role="group" aria-label={`${label} · ${detail}`} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span aria-hidden="true" style={{ color: SECTION_INK_2 }}>
        <LocalTimeGlyph size={18} />
      </span>
      <span data-local-time-label="" className="text-body" style={{ color: SECTION_INK }}>
        {label}
      </span>
      <span data-local-time-value="" className="ms-auto text-body font-semibold tabular-nums" style={{ color: SECTION_INK }}>
        {detail}
      </span>
    </div>
  );
});

/** La ligne de la fiche d'un DIRECT ; la même heure, ou aucun fuseau servi : rien. */
export function ConversationLocalTimeSection({ userId, language, ...options }: { readonly userId: string; readonly language: InterfaceLanguage } & ViewOptions) {
  const detail = useLocalTimeDetail(userId, language, viewOptions(options));
  if (detail === undefined) return null;
  return (
    <div className="px-4 pb-6" data-conversation-local-time="">
      <div className="rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
        <LocalTimeDetailRow language={language} detail={detail} />
      </div>
    </div>
  );
}

/** La même ligne, sur le PROFIL de l'Ami. */
export function ProfileLocalTimeRow({ language, person, ...options }: { readonly language: InterfaceLanguage; readonly person: { readonly id: string } } & ViewOptions) {
  const detail = useLocalTimeDetail(person.id, language, viewOptions(options));
  if (detail === undefined) return null;
  return (
    <div data-profile-local-time="" className="rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <LocalTimeDetailRow language={language} detail={detail} />
    </div>
  );
}

type SettingsProblemKey = 'localTime.settings.failed' | 'localTime.settings.offline';

const settingsFailure = (result: ApiResult<unknown>): SettingsProblemKey => (!result.ok && result.status === 0 ? 'localTime.settings.offline' : 'localTime.settings.failed');

function useEmitterSettings(deps: LocalTimeDeps, client: QueryClient) {
  const queryKey = LOCAL_TIME_EMITTER_SETTINGS_QUERY_KEY;
  const query = useQuery({ queryKey, queryFn: async ({ signal }) => unwrap(await loadLocalTimeEmitterSettings(deps, signal)) }, client);
  const [problem, setProblem] = useState<SettingsProblemKey | null>(null);
  const save = async (sharingEnabled: boolean): Promise<void> => {
    const before = client.getQueryData<LocalTimeEmitterSettings>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    void client.cancelQueries({ queryKey });
    client.setQueryData<LocalTimeEmitterSettings>(queryKey, { sharingEnabled });
    const result = await saveLocalTimeEmitterSettings(deps, sharingEnabled);
    if (result.ok) return void client.setQueryData<LocalTimeEmitterSettings>(queryKey, result.data);
    client.setQueryData<LocalTimeEmitterSettings>(queryKey, before);
    void client.invalidateQueries({ queryKey, exact: true });
    setProblem(settingsFailure(result));
  };
  return { settings: query.data ?? null, problem, save };
}

/**
 * Mon partage (`/me`), en une ligne : il se range dans la carte « Mon téléphone » (`MeBatterySection`), si bien que
 * `/me` ne gagne ni titre ni question. Couper ici efface mon heure chez tous mes Amis.
 */
export function MeLocalTimeRow({ language, deps = apiDeps, client = appQueryClient }: { readonly language: InterfaceLanguage; readonly deps?: LocalTimeDeps; readonly client?: QueryClient }) {
  const ready = useLocalTimeCatalog(language);
  const { settings, problem, save } = useEmitterSettings(deps, client);
  if (!ready || settings === null) return null;
  return (
    <>
      <SwitchRow label={translateLocalTime(language, 'localTime.global.short')} checked={settings.sharingEnabled} onChange={(on) => void save(on)} marker="data-local-time-global" />
      <span data-local-time-settings-problem={problem ?? ''} role="alert" className="px-3 text-caption" style={{ color: 'var(--color-error)' }}>
        {problem === null ? '' : translateLocalTime(language, problem)}
      </span>
    </>
  );
}
