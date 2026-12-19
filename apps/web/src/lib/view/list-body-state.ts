export type ListBodyState = 'loading' | 'error' | 'ready';

export function listBodyState(list: { readonly data: unknown; readonly isError: boolean; readonly isFetching: boolean }): ListBodyState {
  if (list.data !== undefined) return 'ready';
  if (list.isError && !list.isFetching) return 'error';
  return 'loading';
}
