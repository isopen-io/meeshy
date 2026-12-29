import { type RefObject } from 'react';

import type { KernelText } from '@/lib/i18n-kernel';
import { deviceFileName } from '@/lib/kernel/device-file';
import { kernelCategoryOf, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelCategory } from '@/lib/kernel/kernel-wire';
import { readInOrder } from '@/lib/media/each-bounded';
import { useMountedState } from '@/lib/view/use-mounted-state';

const READ_AT_ONCE = 3;

/** Un fichier choisi que l'appareil n'a pas fini de lire : sa ligne existe déjà (#26812). */
export type KernelReading = { readonly id: string; readonly name: string; readonly category: KernelCategory };

/** `read` montre chaque fichier aussitôt, puis le remet lu, dans l'ordre du choix ; `null` : illisible. L'écran quitté, plus rien ne se lit. */
export function useKernelReading(readFile: (file: File, text: KernelText) => Promise<KernelIncoming>, text: KernelText, isHere: RefObject<boolean>) {
  const [reading, setReading] = useMountedState<readonly KernelReading[]>([]);

  const read = async (files: readonly File[], onRead: (file: File, incoming: KernelIncoming | null) => void): Promise<void> => {
    const rows = files.map((file) => ({ file, id: crypto.randomUUID(), name: deviceFileName(file, text), category: kernelCategoryOf(file.type) }));
    setReading((all) => [...all, ...rows]);
    await readInOrder(rows, READ_AT_ONCE, async ({ file }) => (isHere.current ? readFile(file, text) : null), ({ id, file }, incoming) => {
      onRead(file, incoming);
      setReading((all) => all.filter((one) => one.id !== id));
    });
  };

  return { reading, read };
}
