import { useEffect, useMemo, useState } from 'react';

import {
  EMPTY_WAND_COMBO,
  WAND_OFFER_EVERYTHING,
  comboCount,
  recordedRecents,
  showsOptionsBar,
  toggledCombo,
  wandRows,
  withEphemeralSeconds,
  type WandCombo,
  type WandPage,
  type WandRow,
} from '@/lib/send/composer-wand';
import { deviceWandRecents, type WandRecentsStore } from '@/lib/send/wand-recents-store';

import { impact } from './haptics';
import type { ComposerProtection } from './use-composer-protection';

/**
 * LA BAGUETTE (#24424, § E) — le menu qui remplace la rangée d'outils : ses pages, ses lignes (loi pure `wandRows`),
 * la barre d'options de l'éphémère, et les trois dernières combinaisons de la conversation, gardées sur l'appareil.
 *
 * Ce crochet ne possède aucune protection : il APPLIQUE ses choix à `useComposerProtection`, seule source de ce qui
 * part. Une bascule imposée par la citation (verrou) ne s'écrit jamais.
 */
export type ComposerWand = {
  readonly open: boolean;
  readonly page: WandPage;
  readonly rows: readonly WandRow[];
  readonly count: number;
  readonly optionsBar: boolean;
  readonly toggle: () => void;
  readonly close: () => void;
  readonly onRow: (row: WandRow) => void;
  readonly reapply: (() => void) | null;
  readonly setEphemeralSeconds: (seconds: number | null) => void;
  readonly recordSent: () => void;
};

const NO_SCOPE = 'composer';

export function useComposerWand(input: {
  readonly protection: ComposerProtection;
  readonly scope: string | undefined;
  readonly store?: WandRecentsStore;
}): ComposerWand {
  const { protection } = input;
  const scope = input.scope ?? NO_SCOPE;
  const store = useMemo(() => input.store ?? deviceWandRecents(), [input.store]);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<WandPage>('root');
  const [recents, setRecents] = useState<readonly WandCombo[]>(() => store.recents(scope));
  useEffect(() => setRecents(store.recents(scope)), [store, scope]);

  const close = () => {
    setOpen(false);
    setPage('root');
  };
  const apply = (combo: WandCombo) => protection.apply(combo);
  const last = recents[0];

  return {
    open,
    page,
    rows: wandRows({ page, current: protection.shown, recents, offer: WAND_OFFER_EVERYTHING, locks: protection.locks }),
    count: comboCount(protection.shown),
    optionsBar: showsOptionsBar({ menuOpen: open, current: protection.shown }) && !protection.locks.ephemeral,
    toggle: () => (open ? close() : setOpen(true)),
    close,
    onRow: (row) => {
      if (row.kind === 'toggle') {
        if (row.locked) return;
        impact('light');
        apply(toggledCombo(row.effect, protection.own));
        return;
      }
      if (row.kind === 'submenu') return setPage(row.page);
      if (row.kind === 'back') return setPage('root');
      /* « Tout effacer » et un récent APPLIQUENT puis FERMENT, comme le menu système d'iOS : la ligne « Tout effacer »
         disparaît avec la combinaison, et le focus ne doit pas tomber avec elle (revue de #24570). */
      if (row.kind === 'clearAll' || row.kind === 'recent') {
        apply(row.kind === 'clearAll' ? EMPTY_WAND_COMBO : row.combo);
        close();
      }
    },
    reapply: last === undefined ? null : () => apply(last),
    setEphemeralSeconds: (seconds) => apply(withEphemeralSeconds(protection.own, seconds)),
    recordSent: () => {
      store.record(protection.own, scope);
      setRecents((current) => recordedRecents(protection.own, current));
    },
  };
}
