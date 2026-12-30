import type { ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { Bytes } from '@/lib/kernel/bytes';
import type { KernelAdding, KernelAddingQueue } from '@/lib/kernel/kernel-adding';
import { placeOf } from '@/lib/kernel/kernel-kept';
import { isFinalProblem } from '@/lib/kernel/kernel-laws';

import { CARD, CATEGORY_GLYPHS, INK, INK_2, problemText, TextButton, useKernelText, useThumbnailUrl } from './kernel-parts';
import type { KernelReading } from './use-kernel-reading';

const TINT = { solid: 'var(--color-ios-brand)' } as const;

/** Son image dès qu'elle se lit ; `ring` : ce qui se prépare ou part, seul tant qu'il n'y a pas d'image. */
function Picture({ place, thumbnail, ring }: { readonly place: keyof typeof CATEGORY_GLYPHS; readonly thumbnail?: Bytes | undefined; readonly ring: ReactNode }) {
  const url = useThumbnailUrl(thumbnail);
  return (
    <span className="kernel-thumb relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-field" style={INK_2}>
      {url !== null ? <img src={url} alt="" draggable={false} /> : ring === null ? <GlyphSvg glyph={CATEGORY_GLYPHS[place]} size={22} /> : null}
      {ring === null ? null : <span className="absolute inset-0 grid place-items-center">{ring}</span>}
    </span>
  );
}

function Row({ kind, picture, name, children, actions }: { readonly kind: string; readonly picture: ReactNode; readonly name: string; readonly children: ReactNode; readonly actions?: ReactNode }) {
  return (
    <div data-kernel-adding={kind} className="flex flex-wrap items-center gap-x-3 rounded-card px-4 py-2" style={CARD}>
      {picture}
      <span className="grid min-w-0 flex-1 basis-48">
        <span dir="auto" className="truncate text-body" style={INK}>
          {name}
        </span>
        {children}
      </span>
      {actions}
    </div>
  );
}

function ReadingRow({ name, category }: KernelReading) {
  const said = useKernelText().say('kernel.web.reading');
  return (
    <Row kind="reading" name={name} picture={<Picture place={category} ring={<MeeshyProgressRing label={said} diameter={28} tint={TINT} />} />}>
      <span className="text-caption" style={INK_2}>
        {said}
      </span>
    </Row>
  );
}

function AddingRow({ adding: { incoming, state }, queue }: { readonly adding: KernelAdding; readonly queue: KernelAddingQueue }) {
  const text = useKernelText();
  const { clientItemId, name, thumbnail } = incoming;
  const hasImage = thumbnail !== undefined;
  const ring = state.kind === 'sending' ? <MeeshyProgressRing progress={state.fraction} label={text.say('kernel.web.sending')} diameter={28} {...(hasImage ? { tone: 'deep' as const, scrim: true } : { tint: TINT })} /> : null;
  const actions =
    state.kind === 'sending' ? null : (
      <span className="ms-auto flex flex-wrap justify-end">
        {state.kind === 'failed' && !isFinalProblem(state.problem) ? <TextButton onClick={() => queue.retry(clientItemId)}>{text.say('kernel.retry')}</TextButton> : null}
        <TextButton onClick={() => queue.discard(clientItemId)}>{text.say('kernel.web.discard')}</TextButton>
      </span>
    );
  return (
    <Row kind={state.kind} name={name} picture={<Picture place={placeOf(incoming)} thumbnail={thumbnail} ring={ring} />} actions={actions}>
      <span className="text-caption" role={state.kind === 'failed' ? 'alert' : undefined} style={state.kind === 'failed' ? { color: 'var(--color-error)' } : INK_2}>
        {state.kind === 'failed' ? problemText(text, state.problem) : text.say(state.kind === 'waiting' ? 'kernel.web.waiting' : 'kernel.web.sending')}
      </span>
    </Row>
  );
}

/** Ce qui n'est pas encore rangé : en lecture, en route, en attente d'un dossier, ou en échec et on le reprend. */
export function AddingList({ adding, reading }: { readonly adding: KernelAddingQueue; readonly reading: readonly KernelReading[] }) {
  const text = useKernelText();
  const list = useStore(adding.store);
  if (list.length === 0 && reading.length === 0) return null;
  return (
    <section aria-label={text.say('kernel.web.adding')} className="grid gap-2">
      {list.map((one) => (
        <AddingRow key={one.incoming.clientItemId} adding={one} queue={adding} />
      ))}
      {reading.map((one) => (
        <ReadingRow key={one.id} {...one} />
      ))}
    </section>
  );
}
