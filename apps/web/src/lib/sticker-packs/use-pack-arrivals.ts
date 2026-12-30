import { useRef } from 'react';

import { readInOrder } from '@/lib/media/each-bounded';
import { draftItemOf, type DraftItem } from '@/lib/sticker-packs/draft';
import { useMountedState } from '@/lib/view/use-mounted-state';

const READ_AT_ONCE = 3;

/** Une image choisie dont on lit encore le genre : sa ligne existe déjà (#26812). */
export type PackArrival = { readonly id: string; readonly file: File };

/** `add` montre chaque fichier aussitôt et remet son sticker dès qu'il est lu ; `setAside` : les noms de ceux qui n'en feront pas un. */
export function usePackArrivals(onItem: (item: DraftItem) => void) {
  const [arrivals, setArrivals] = useMountedState<readonly PackArrival[]>([]);
  const [setAside, setSetAside] = useMountedState<readonly string[]>([]);
  const counter = useRef(0);

  const add = async (files: readonly File[]): Promise<void> => {
    const chosen = files.map((file) => ({ file, id: `d${(counter.current += 1)}` }));
    setSetAside([]);
    setArrivals((all) => [...all, ...chosen]);
    await readInOrder(chosen, READ_AT_ONCE, ({ file, id }) => draftItemOf(file, new Set(), id), ({ file, id }, item) => {
      if (item === null) setSetAside((names) => [...names, file.name]);
      else onItem(item);
      setArrivals((all) => all.filter((one) => one.id !== id));
    });
  };

  return { arrivals, setAside, add };
}
