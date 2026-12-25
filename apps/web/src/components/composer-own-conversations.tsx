import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { conversationAttachmentsQueryOptions, type AttachmentFamily, type ConversationMedia } from '@/lib/api/conversation-attachments';
import { mediaHubSearchTerm } from '@/lib/api/conversation-media-hub';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { attachmentSrc } from '@/lib/api/media-url';
import { translate } from '@/lib/i18n-catalog';
import { kernelCategoryOf } from '@/lib/kernel/kernel-incoming';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';
import { useDebouncedValue, useMediaHubIndex } from '@/lib/view/use-media-hub-index';

import { EmptyListing, JoinFailure, ListingEnd, Quiet, useJoining, type OwnPageProps } from './composer-own-parts';
import { CARD, CATEGORY_GLYPHS, FOCUS, INK, INK_2, RankBadge, useKernelText } from './kernel/kernel-parts';

/** Les liens de la conversation ouverte ; une adresse touchée s'écrit dans le message. */
export type OwnLinks = { readonly conversationId: string; readonly deps: ConversationsDeps; readonly onLink: (href: string) => void };

const TYPING_REST_MS = 300;
const ROW = `btn-press flex min-h-11 w-full items-center gap-3 rounded-field px-1 text-start ${FOCUS}`;

const keyOf = ({ id }: ConversationMedia): string => `attachment:${id}`;

function SearchField({ label, value, onChange }: { readonly label: string; readonly value: string; readonly onChange: (value: string) => void }) {
  return (
    <input
      type="search"
      data-own-search
      value={value}
      onInput={(event) => onChange(event.currentTarget.value)}
      onChange={() => undefined}
      placeholder={label}
      aria-label={label}
      enterKeyHint="search"
      className="min-h-11 w-full rounded-full px-4 text-body"
      style={{ backgroundColor: 'var(--color-ios-fill)', color: 'var(--color-ios-ink)' }}
    />
  );
}

function Thumb({ media }: { readonly media: ConversationMedia }) {
  const [isLost, setIsLost] = useState(false);
  const category = kernelCategoryOf(media.mimeType);
  const picture = !isLost && (category === 'IMAGE' || category === 'VIDEO') ? media.thumbnailUrl : null;
  return (
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-field" style={{ ...CARD, ...INK_2 }}>
      {picture === null ? <GlyphSvg glyph={CATEGORY_GLYPHS[category]} size={20} /> : <img src={attachmentSrc(picture)} alt="" loading="lazy" draggable={false} onError={() => setIsLost(true)} className="size-full object-cover" />}
    </span>
  );
}

function MediaRow({ media, rank, isComing, onPress, onKeep }: { readonly media: ConversationMedia; readonly rank: number; readonly isComing: boolean; readonly onPress: () => void; readonly onKeep: (() => void) | null }) {
  const text = useKernelText();
  const press = useHoldOrTap<HTMLButtonElement>({ onTap: onPress, onHold: onKeep });
  const day = new Date(media.postedAt).toLocaleDateString(text.language, { dateStyle: 'medium' });
  const name = media.originalName === '' ? text.say('kernel.web.space.tile', day) : media.originalName;
  const detail = [media.senderName, media.conversationTitle, day].filter((part) => part !== null).join(' · ');
  return (
    <button type="button" data-own-attachment={media.id} aria-pressed={rank > 0} aria-busy={isComing} {...(rank > 0 ? { 'aria-label': `${name}, ${detail}, ${text.say('kernel.web.space.attached', rank)}` } : {})} {...press} {...(onKeep === null ? {} : { 'aria-keyshortcuts': 'Shift+F10', 'aria-description': text.say('kernel.keep.action') })} className={ROW} style={{ outlineColor: 'var(--accent)', WebkitTouchCallout: 'none' }}>
      <Thumb media={media} />
      <span className="grid min-w-0 flex-1">
        <span dir="auto" className="truncate text-body" style={INK}>
          {name}
        </span>
        <span dir="auto" className="truncate text-caption" style={INK_2}>
          {detail}
        </span>
      </span>
      {isComing ? <MeeshyProgressRing label={name} diameter={24} tint={{ solid: 'var(--accent)' }} /> : rank > 0 ? <RankBadge rank={rank} /> : null}
    </button>
  );
}

