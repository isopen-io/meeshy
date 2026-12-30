import { createContext, useCallback, useContext, useState } from 'react';

import type { ContentLinkTarget } from '@meeshy/shared/utils/content-link';

/**
 * **L'ADRESSE QUE LA CARTE REMPLACE REMONTE AU LIBELLÉ** (#21307) — la peau élit la carte dans son texte
 * (`MessageEmbeddedLinkText`), et `aria-label` se pose AU-DESSUS, sur `[data-row]`. Même canal que la phase de
 * révélation (`reveal-phase-channel.tsx`), pour la même raison : deux peaux mémoïsées, un seul chemin. Sans hôte,
 * publier ne fait rien.
 */
type PublishEmbeddedLink = (messageId: string, target: ContentLinkTarget | null) => void;

const PublishContext = createContext<PublishEmbeddedLink>(() => {});

export const EmbeddedLinkChannel = PublishContext.Provider;

export const useEmbeddedLinkPublisher = (): PublishEmbeddedLink => useContext(PublishContext);

const NONE: ReadonlyMap<string, ContentLinkTarget> = new Map();

/** Le registre de l'hôte : ne retient que les liens remplacés, et ne se re-rend que quand l'un d'eux change. */
export function useEmbeddedLinks(): readonly [ReadonlyMap<string, ContentLinkTarget>, PublishEmbeddedLink] {
  const [links, setLinks] = useState(NONE);
  const publish = useCallback<PublishEmbeddedLink>((messageId, target) => {
    setLinks((current) => {
      if (JSON.stringify(current.get(messageId) ?? null) === JSON.stringify(target)) return current;
      const others = [...current].filter(([id]) => id !== messageId);
      return new Map(target === null ? others : [...others, [messageId, target]]);
    });
  }, []);
  return [links, publish] as const;
}
