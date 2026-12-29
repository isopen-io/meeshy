import { lazy, Suspense, useRef, useState, type ChangeEvent, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { EntityImageEditProps } from '@/components/entity-image-retouch';
import { StudioOpening } from '@/components/studio-opening';
import { needsServedPreview } from '@/lib/media/heif';

import type { EntityImageFormat } from './entity-image-format';

export type EntityImageEditor = ComponentType<EntityImageEditProps>;

/** La retouche de la capture, chargée au premier choix d'image — jamais avec l'écran. */
const CaptureRetouch: EntityImageEditor = lazy(() => import('@/components/entity-image-retouch'));

/** Le sélecteur s'ouvre : la retouche et son studio arrivent pendant qu'on choisit. */
const warmCaptureRetouch = (): void => {
  void Promise.allSettled([import('@/components/entity-image-retouch'), import('@/routes/story-compose')]);
};

type Editing<F extends EntityImageFormat> = {
  readonly format: F;
  readonly file: File;
  readonly container: Element | null;
  /** Faux tant qu'on ne sait pas si ce navigateur décode le fichier : l'image choisie est déjà à l'écran. */
  readonly ready: boolean;
};

/**
 * **CHOISIR UNE IMAGE D'IDENTITÉ, PUIS LA RETOUCHER** (#17256) — le site
 * unique que « Montre-toi », le profil, la communauté et le groupe partagent :
 * le fichier choisi ouvre la retouche de la capture au format de la cible ;
 * seul ce qu'elle rend part (`deliver`), et Annuler ne rend rien.
 *
 * Un HEIC que ce navigateur ne décode pas (W9, #11315) ne peut pas se peindre
 * dans un canvas : il part tel quel, la passerelle le convertit.
 */
export function useEntityImageEdit<F extends EntityImageFormat>({
  deliver,
  editor = CaptureRetouch,
  undecodable = needsServedPreview,
}: {
  readonly deliver: (format: F, file: File) => void;
  readonly editor?: EntityImageEditor;
  readonly undecodable?: (file: File) => Promise<boolean>;
}): { readonly pick: (format: F, event: ChangeEvent<HTMLInputElement>) => void; readonly warm: () => void; readonly layer: ReactNode } {
  const [editing, setEditing] = useState<Editing<F> | null>(null);
  const chosen = useRef<File | null>(null);
  const close = () => {
    chosen.current = null;
    setEditing(null);
  };

  const pick = (format: F, event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) return;
    const opening: Editing<F> = { format, file, container: input.closest('dialog'), ready: false };
    chosen.current = file;
    setEditing(opening);
    void undecodable(file).then((raw) => {
      if (chosen.current !== file) return;
      if (!raw) return setEditing({ ...opening, ready: true });
      close();
      deliver(format, file);
    });
  };

  const warm = () => {
    if (editor === CaptureRetouch) warmCaptureRetouch();
  };

  const Editor = editor;
  const opening = editing === null ? null : createPortal(<StudioOpening file={editing.file} onCancel={close} />, editing.container ?? document.body);
  const layer =
    editing === null ? null : !editing.ready ? (
      opening
    ) : (
      <Suspense fallback={opening}>
        <Editor
          file={editing.file}
          format={editing.format}
          container={editing.container}
          onDone={(file) => {
            close();
            deliver(editing.format, file);
          }}
          onCancel={close}
        />
      </Suspense>
    );

  return { pick, warm, layer };
}
