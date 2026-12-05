import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { ApiResult } from '@/lib/api/http';

export type EmailToggle = { readonly checked: boolean; readonly disabled: boolean; readonly onToggle: (enabled: boolean) => void };

export type EmailToggleDeps = {
  readonly queryClient: QueryClient;
  readonly online: boolean;
  readonly enabled?: boolean;
  readonly load: () => Promise<ApiResult<boolean>>;
  readonly save: (enabled: boolean) => Promise<ApiResult<boolean>>;
  readonly onRefused: () => void;
};

export const EMAIL_NOTIFICATIONS_QUERY_KEY = ['me', 'preferences', 'notification.emailEnabled'] as const;

export function useEmailNotificationsToggle(deps: EmailToggleDeps): EmailToggle {
  const { queryClient, online, enabled = true, load, save, onRefused } = deps;
  const query = useQuery(
    {
      queryKey: EMAIL_NOTIFICATIONS_QUERY_KEY,
      queryFn: async () => {
        const result = await load();
        if (!result.ok) throw new Error(result.error);
        return result.data;
      },
      retry: false,
      enabled,
    },
    queryClient,
  );

  const onToggle = (enabled: boolean) => {
    const previous = queryClient.getQueryData<boolean>(EMAIL_NOTIFICATIONS_QUERY_KEY);
    queryClient.setQueryData(EMAIL_NOTIFICATIONS_QUERY_KEY, enabled);
    void save(enabled).then((result) => {
      if (result.ok) {
        queryClient.setQueryData(EMAIL_NOTIFICATIONS_QUERY_KEY, result.data);
        return;
      }
      queryClient.setQueryData(EMAIL_NOTIFICATIONS_QUERY_KEY, previous);
      onRefused();
    });
  };

  return { checked: query.data ?? false, disabled: !online || query.data === undefined, onToggle };
}
