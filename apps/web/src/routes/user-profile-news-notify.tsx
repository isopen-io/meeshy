import { useQuery } from '@tanstack/react-query';

import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { unwrap } from '@/lib/api/client';
import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import {
  loadReceptionSettings,
  personSettingsQueryKey,
  setNewsNotify,
  type PersonSettingsDeps,
  type ReceptionSettings,
} from '@/lib/relations/person-settings';
import { personSettingsDeps } from '@/lib/relations/person-settings-reads';
import { useRelationSettingsLive } from '@/lib/relations/settings-changed-live';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';

/**
 * **« NOTIFICATIONS DE SES NOUVEAUTÉS », SUR SA FICHE** (#23368) — iso `ProfileNewsNotifyRow` (iOS, #19433) :
 * une exception par personne au cran par cercle (#14062), servie et écrite par `GET|PUT
 * /relations/:userId/settings` (#19434).
 *
 * - La rangée n'existe que lorsque la passerelle sert `newsNotify` : un serveur antérieur n'en dit rien,
 *   et l'interface ne promet pas ce qu'il ne tient pas.
 * - Optimiste : basculée au geste, rendue à l'état d'avant sur un refus, qui se dit.
 * - Partage la lecture de la fiche avec les coupures de réception : une seule requête, un seul cache,
 *   relu sur mes autres appareils par `relation:settings-changed`. Ouverte avec les rangées de la fiche, elle arrive
 *   dans la même réponse que leurs réglages (`person-settings-reads.ts`, #26646).
 * - L'auteur n'en est jamais prévenu.
 */

const withNews = (settings: ReceptionSettings | undefined, newsNotify: boolean): ReceptionSettings | undefined =>
  settings === undefined ? undefined : { ...settings, newsNotify };

export type ProfileNewsNotifyProps = {
  readonly language: InterfaceLanguage;
  readonly userId: string;
  readonly onNotice: (message: string) => void;
  readonly showsDivider?: boolean;
  readonly deps?: PersonSettingsDeps;
};

export function ProfileNewsNotifyRow({ language, userId, onNotice, showsDivider = false, deps = personSettingsDeps }: ProfileNewsNotifyProps) {
  const ready = useCirclesCatalog(language);
  const key = personSettingsQueryKey(userId);
  useRelationSettingsLive({ client: appQueryClient, watched: { userId, scope: 'person' }, enabled: true });
  const settings = useQuery(
    {
      queryKey: key,
      staleTime: 30_000,
      queryFn: async ({ signal }: { readonly signal?: AbortSignal }) => unwrap(await loadReceptionSettings(deps, userId, signal)),
    },
    appQueryClient,
  );
  const isOn = settings.data?.newsNotify;
  if (!ready || isOn === undefined || isOn === null) return null;

  const toggle = async (): Promise<void> => {
    const next = !isOn;
    await appQueryClient.cancelQueries({ queryKey: key });
    appQueryClient.setQueryData<ReceptionSettings | undefined>(key, (before) => withNews(before, next));
    const result = await setNewsNotify(deps, userId, next);
    if (result.ok) {
      appQueryClient.setQueryData(key, result.data);
      return;
    }
    appQueryClient.setQueryData<ReceptionSettings | undefined>(key, (current) => withNews(current, isOn));
    void appQueryClient.invalidateQueries({ queryKey: key, exact: true });
    onNotice(translateCircles(language, 'circles.settings.newsNotify.failed'));
  };

  return (
    <MeeshyToggleRow
      title={translateCircles(language, 'circles.settings.newsNotify')}
      leading={<GlyphSvg glyph={GLYPHS.bell} size={18} />}
      accessory={{ type: 'toggle', isOn }}
      showsDivider={showsDivider}
      data={{ 'data-profile-card-news': '' }}
      onAction={() => void toggle()}
    />
  );
}
