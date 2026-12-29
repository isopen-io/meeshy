import { useCallback, useEffect, useState } from 'react';

import { isArriving, type ArrivingFile, type ShownFile, type ShownPayload } from '@/lib/send/arriving-file';
import type { SendSheetRequest } from '@/lib/send/send-sheet-store';

type Shown = { readonly payload: ShownPayload; readonly lost: readonly string[] };

type EditFiles = (edit: (files: readonly ShownFile[]) => readonly ShownFile[]) => void;

const withFiles = (shown: Shown, edit: (files: readonly ShownFile[]) => readonly ShownFile[]): Shown =>
  shown.payload.kind === 'files' ? { ...shown, payload: { kind: 'files', files: edit(shown.payload.files) } } : shown;

/** Le fichier prend la place qu'il tenait ; perdu, il s'en va et son nom reste. Retiré entre-temps, il ne revient pas. */
function landed(shown: Shown, entry: ArrivingFile, file: File | null): Shown {
  if (shown.payload.kind !== 'files' || !shown.payload.files.includes(entry)) return shown;
  if (file !== null) return withFiles(shown, (files) => files.map((held) => (held === entry ? file : held)));
  return { ...withFiles(shown, (files) => files.filter((held) => held !== entry)), lost: [...shown.lost, entry.name] };
}

/** Ce que la feuille montre, au fil de l'arrivée de ses fichiers (#26812), et les noms de ceux qui ne sont pas venus. */
export function useShownPayload(request: SendSheetRequest): Shown & { readonly editFiles: EditFiles } {
  const [shown, setShown] = useState<Shown>({ payload: request.payload, lost: request.lost ?? [] });
  useEffect(() => {
    const announced = request.payload.kind === 'files' ? request.payload.files.filter(isArriving) : [];
    let isOpen = true;
    announced.forEach((entry) => void entry.arriving.then((file) => (isOpen ? setShown((current) => landed(current, entry, file)) : undefined)));
    return () => {
      isOpen = false;
    };
  }, [request]);
  const editFiles = useCallback<EditFiles>((edit) => setShown((current) => withFiles(current, edit)), []);
  return { ...shown, editFiles };
}
