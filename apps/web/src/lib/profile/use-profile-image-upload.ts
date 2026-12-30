import { useEffect, useRef } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import type { ProfileImageKind } from '@/lib/api/profile';
import type { ImageUpdateOutcome } from '@/lib/api/profile-actions';
import { swapPreviewForServed, type ServedImageDecode } from '@/lib/media/served-image';

import type { ImageUploadProgress } from './image-upload';
import { useImagesInFlight } from './use-images-in-flight';

export type ProfileImageUpdate = (params: {
  readonly kind: ProfileImageKind;
  readonly file: File;
  readonly signal: AbortSignal;
  readonly onProgress: ImageUploadProgress;
}) => Promise<ImageUpdateOutcome>;

type PerKind<T> = Readonly<Partial<Record<ProfileImageKind, T>>>;

export type ProfileImageUploads = {
  /** Ce que l'écran montre à la place de l'image servie, sous le voile de l'envoi. */
  readonly pending: PerKind<string>;
  readonly progress: PerKind<number | null>;
  readonly upload: (kind: ProfileImageKind, file: File, shown: string | null) => Promise<void>;
  readonly cancel: (kind: ProfileImageKind) => void;
};

/**
 * MA PHOTO ET MA BANNIÈRE EN VOL — l'image choisie est là dès le geste, l'issue se dit dès que la passerelle répond,
 * et l'aperçu ne cède la place qu'à une image servie déjà décodée (#26814).
 */
export function useProfileImageUpload(params: {
  readonly update: ProfileImageUpdate;
  readonly onOutcome: (kind: ProfileImageKind, outcome: ImageUpdateOutcome) => void;
  readonly preview?: (file: Blob) => Promise<string | null>;
  readonly decode?: ServedImageDecode;
}): ProfileImageUploads {
  const { update, onOutcome, preview, decode } = params;
  const { images, start } = useImagesInFlight<ProfileImageKind>(preview);
  const controllers = useRef<PerKind<AbortController>>({});
  /** Ce que l'écran montrait au choix : sans aperçu lisible (HEIC, #11315), il reste jusqu'à l'image servie. */
  const replaced = useRef<PerKind<string | null>>({});

  useEffect(() => () => Object.values(controllers.current).forEach((controller) => controller?.abort()), []);

  const upload = async (kind: ProfileImageKind, file: File, shown: string | null): Promise<void> => {
    replaced.current = { ...replaced.current, [kind]: shown };
    const flight = start(kind, file);
    const controller = new AbortController();
    controllers.current = { ...controllers.current, [kind]: controller };
    const outcome = await update({ kind, file, signal: controller.signal, onProgress: flight.report });
    onOutcome(kind, outcome);
    if (outcome.status === 'saved') {
      await swapPreviewForServed({ src: attachmentSrc(outcome.url), signal: controller.signal, isPlain: kind === 'banner', apply: flight.land, ...(decode === undefined ? {} : { decode }) });
    }
    flight.land();
  };

  const { avatar, banner } = images;
  return {
    pending: {
      ...(avatar === undefined ? {} : { avatar: avatar.preview ?? replaced.current.avatar ?? '' }),
      ...(banner === undefined ? {} : { banner: banner.preview ?? replaced.current.banner ?? '' }),
    },
    progress: { avatar: avatar?.progress ?? null, banner: banner?.progress ?? null },
    upload,
    cancel: (kind) => controllers.current[kind]?.abort(),
  };
}
