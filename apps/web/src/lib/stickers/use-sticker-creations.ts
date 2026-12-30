import { useEffect, useRef } from 'react';

import type { StickerDefinition, StickerOrigin } from '@meeshy/shared/types/sticker-definition';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { attachmentSrc } from '@/lib/api/media-url';
import { createSticker } from '@/lib/api/stickers';
import { eachBounded } from '@/lib/media/each-bounded';
import { swapPreviewForServed } from '@/lib/media/served-image';

import { prepareStickerSource } from './prepare';
import { useMountedState } from '@/lib/view/use-mounted-state';

/** Une image choisie qui devient un sticker : son aperçu local, et la part MONTÉE (`null` tant qu'on la réduit). */
export type StickerCreation = { readonly id: number; readonly url: string; readonly progress: number | null };

const CREATED_AT_ONCE = 3;

/** Le transport de l'application, qui dit la part montée — posé ici, `createSticker` vivant dans le socle hors ligne. */
function reportingTransport(transport: HttpTransport, onFraction: (fraction: number) => void): HttpTransport {
  const request = <T>(req: HttpRequest): Promise<ApiResult<T>> =>
    transport.request<T>({ ...req, onUploadProgress: (sent, total) => onFraction(total > 0 ? sent / total : 0) });
  return Object.assign((req: HttpRequest) => request(req), { request }) as HttpTransport;
}

const percentOf = (progress: number | null): number | null => (progress === null ? null : Math.round(progress * 100));

/** La même liste quand le pourcentage de cette image n'a pas changé : la feuille ne se redessine pas à chaque paquet. */
const withProgress = (creations: readonly StickerCreation[], id: number, progress: number): readonly StickerCreation[] =>
  creations.some((creation) => creation.id === id && percentOf(creation.progress) !== percentOf(progress))
    ? creations.map((creation) => (creation.id === id ? { ...creation, progress } : creation))
    : creations;

/**
 * LES STICKERS EN COURS DE CRÉATION (#26812) — chaque image choisie est là dès
 * le geste, la dernière en tête comme dans la bibliothèque, et s'efface quand
 * l'image de son sticker est prête à la remplacer (#26814), ou qu'il est refusé. Fermer la feuille n'arrête pas l'envoi.
 */
export function useStickerCreations({
  onCreated,
  onRefused,
}: {
  readonly onCreated: (sticker: StickerDefinition) => void;
  readonly onRefused: (code: string | undefined) => void;
}): { readonly creations: readonly StickerCreation[]; readonly add: (sources: readonly Blob[], origin: StickerOrigin) => Promise<void> } {
  const [creations, setCreations] = useMountedState<readonly StickerCreation[]>([]);
  const shown = useRef<ReadonlySet<string>>(new Set());
  const lastId = useRef(0);

  useEffect(() => () => shown.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const add = async (sources: readonly Blob[], origin: StickerOrigin): Promise<void> => {
    const started = sources.map((source) => {
      lastId.current += 1;
      return { id: lastId.current, url: URL.createObjectURL(source), source };
    });
    shown.current = new Set([...shown.current, ...started.map(({ url }) => url)]);
    setCreations((current) => [...started.map(({ id, url }) => ({ id, url, progress: null })).reverse(), ...current]);
    await eachBounded(started, CREATED_AT_ONCE, async ({ id, url, source }) => {
      const transport = reportingTransport(apiDeps.transport, (progress) => setCreations((current) => withProgress(current, id, progress)));
      const result = await createSticker({ ...apiDeps, transport }, { file: await prepareStickerSource(source), origin });
      const clear = () => {
        setCreations((current) => current.filter((creation) => creation.id !== id));
        shown.current = new Set([...shown.current].filter((held) => held !== url));
      };
      if (result.ok) {
        const sticker = result.data;
        const apply = () => {
          onCreated(sticker);
          clear();
        };
        void swapPreviewForServed({ src: attachmentSrc(sticker.fileUrl), preview: url, isPlain: true, apply });
        return;
      }
      onRefused(result.code);
      clear();
      URL.revokeObjectURL(url);
    });
  };

  return { creations, add };
}
