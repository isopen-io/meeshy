import { useState, type CSSProperties } from 'react';

import { GlyphSvg } from '@/components/glyph';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepItem } from '@/lib/kernel/kernel-keep-run';

import { CARD, CATEGORY_GLYPHS, FOCUS, INK, INK_2, TAB_NAMES, useKernelText, useThumbnailUrl } from './kernel-parts';

type LineProps = { readonly item: KernelKeepItem; /** Le média, une fois lu : sa vignette, son nom et son dossier ont le dernier mot. */ readonly incoming: KernelIncoming | null };

function Picture({ item, incoming }: LineProps) {
  const read = useThumbnailUrl(incoming?.thumbnail);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const url = read ?? item.picture ?? null;
  return (
    <span aria-hidden="true" className="kernel-thumb grid size-9 shrink-0 place-items-center overflow-hidden rounded-field" style={{ ...CARD, ...INK_2 }}>
      {url === null || url === unreadable ? <GlyphSvg glyph={CATEGORY_GLYPHS[incoming?.category ?? item.category]} size={18} /> : <img src={url} alt="" draggable={false} onError={() => setUnreadable(url)} />}
    </span>
  );
}

function Line({ item, incoming }: LineProps) {
  const text = useKernelText();
  const category = incoming?.category ?? item.category;
  const folder = text.say(TAB_NAMES[category]);
  return (
    <>
      <Picture item={item} incoming={incoming} />
      <span data-kernel-keep-name className="min-w-0 flex-1 truncate text-body font-medium" style={INK}>
        {incoming?.name ?? item.name}
      </span>
      <span className="sr-only">{text.say('kernel.keep.filedIn', folder)}</span>
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1 text-caption" style={INK_2}>
        <GlyphSvg glyph={CATEGORY_GLYPHS[category]} size={14} />
        {folder}
      </span>
    </>
  );
}

/** Ce qu'on ajoute, sous le code (#26100) : vignette, nom, dossier. La liste défile seule, les touches ne bougent pas. */
export function KernelKeepList({ items, incoming, kept, summaryId }: { readonly items: readonly KernelKeepItem[]; /** Le premier de la liste, une fois lu. */ readonly incoming: KernelIncoming | null; readonly kept: number; /** Ce que la feuille annonce en s'ouvrant. */ readonly summaryId: string }) {
  const text = useKernelText();
  const total = kept + items.length;
  const isMany = total > 1;
  return (
    <section className="kernel-keep-list" style={{ '--lines': items.length } as CSSProperties}>
      {isMany ? (
        <p id={summaryId} role="status" className="text-caption font-semibold" style={INK_2}>
          {kept === 0 ? text.count('kernel.keep.mediaCount', total) : text.say('kernel.keep.partial', kept, total)}
        </p>
      ) : null}
      <ul className={`kernel-keep-lines ${FOCUS}`} style={{ outlineColor: 'var(--color-ios-brand)' }} {...(isMany ? { tabIndex: 0, 'aria-labelledby': summaryId } : { id: summaryId })}>
        {items.map((item, index) => (
          <li key={item.id} data-kernel-keep-line={item.id} className="kernel-keep-line">
            <Line item={item} incoming={index === 0 ? incoming : null} />
          </li>
        ))}
      </ul>
    </section>
  );
}
