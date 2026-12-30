import { lazy, Suspense, type ComponentType } from 'react';
import { createPortal } from 'react-dom';

import type { PendingAttachment } from '@/lib/send/attachments';

import { OpeningVeil } from './piece-opening';

export type AudioTrimEditorProps = {
  readonly attachment: PendingAttachment;
  readonly onDone: (file: File) => void;
  readonly onCancel: () => void;
};

const ComposerAudioTrim = lazy(() => import('./composer-audio-trim'));

/** « ÉDITER » UN AUDIO EN ATTENTE (#9136) — son éditeur se charge à la demande, sous le voile d'attente. */
export function AudioTrimLayer({ editor: Editor = ComposerAudioTrim, ...props }: AudioTrimEditorProps & { readonly editor?: ComponentType<AudioTrimEditorProps> }) {
  return createPortal(
    <Suspense fallback={<OpeningVeil name={props.attachment.name} onCancel={props.onCancel} />}>
      <Editor {...props} />
    </Suspense>,
    document.body,
  );
}
