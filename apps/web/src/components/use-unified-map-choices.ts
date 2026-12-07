import { useState } from 'react';

import { ALL_PUBLICATION_KINDS, type PublicationKind, type PublicationMode } from '@/lib/map/publications';
import type { MapPreferences, MapPreferencesStore } from '@/lib/map/unified-map-preferences';
import { focusAfter, nextMapStyle, nextPublicationMode, toggleKind, WEB_MAP_STYLES, type MapStyle, type UnifiedMapFocus, type UnifiedMapTouch } from '@/lib/map/unified-map-rules';

/**
 * **LES CHOIX DE LA CARTE UNIFIÉE** (#22651, iso `UnifiedMapViewModel` d'iOS) — le focus (ce qu'on touche le choisit),
 * l'affichage des publications et le fond de carte (retenus d'une ouverture à l'autre, sous `try/catch`), et les types
 * allumés par les puces (le dernier ne s'éteint pas). Faire tourner l'affichage est un toucher côté publications : le
 * focus y passe.
 */
export type UnifiedMapChoices = {
  readonly focus: UnifiedMapFocus;
  readonly touched: (touch: UnifiedMapTouch) => void;
  readonly mode: PublicationMode;
  readonly cycleMode: () => void;
  /** Choisir un affichage d'un coup (1, 2, 3 au clavier, #22715) : comme le faire tourner, un toucher côté publications. */
  readonly chooseMode: (mode: PublicationMode) => void;
  readonly style: MapStyle;
  readonly cycleStyle: () => void;
  readonly kinds: ReadonlySet<PublicationKind>;
  readonly toggleKind: (kind: PublicationKind) => void;
};

export function useUnifiedMapChoices({ initialFocus, preferences }: { readonly initialFocus: UnifiedMapFocus; readonly preferences: MapPreferencesStore }): UnifiedMapChoices {
  const [stored] = useState<MapPreferences>(() => preferences.read());
  const [focus, setFocus] = useState<UnifiedMapFocus>(initialFocus);
  const [mode, setMode] = useState<PublicationMode>(stored.mode);
  const [style, setStyle] = useState<MapStyle>(stored.style);
  const [kinds, setKinds] = useState<ReadonlySet<PublicationKind>>(ALL_PUBLICATION_KINDS);
  const chooseMode = (next: PublicationMode): void => {
    setMode(next);
    setFocus('publications');
    preferences.writeMode(next);
  };
  return {
    focus,
    touched: (touch) => setFocus((current) => focusAfter(current, touch)),
    mode,
    cycleMode: () => chooseMode(nextPublicationMode(mode)),
    chooseMode,
    style,
    cycleStyle: () => {
      const next = nextMapStyle(style, WEB_MAP_STYLES);
      setStyle(next);
      preferences.writeStyle(next);
    },
    kinds,
    toggleKind: (kind) => setKinds((current) => toggleKind(current, kind)),
  };
}
