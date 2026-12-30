import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

export type ListBodyState = 'loading' | 'error' | 'ready';

export function listBodyState(list: { readonly data: unknown; readonly isError: boolean; readonly isFetching: boolean }): ListBodyState {
  if (list.data !== undefined) return 'ready';
  if (list.isError && !list.isFetching) return 'error';
  return 'loading';
}

/** Ce que la liste chargée dit au lecteur d'écran (#5791) : son compte, ou qu'il n'y a rien. */
export function loadedListLabel(count: number, language: InterfaceLanguage): string {
  if (count === 0) return translate(language, 'list.empty');
  return translate(language, count === 1 ? 'community.conversations.one' : 'community.conversations.other', { count: String(count) });
}