/** Les médias de toutes mes conversations : une famille, les plus récents d'abord, ou un nom cherché. */
export function ConversationMediaPage({ family, canKeep, ...props }: OwnPageProps & { readonly family: AttachmentFamily | null; readonly canKeep: boolean }) {
  const text = useKernelText();
  const { deps, attached } = props;
  const [typed, setTyped] = useState('');
  const term = useDebouncedValue(typed.trim(), TYPING_REST_MS);
  const options = conversationAttachmentsQueryOptions(deps, { family, term });
  const listing = useInfiniteQuery({ ...options, placeholderData: (previous, query) => (query?.queryKey[2] === family ? previous : undefined) }, deps.client);
  const { coming, hasFailed, join } = useJoining(props);
  const items = options.enabled ? (listing.data?.pages.flatMap((page) => page.items) ?? []) : [];
  const keepOf = (media: ConversationMedia): (() => void) | null => (canKeep ? () => void deps.kernel.keep({ medias: [media] }, 'conversation') : null);
  return (
    <div className="grid content-start gap-3">
      <SearchField label={text.say('kernel.web.space.search')} value={typed} onChange={setTyped} />
      {hasFailed ? <JoinFailure /> : null}
      {!options.enabled ? (
        <Quiet>{text.say('kernel.web.space.hint')}</Quiet>
      ) : items.length > 0 ? (
        <ul className="grid gap-1">
          {items.map((media) => (
            <li key={media.id}>
              <MediaRow media={media} rank={attached.indexOf(keyOf(media)) + 1} isComing={coming.includes(keyOf(media))} onPress={() => void join(media, keyOf(media))} onKeep={keepOf(media)} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyListing listing={listing} empty={term === '' ? text.say('kernel.web.space.none') : translate(text.language, 'media_hub.empty_search', { query: term })} problem="kernel.web.space.error" />
      )}
      {options.enabled ? <ListingEnd listing={listing} problem="kernel.web.space.error" /> : null}
    </div>
  );
}

/** Les liens de la conversation ouverte : la passerelle ne les sert que par conversation. */
export function ConversationLinksPage({ links, client }: { readonly links: OwnLinks; readonly client: OwnPageProps['deps']['client'] }) {
  const text = useKernelText();
  const [typed, setTyped] = useState('');
  const term = mediaHubSearchTerm(useDebouncedValue(typed, TYPING_REST_MS));
  const { query, items } = useMediaHubIndex({ deps: links.deps, conversationId: links.conversationId, kind: 'link', term, client });
  const found = (items ?? []).flatMap((item) => (item.kind === 'link' ? [item] : []));
  return (
    <div className="grid content-start gap-3">
      <SearchField label={text.say('kernel.web.space.searchLinks')} value={typed} onChange={setTyped} />
      {found.length > 0 ? (
        <ul className="grid gap-1">
          {found.map(({ key, host, href }) => (
            <li key={key}>
              <button type="button" data-own-link={href} aria-label={`${text.say('kernel.web.space.addLink')}, ${href}`} onClick={() => links.onLink(href)} className={ROW} style={{ outlineColor: 'var(--accent)' }}>
                <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-field" style={{ ...CARD, ...INK_2 }}>
                  <GlyphSvg glyph={GLYPHS.linkSimple} size={20} />
                </span>
                <span className="grid min-w-0 flex-1" dir="ltr">
                  <span className="truncate text-body" style={INK}>
                    {host}
                  </span>
                  <span className="truncate text-caption" style={INK_2}>
                    {href}
                  </span>
                </span>
                <GlyphSvg glyph={GLYPHS.plus} size={18} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyListing listing={query} empty={term === null ? translate(text.language, 'media_hub.empty', { segment: translate(text.language, 'media_hub.kind.link') }) : translate(text.language, 'media_hub.empty_search', { query: term })} problem="kernel.error.generic" />
      )}
      <ListingEnd listing={query} problem="kernel.error.generic" />
    </div>
  );
}
