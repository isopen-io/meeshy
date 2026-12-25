import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import type { KernelText } from '@/lib/i18n-kernel';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import type { KernelEntry } from '@/lib/kernel/kernel-library';
import type { KernelLinkReader } from '@/lib/kernel/kernel-link-reader';
import { cardStateAt, createKernelLiveLinks, liveKeyOf, type KernelLinkCard, type KernelLinkState, type KernelLiveLinks } from '@/lib/kernel/kernel-live-links';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';

import { CARD, FOCUS, INK, INK_2, kindName, rankSaid, SelectionMark, useBlobUrl, useKernelText } from './kernel-parts';

/** Les liens lus en direct vivent le temps de l'écran qui les montre. */
export function useLiveLinks(reader: KernelLinkReader): KernelLiveLinks {
  const languages = useRef<readonly string[]>([]);
  languages.current = useDisplayLanguages();
  const [links] = useState(() => createKernelLiveLinks({ now: Date.now, card: (link, signal) => reader.card(link, { languages: languages.current, signal }), picture: reader.picture }));
  useEffect(() => links.leave, [links]);
  return links;
}

const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** L'échéance passe pendant que la carte est à l'écran : elle se ferme à l'heure. */
function useStateNow(card: KernelLinkCard | null): KernelLinkState | null {
  const [, turn] = useState(0);
  const endsAt = card?.state === 'shown' ? card.ends?.atMs ?? null : null;
  useEffect(() => {
    if (endsAt === null) return;
    const timer = setTimeout(() => turn((count) => count + 1), Math.min(Math.max(endsAt - Date.now(), 0), LONGEST_TIMER_MS));
    return () => clearTimeout(timer);
  }, [endsAt]);
  return card === null ? null : cardStateAt(card, Date.now());
}

export type BookmarkLine = { readonly title: string; readonly detail: string; readonly gesture: 'open' | 'retry' | null };

/** Ce que dit la carte, le même qu'iOS (`KernelBookmarkCard.Line`). `opens` : ici, toucher ouvre. */
export function bookmarkLine(text: KernelText, link: KernelLinkTarget, state: KernelLinkState, card: KernelLinkCard, opens: boolean): BookmarkLine {
  const kind = text.say(kindName(link));
  if (state === 'shown' && card.state === 'shown') return { title: card.title || kind, detail: [kind, card.excerpt].filter(Boolean).join(' · '), gesture: opens ? 'open' : null };
  switch (state) {
    case 'deleted':
      return { title: text.say('kernel.bookmark.deleted'), detail: '', gesture: null };
    case 'signedOut':
      return { title: text.say('kernel.bookmark.signedOut'), detail: '', gesture: null };
    case 'unavailable':
      return { title: text.say(link.kind === 'post' ? 'kernel.bookmark.unavailable' : 'kernel.bookmark.community.unavailable'), detail: text.say('kernel.retry'), gesture: 'retry' };
    case 'unreachable':
      return { title: text.say('kernel.bookmark.unreachable'), detail: text.say('kernel.retry'), gesture: 'retry' };
    default:
      return { title: kind, detail: opens ? text.say('kernel.keep.open') : '', gesture: opens ? 'open' : null };
  }
}

type BookmarkCellProps = {
  readonly entry: KernelEntry;
  readonly link: KernelLinkTarget;
  readonly links: KernelLiveLinks;
  readonly rank: number | null;
  /** Pendant une sélection, toucher coche. */
  readonly onPress?: () => void;
  readonly onHold?: () => void;
  /** Absent, le lien se lit et ne s'ouvre pas : le (+) d'une conversation. */
  readonly onOpen?: () => void;
};

function Face({ picture, isMuted, link }: { readonly picture: Blob | null; readonly isMuted: boolean; readonly link: KernelLinkTarget }) {
  const url = useBlobUrl(picture);
  return (
    <span aria-hidden="true" className="kernel-thumb grid size-11 shrink-0 place-items-center overflow-hidden rounded-field" style={{ backgroundColor: 'var(--color-ios-surface)', color: isMuted ? 'var(--color-ios-ink-2)' : 'var(--color-ios-brand)' }}>
      {url === null ? <GlyphSvg glyph={link.kind === 'community' && !isMuted ? GLYPHS.users : GLYPHS.linkSimple} size={22} /> : <img src={url} alt="" draggable={false} />}
    </span>
  );
}

/** Un lien gardé (#26059), lu en direct quand sa carte paraît : ce qu'il désigne aujourd'hui, jamais une copie. */
export function BookmarkCell({ entry, link, links, rank, onPress, onHold, onOpen }: BookmarkCellProps) {
  const text = useKernelText();
  const row = useRef<HTMLDivElement>(null);
  const live = useStore(links.store, (all) => all[liveKeyOf(link)]);
  const card = live?.card ?? null;
  const state = useStateNow(card);
  useEffect(() => {
    if (row.current === null || typeof IntersectionObserver === 'undefined') return links.see(link);
    const watcher = new IntersectionObserver((seen) => seen.some(({ isIntersecting }) => isIntersecting) && links.see(link));
    watcher.observe(row.current);
    return () => watcher.disconnect();
  }, [links, liveKeyOf(link)]);

  const line = card === null || state === null ? null : bookmarkLine(text, link, state, card, onOpen !== undefined);
  const gestures = { open: onOpen, retry: () => links.retry(link) };
  const act = rank !== null ? onPress : line?.gesture == null ? undefined : gestures[line.gesture];
  const press = useHoldOrTap<HTMLElement>({ onTap: () => act?.(), onHold: onHold ?? null });
  const day = new Date(entry.manifest.addedAtMs).toLocaleDateString(text.language, { dateStyle: 'medium' });
  const said = rankSaid(text, rank);
  const isMuted = state !== null && state !== 'shown' && state !== 'opensElsewhere';
  // Pendant la relecture, la carte reste le bouton qui l'a demandée : le focus y reste.
  const Row = act === undefined && line !== null ? 'div' : 'button';
  return (
    <div ref={row}>
      <Row {...(Row === 'div' ? {} : { type: 'button' as const, 'aria-pressed': rank === null ? undefined : rank > 0 })} data-kernel-entry={entry.id} data-kernel-link={state ?? 'reading'} {...press} className={`${act === undefined ? '' : 'btn-press-fade '}flex w-full items-center gap-3 rounded-card px-4 py-3 text-start ${FOCUS}`} style={{ ...CARD, minHeight: 60, outlineColor: 'var(--color-ios-brand)' }}>
        {rank === null ? <Face picture={state === 'shown' ? live?.picture ?? null : null} isMuted={isMuted} link={link} /> : <SelectionMark rank={rank} />}
        {line === null ? (
          <span aria-busy="true" className="grid min-w-0 flex-1">
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.7 }} />
            <span className="sr-only">{text.say(kindName(link))}</span>
          </span>
        ) : (
          <span className="grid min-w-0 flex-1">
            <span dir="auto" className="truncate text-body font-medium" style={isMuted && line.gesture === null ? INK_2 : INK}>
              {line.title}
            </span>
            <span dir="auto" className="truncate text-caption" style={INK_2}>
              {[day, line.detail].filter(Boolean).join(' · ')}
            </span>
          </span>
        )}
        {said === null ? null : <span className="sr-only">{said}</span>}
      </Row>
    </div>
  );
}
