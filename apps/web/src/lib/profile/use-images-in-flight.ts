import { useCallback, useEffect, useRef, useState } from 'react';

import { browserImageDecode } from '@/lib/media/decoded-swap';
import { needsServedPreview } from '@/lib/media/heif';

/** L'aperçu local d'une image choisie ; `null` quand ce navigateur ne la décode pas (HEIC, #11315). */
export async function localPreview(file: Blob): Promise<string | null> {
  if (file instanceof File && (await needsServedPreview(file))) return null;
  return URL.createObjectURL(file);
}

/** Décodé avant de se montrer (#26814) : l'image en place ne cède pas à une case blanche, le temps d'une image. */
async function paintablePreview(file: Blob): Promise<string | null> {
  const url = await localPreview(file);
  if (url !== null) await browserImageDecode(url);
  return url;
}

export const releaseLocalPreview = (url: string | null): void => {
  if (url !== null && url.startsWith('blob:')) URL.revokeObjectURL(url);
};

/** `preview` absent : l'image servie reste sous le voile. `progress` absent : elle se prépare, rien n'est encore parti. */
export type ImageInFlight = { readonly preview: string | null; readonly progress: number | null };
export type ImagesInFlight<K extends string> = Readonly<Partial<Record<K, ImageInFlight>>>;
export type ImageFlight = { readonly report: (fraction: number) => void; readonly land: () => void };

const WAITING: ImageInFlight = { preview: null, progress: null };

const without = <K extends string>(images: ImagesInFlight<K>, kind: K): ImagesInFlight<K> =>
  Object.fromEntries(Object.entries(images).filter(([key]) => key !== kind)) as ImagesInFlight<K>;

/**
 * LES IMAGES D'IDENTITÉ EN VOL (#26812) — ce que le profil, le groupe, la
 * communauté et l'administration montrent d'une photo qui part : elle est là
 * dès le choix, avant que son aperçu soit lisible.
 */
export function useImagesInFlight<K extends string>(
  preview: (file: Blob) => Promise<string | null> = paintablePreview,
): { readonly images: ImagesInFlight<K>; readonly start: (kind: K, file: Blob) => ImageFlight } {
  const [images, setImages] = useState({} as ImagesInFlight<K>);
  const held = useRef<ReadonlyMap<K, { readonly id: symbol; readonly url: string | null }>>(new Map());

  useEffect(
    () => () => {
      held.current.forEach(({ url }) => releaseLocalPreview(url));
      held.current = new Map();
    },
    [],
  );

  const start = useCallback(
    (kind: K, file: Blob): ImageFlight => {
      const id = Symbol(kind);
      const current = (): boolean => held.current.get(kind)?.id === id;
      const paint = (patch: Partial<ImageInFlight>) => setImages((shown) => ({ ...shown, [kind]: { ...(shown[kind] ?? WAITING), ...patch } }));
      releaseLocalPreview(held.current.get(kind)?.url ?? null);
      held.current = new Map([...held.current, [kind, { id, url: null }]]);
      paint(WAITING);
      void preview(file)
        .catch(() => null)
        .then((url) => {
          if (!current()) return releaseLocalPreview(url);
          held.current = new Map([...held.current, [kind, { id, url }]]);
          paint({ preview: url });
        });
      return {
        report: (fraction) => {
          if (current()) paint({ progress: fraction });
        },
        land: () => {
          if (!current()) return;
          releaseLocalPreview(held.current.get(kind)?.url ?? null);
          held.current = new Map([...held.current].filter(([key]) => key !== kind));
          setImages((shown) => without(shown, kind));
        },
      };
    },
    [preview],
  );

  return { images, start };
}
