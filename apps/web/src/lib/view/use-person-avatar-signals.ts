import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { AvatarCircle } from '@/components/avatar-circle-badge';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { statusMoodsQueryOptions, type StatusMoodPost } from '@/lib/api/stories';
import type { BatteryBadge } from '@/lib/battery/battery-view';
import { useBatteryBadge } from '@/lib/battery/use-battery';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import type { PhoneUnreachableBadge } from '@/lib/phone-reachability/phone-reachability-view';
import { usePhoneUnreachableBadge } from '@/lib/phone-reachability/use-phone-reachability';
import { useAvatarCircle } from '@/lib/relations/avatar-circle';
import { currentMoodPosts } from '@/lib/view/story-tray';

/**
 * **CE QU'UNE PERSONNE PORTE SUR SON AVATAR, LU EN UN SEUL ENDROIT** (#25388, demande porteur du 2026-12-21 : partout
 * où un avatar s'affiche, humeur, batterie, présence et cercle se posent par-dessus) — la pastille de cercle, la
 * batterie ou le téléphone injoignable, l'humeur. Chaque signal est un OBSERVATEUR du cache que son hôte remplit
 * (« Mes cercles », les états de batterie, le corpus des humeurs) : aucun avatar ne déclenche une requête, et un
 * signal que la passerelle n'a pas servi à ce lecteur reste absent. La présence n'en fait pas partie : elle a sa
 * propre porte (`usePresenceOfUser`), que l'hôte choisit d'ouvrir ou non.
 *
 * Rendu en props d'`Avatar` : l'hôte les répand AVANT les siennes, qui priment.
 */
export type PersonAvatarSignals = {
  readonly circle?: AvatarCircle;
  readonly battery?: BatteryBadge;
  readonly unreachable?: PhoneUnreachableBadge;
  readonly mood?: string;
  readonly moodPostId?: string;
  /** Une humeur lue ici est celle d'une liste ou d'un fil : immobile (#10528). */
  readonly moodStill?: true;
};

type ServedMood = { readonly emoji: string; readonly postId: string };

/**
 * L'humeur SERVIE d'une personne, lue dans le corpus que le rail, la Lentille et le fil ont déjà chargé — l'observateur
 * est inactif (`enabled: false`) : un écran qui n'a pas ce corpus en cache n'en paie aucune requête.
 */
export function useServedMood(userId: string | undefined, client: QueryClient = appQueryClient): ServedMood | undefined {
  const { data } = useQuery(
    {
      ...statusMoodsQueryOptions(apiDeps),
      staleTime: 60_000,
      enabled: false,
      select: (posts: readonly StatusMoodPost[]): ServedMood | null => {
        const post = userId === undefined ? undefined : currentMoodPosts(posts).get(userId);
        return post?.moodEmoji ? { emoji: post.moodEmoji, postId: post.id } : null;
      },
    },
    client,
  );
  return data ?? undefined;
}

export function usePersonAvatarSignals(
  userId: string | undefined,
  options: { readonly mood?: boolean; readonly language?: InterfaceLanguage; readonly client?: QueryClient } = {},
): PersonAvatarSignals {
  const client = options.client ?? appQueryClient;
  const language = options.language ?? currentInterfaceLanguage();
  const circle = useAvatarCircle(userId, client);
  const battery = useBatteryBadge(userId, language, client);
  const unreachable = usePhoneUnreachableBadge(userId, language, client);
  const mood = useServedMood(options.mood === false ? undefined : userId, client);
  return {
    ...(circle === undefined ? {} : { circle }),
    ...(battery === undefined ? {} : { battery }),
    ...(unreachable === undefined ? {} : { unreachable }),
    ...(mood === undefined ? {} : { mood: mood.emoji, moodPostId: mood.postId, moodStill: true }),
  };
}
