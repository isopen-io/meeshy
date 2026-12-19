import { useState } from 'react';

import { MAP_SEARCH_CALM_MS, mapSearchQuery } from '@/lib/map/map-search';

import { useCalm } from './shared-locations-map-support';

export type UnifiedMapSearchState = {
  readonly open: boolean;
  readonly text: string;
  readonly query: string | null;
  readonly servedQuery: string | null;
  readonly openSearch: () => void;
  readonly close: () => void;
  readonly setText: (text: string) => void;
};

export function useUnifiedMapSearch(initialText: string | undefined): UnifiedMapSearchState {
  const initial = mapSearchQuery(initialText ?? '');
  const [open, setOpen] = useState(initial !== null);
  const [text, setText] = useState(initial ?? '');
  const calmText = useCalm(text, MAP_SEARCH_CALM_MS);
  return {
    open,
    text,
    query: open ? mapSearchQuery(text) : null,
    servedQuery: open ? mapSearchQuery(calmText) : null,
    openSearch: () => setOpen(true),
    close: () => {
      setOpen(false);
      setText('');
    },
    setText,
  };
}
