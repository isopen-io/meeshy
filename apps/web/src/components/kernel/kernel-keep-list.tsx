import { GlyphSvg } from '@/components/glyph';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import { placeOf } from '@/lib/kernel/kernel-kept';
import type { KernelKeptPreview } from '@/lib/kernel/kernel-kept-preview';

import { dayOf, kindOf } from './kernel-kept-list';
import { CARD, CATEGORY_GLYPHS, DetailLine, FOCUS, INK, INK_2, TAB_NAMES, useKernelText, useThumbnailUrl } from './kernel-parts';

type LineProps = { readonly item: KernelKeepItem; /** Le média, une fois lu : sa vignette, son nom et son dossier ont le dernier mot. */ readonly incoming: KernelIncoming | null };

function Picture({ item, incoming }: LineProps) {
  const url = useThumbnailUrl(incoming?.thumbnail);
  return (
    <span aria-hidden="true" className="kernel-thumb grid size-9 shrink-0 place-items-center overflow-hidden rounded-field" style={{ ...CARD, ...INK_2 }}>
      {url === null ? <GlyphSvg glyph={CATEGORY_GLYPHS[placeOf(incoming ?? item)]} size={18} /> : <img src={url} alt="" draggable={false} />}
    </span>
  );
}

const GOES = {
  text: 'kernel.kept.goes.text',
  photo: 'kernel.kept.goes.photo',
  video: 'kernel.kept.goes.video',
  voice: 'kernel.kept.goes.voice',
  file: 'kernel.kept.goes.file',
  several: 'kernel.kept.goes.several',
} as const;

/** Un message (#26055) : qui, quand, quoi, et tout ce qui se range avec lui ; dit d'emblée, sans attendre ses fichiers. */
function MessageLine({ message, hasOwnCode }: { readonly message: KernelKeptPreview; readonly hasOwnCode: boolean }) {
  const text = useKernelText();
  const { glyph, name } = kindOf(text, message.messageType);
  const day = dayOf(text, message.sentAt);
  return (
    <>
      <span aria-hidden="true" className="kernel-thumb grid size-9 shrink-0 place-items-center rounded-field" style={{ ...CARD, ...INK_2 }}>
        <GlyphSvg glyph={glyph} size={18} />
      </span>
      <span className="grid min-w-0 flex-1">
        <span data-kernel-keep-name dir="auto" className="truncate text-body font-medium" style={INK}>
          {message.author || text.say('kernel.kept.author.unknown')}
        </span>
        {message.excerpt === null ? <DetailLine facts={`${day} · ${name}`} /> : <DetailLine facts={day} excerpt={message.excerpt} />}
        <span className="text-caption" style={INK_2}>
          {text.say(GOES[message.shape], message.pieces)}
        </span>
        {hasOwnCode ? <span className="text-caption" style={INK_2}>{text.say('kernel.kept.opensWithKernelCode')}</span> : null}
      </span>
    </>
  );
}

function Line({ item, incoming }: LineProps) {
  const text = useKernelText();
  const place = placeOf(incoming ?? item);
  const folder = text.say(TAB_NAMES[place]);
  const limit = item.link !== undefined ? 'kernel.bookmark.linkOnly' : item.pieceOnly === true ? 'kernel.kept.goes.pieceOnly' : null;
  return (
    <>
      <Picture item={item} incoming={incoming} />
      <span className="grid min-w-0 flex-1">
        <span data-kernel-keep-name dir="auto" className="truncate text-body font-medium" style={INK}>
          {incoming?.name ?? item.name}
        </span>
        {limit === null ? null : (
          <span className="text-caption" style={INK_2}>
            {text.say(limit)}
          </span>
        )}
      </span>
      <span className="sr-only">{text.say('kernel.keep.filedIn', folder)}</span>
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1 text-caption" style={INK_2}>
        <GlyphSvg glyph={CATEGORY_GLYPHS[place]} size={14} />
        <span className="kernel-keep-folder">{folder}</span>
      </span>
    </>
  );
}

/** Ce que le lecteur d'écran dit d'un lot avant le code : son nombre et ses premiers médias. La liste a les autres. */
const SPOKEN = 5;
const lineId = (summaryId: string, index: number): string => `${summaryId}-${index}`;
export const spokenIds = (summaryId: string, waiting: number, kept: number): string =>
  [...(kept + waiting > 1 ? [summaryId] : []), ...Array.from({ length: Math.min(waiting, SPOKEN) }, (_, index) => lineId(summaryId, index))].join(' ');

/** Ce qu'on ajoute, sous le code (#26100) : vignette, nom, dossier. La liste défile seule, les touches ne bougent pas. */
export function KernelKeepList({ items, hasOwnCode, incoming, kept, summaryId }: { readonly items: readonly KernelKeepItem[]; /** Un des dossiers où iraient ses pièces a son propre code : un message entier s'ouvre pourtant avec celui du Kernel. */ readonly hasOwnCode: (item: KernelKeepItem) => boolean; /** Le premier de la liste, une fois lu. */ readonly incoming: KernelIncoming | null; readonly kept: number; /** Ce que la feuille annonce en s'ouvrant. */ readonly summaryId: string }) {
  const text = useKernelText();
  const total = kept + items.length;
  const isMany = total > 1;
  return (
    <section className="kernel-keep-list">
      {isMany ? (
        <p id={summaryId} role="status" className="text-caption font-semibold" style={INK_2}>
          {kept === 0 ? text.count('kernel.keep.mediaCount', total) : text.say('kernel.keep.partial', kept, total)}
        </p>
      ) : null}
      <ul className={`kernel-keep-lines ${FOCUS}`} style={{ outlineColor: 'var(--color-ios-brand)' }} {...(isMany ? { tabIndex: 0, 'aria-labelledby': summaryId } : {})}>
        {items.map((item, index) => (
          <li key={item.id} id={lineId(summaryId, index)} data-kernel-keep-line={item.id} className="kernel-keep-line">
            {item.message === undefined ? <Line item={item} incoming={index === 0 ? incoming : null} /> : <MessageLine message={item.message} hasOwnCode={hasOwnCode(item)} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
