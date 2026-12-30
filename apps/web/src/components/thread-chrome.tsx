import '@/styles/thread-notice.css';

import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';

import { Avatar } from './avatar';
import { Glyph, GlyphSvg, type GlyphShape } from './glyph';
import { GLYPHS } from './glyphs';
import { COMPOSER_GLYPHS } from './glyphs-composer';
import { MeeshyGlass } from './kit/meeshy-glass-tone';
import { ThreadScrollVoice } from './thread-scroll-voice';
import { TypingDots } from './typing-dots';
import { attachmentSrc } from '@/lib/api/media-url';
import type { TypingEntry } from '@/lib/api/typing-store';
import { initialsOf } from '@/lib/view/conversation';
import { LAYER_MOTION_MS, useLayerPresence } from '@/lib/view/layer-presence';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { PILL_MORPH_MS, pillMorphKeyframes, type PillSize } from '@/lib/view/scroll-pill-morph';
import { interfaceTypingFormatter, typingAnnouncement } from '@/lib/view/typing-roster';
import type { UnreadAttachmentKind, UnreadAttachmentPreview, UnreadCall, UnreadVoice } from '@/lib/view/unread-below';
import type { ListPaginationState } from '@/lib/lens/pagination';
import type { ThreadLoadSignal } from '@/lib/view/thread-load-signal';
import { lastMessageLine, scrollToBottomLabel, unreadHeadline } from '@/lib/view/thread-chrome';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * LA PILULE DE JOUR COLLANTE — miroir `MessageDayStickyOverlay.swift` /
 * `MessageDaySeparator.swift` : hors flux, ancrée sous l'en-tête
 * (`--day-pill-top`, `reading-mode/metrics.ts::chromeStyleVars`), RESTE
 * pendant le geste (`MessageListViewController.swift:597-605`, « le
 * sticker de date RESTE »), masquée seulement quand l'en-tête est DÉPLIÉ.
 * S'EFFACE AU REPOS (#6101) : posée sous la bande, elle recouvrait le nom
 * d'auteur de la première rangée lisible d'un fil immobile — sa visibilité
 * suit le défilement utilisateur (`lib/view/day-pill-reveal.ts`,
 * `thread-scene.css`), son montage reste décidé ici.
 * `role="heading"` porté par le NŒUD visible — même dispositif que
 * `.accessibilityAddTraits(.isHeader)` côté iOS : c'est un repère de
 * navigation, jamais un texte décoratif à masquer du lecteur d'écran.
 */
export function DayPill({ label, headerExpanded }: { readonly label: string | null; readonly headerExpanded: boolean }) {
  if (label === null) return null;
  return (
    /* `pointer-events-none` sur le CONTENEUR, pas seulement sur la capsule —
       miroir `.allowsHitTesting(false)` posé sur TOUT l'overlay
       (`MessageDayStickyOverlay.swift:69`). Mesuré pendant la revue de #5774 :
       sans lui, cette bande `inset-x-0` de 32 px de haut RÉPONDAIT à
       `elementFromPoint` sur toute la largeur et volait le tap de la bulle qui
       passe dessous — un contrôle rendu inerte par un voisin invisible, le
       défaut que `check-reading-mode.mjs` §6 nomme déjà. */
    <div
      className="thread-day-pill pointer-events-none absolute inset-x-0 z-10 flex justify-center"
      {...(headerExpanded ? { 'data-hidden': '', 'aria-hidden': true } : {})}
    >
      <span
        {...(headerExpanded ? {} : { role: 'heading', 'aria-level': 2 })}
        className="glass glass-card rounded-chip px-3 py-1.5 text-time font-semibold"
        style={{
          color: 'var(--color-day-ink)',
          border: '0.5px solid var(--color-day-hairline)',
        }}
      >
        {label}
      </span>
    </div>
  );
}

type ScrollToBottomProps = {
  readonly visible: boolean;
  readonly unreadCount: number;
  readonly senderName?: string | null;
  readonly previewText?: string | null;
  readonly onClick: () => void;
  readonly loading?: { readonly kind: ThreadLoadSignal; readonly text: string } | null;
  readonly attachment?: UnreadAttachmentPreview | null;
  /** Le vocal non lu qui s'écoute depuis la pastille (#21803). */
  readonly voice?: UnreadVoice | null;
  /** L'appel non vu, montré par son glyphe (#21803). */
  readonly call?: UnreadCall | null;
  readonly typists?: readonly TypingEntry[];
  readonly typistAvatarOf?: ((userId: string) => string | undefined) | undefined;
};

/**
 * LE BOUTON « DÉFILER VERS LE BAS » — miroir
 * `ConversationView+ScrollIndicators.swift` /
 * `ConversationScrollControlsView.swift`. `visible` gouverne le MONTAGE
 * (jamais un `opacity: 0` qui laisserait une cible fantôme sous les 44 pt
 * du composeur) ; il sort avec son dernier contenu, inerte (#18324).
 *
 * `loading` (#9302) — le fil CHARGE (`ThreadReturnToBottom`) : miroir de
 * `quotedMessageSearchContent` iOS, la capsule porte le libellé et les trois
 * points pulsés, le bouton se monte même au bas du fil, se déclare occupé
 * (`aria-busy`) et nomme son attente. Pendant un SAUT (`seeking`), il est
 * insensible comme `.allowsHitTesting(!isSearchingQuotedMessage)` : revenir
 * au présent avant que la fenêtre arrive la ferait atterrir par-dessus.
 */
export function ScrollToBottomButton(props: ScrollToBottomProps) {
  const shown = useLayerPresence(props.visible || (props.loading ?? null) !== null ? props : null);
  return shown.value === null ? null : <ScrollPill {...shown.value} leaving={shown.leaving} />;
}

/** Le verre change de taille avec ce qu'il dit : il y va depuis l'ancienne (`pillMorphKeyframes`). */
function usePillMorph(content: RefObject<HTMLElement | null>): void {
  const last = useRef<PillSize | null>(null);
  useLayoutEffect(() => {
    const glass = content.current?.closest<HTMLElement>('.thread-scroll-to-bottom') ?? null;
    if (glass === null) return;
    const size = { width: glass.offsetWidth, height: glass.offsetHeight };
    const frames = pillMorphKeyframes(last.current, size, { rtl: document.documentElement.dir === 'rtl', reduced: prefersReducedMotion() });
    last.current = size;
    if (frames !== null) glass.animate?.([...frames], { duration: PILL_MORPH_MS, easing: 'ease-out' });
  });
}

function ScrollPill({
  unreadCount,
  senderName,
  previewText,
  onClick,
  loading = null,
  attachment = null,
  voice = null,
  call = null,
  typists = NO_TYPISTS,
  typistAvatarOf,
  leaving,
}: ScrollToBottomProps & { readonly leaving: boolean }) {
  const content = useRef<HTMLSpanElement | null>(null);
  usePillMorph(content);
  const language = currentInterfaceLanguage();
  const typing = typists.length > 0;
  const typingLabel = typing ? typingAnnouncement(typists.map((typist) => typist.displayName), interfaceTypingFormatter(language)) : '';
  const scrollLabel = scrollToBottomLabel(unreadCount);
  const label = loading?.text ?? (typing ? `${typingLabel}, ${scrollLabel}` : scrollLabel);
  const listening = loading === null && unreadCount > 0 ? voice : null;
  const piece = unreadCount > 0 && listening === null ? attachment : null;
  const shownCall = unreadCount > 0 ? call : null;
  const preview = unreadCount > 0 ? (lastMessageLine({ senderName, text: previewText }) ?? (attachment === null ? null : translate(language, MEDIA_LABEL[attachment.kind]))) : null;
  const showHeadline = unreadHeadline(unreadCount);
  const rich = typing || preview !== null || shownCall !== null;
  const inert = loading?.kind === 'seeking';
  const returning = {
    onClick: inert ? undefined : onClick,
    'aria-label': label,
    'data-scroll-return': '',
    ...(loading === null ? {} : { 'aria-busy': true, 'data-thread-loading': loading.kind }),
    ...(inert ? { 'aria-disabled': true } : {}),
  };
  const placement = {
    'data-leaving': leaving ? '' : undefined,
    inert: leaving || undefined,
    style: { bottom: 'var(--thread-scroll-button-bottom)', color: 'var(--accent-ink, var(--color-ios-on-brand))', '--layer-exit-ms': `${LAYER_MOTION_MS}ms` } as CSSProperties,
  };

  const body =
    loading !== null ? (
      <span ref={content} className="flex max-w-[180px] items-center gap-2 px-3 py-1.5" aria-hidden>
        {inert ? <Glyph name="magnifyingGlass" size={14} /> : null}
        <span className="truncate text-mini font-semibold">{loading.text}</span>
        <TypingDots color="currentColor" />
      </span>
    ) : rich ? (
      <span ref={content} className="flex max-w-[260px] items-center gap-2 px-3 py-1.5 text-start" aria-hidden>
        {piece === null ? null : <UnreadAttachmentColumn piece={piece} />}
        {shownCall === null ? null : <UnreadCallGlyph call={shownCall} />}
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          {typing ? <TypistFaces typists={typists} avatarOf={typistAvatarOf} /> : null}
          {showHeadline ? (
            <span className="text-mini font-semibold">{translate(language, 'thread.unread-separator.other', { count: String(unreadCount) })}</span>
          ) : null}
          {preview === null ? null : <span className="max-w-full truncate text-mini">{preview}</span>}
        </span>
        <span data-scroll-caret="" className="grid shrink-0 place-items-center">
          <Glyph name="caretDown" size={14} />
        </span>
      </span>
    ) : (
      <span ref={content} className="grid place-items-center" aria-hidden>
        <span data-scroll-caret="" className="grid place-items-center">
          <Glyph name="caretDown" size={16} />
        </span>
      </span>
    );

  if (listening !== null) {
    return (
      <MeeshyGlass
        tone="theme"
        tint="accent"
        className="thread-scroll-to-bottom absolute end-4 z-20 flex min-h-11 items-center rounded-chip ps-1"
        {...placement}
      >
        <ThreadScrollVoice voice={listening} language={language} />
        <button type="button" {...returning} className="grid min-h-11 min-w-11 place-items-center rounded-chip active:opacity-80">
          {body}
        </button>
      </MeeshyGlass>
    );
  }

  return (
    <MeeshyGlass
      as="button"
      type="button"
      tone="theme"
      tint="accent"
      interactive
      {...returning}
      className="thread-scroll-to-bottom absolute end-4 z-20 grid min-h-11 min-w-11 place-items-center rounded-chip"
      {...placement}
    >
      {body}
    </MeeshyGlass>
  );
}

const CALL_TINT: Readonly<Record<'error' | 'warning', string>> = { error: 'var(--ios-error)', warning: 'var(--ios-warning)' };

function UnreadCallGlyph({ call }: { readonly call: UnreadCall }) {
  return (
    <span data-scroll-call={call.media} className="grid shrink-0 place-items-center" style={call.tone === null ? undefined : { color: CALL_TINT[call.tone] }}>
      <GlyphSvg glyph={call.media === 'video' ? COMPOSER_GLYPHS.videoCamera : GLYPHS.phone} size={18} />
    </span>
  );
}

const NO_TYPISTS: readonly TypingEntry[] = [];
const MAX_TYPIST_FACES = 3;
const TYPIST_FACE = 22;
const ATTACHMENT_TILE = 36;

const MEDIA_LABEL: Readonly<Record<UnreadAttachmentKind, 'starred.messages.media.image' | 'starred.messages.media.video' | 'starred.messages.media.audio' | 'starred.messages.media.file'>> = {
  image: 'starred.messages.media.image',
  video: 'starred.messages.media.video',
  audio: 'starred.messages.media.audio',
  file: 'starred.messages.media.file',
};

const MEDIA_GLYPH: Readonly<Record<UnreadAttachmentKind, GlyphShape>> = {
  image: GLYPHS.image,
  video: COMPOSER_GLYPHS.videoCamera,
  audio: GLYPHS.microphone,
  file: GLYPHS.file,
};

function UnreadAttachmentColumn({ piece }: { readonly piece: UnreadAttachmentPreview }) {
  if (piece.kind !== 'audio' && piece.thumbnailUrl !== null) {
    return (
      <img
        src={attachmentSrc(piece.thumbnailUrl)}
        alt=""
        loading="lazy"
        decoding="async"
        className="shrink-0 rounded-md object-cover"
        style={{ width: ATTACHMENT_TILE, height: ATTACHMENT_TILE }}
      />
    );
  }
  return (
    <span
      data-unread-attachment-glyph=""
      className="grid shrink-0 place-items-center rounded-md"
      style={{ width: ATTACHMENT_TILE, height: ATTACHMENT_TILE, backgroundColor: 'color-mix(in srgb, currentColor 18%, transparent)' }}
    >
      <GlyphSvg glyph={MEDIA_GLYPH[piece.kind]} size={16} />
    </span>
  );
}

function TypistFaces({ typists, avatarOf }: { readonly typists: readonly TypingEntry[]; readonly avatarOf: ((userId: string) => string | undefined) | undefined }) {
  return (
    <span data-scroll-typists="" className="flex items-center gap-1.5">
      <span className="flex items-center">
        {typists.slice(0, MAX_TYPIST_FACES).map((typist, index) => {
          const photo = avatarOf?.(typist.userId) || undefined;
          return (
            <span key={typist.userId} data-scroll-typist="" className="rounded-full" style={{ marginInlineStart: index === 0 ? 0 : -TYPIST_FACE / 2, boxShadow: '0 0 0 1.5px var(--accent)' }}>
              <Avatar initials={initialsOf(typist.displayName)} color="var(--accent)" size={TYPIST_FACE} {...(photo === undefined ? {} : { src: photo })} />
            </span>
          );
        })}
      </span>
      <span data-scroll-typing-dots="">
        <TypingDots color="currentColor" />
      </span>
    </span>
  );
}

/**
 * LE RETOUR VISIBLE DE LA PAGINATION VERS LE PASSÉ (#6972, extrait de
 * `routes/thread.tsx` au lot #7429, découpage sans changer un pixel) —
 * FLOTTANT, frère absolu de `<main>`, exactement comme la pilule de jour et
 * le bouton « revenir en bas » ci-dessus : posé DANS le défileur il
 * grandirait le contenu par le HAUT, poussant tout le fil de quarante pixels
 * à l'instant où la page part et le ramenant quand elle arrive — deux sauts
 * pour une page qui s'est chargée correctement (voir le doc-comment
 * d'`OlderHead`, `routes/thread-modes.tsx`). La PRISE reste dans le flux, à
 * un pixel ; seul le DESSIN flotte.
 *
 * Sous la bande, au même repère que la pilule de jour — la pilule de jour ne
 * colle rien au sommet du fil (`stickyDayOf`, `use-thread-chrome-signals.ts`),
 * et c'est au sommet, et là seulement, que l'historique se charge : les deux
 * ne se disputent jamais la place.
 */
export function OlderLoadIndicator({
  state,
  onRetry,
}: {
  readonly state: ListPaginationState;
  readonly onRetry: () => void;
}) {
  if (state !== 'loading-more' && state !== 'error') return null;
  return (
    <div
      className="absolute inset-x-0 z-20 flex justify-center px-4"
      style={{ top: 'calc(var(--safe-top, 0px) + 60px)' }}
    >
      {state === 'loading-more' ? (
        /* `role="status"` avec un TEXTE visuellement masqué : une région
           live annonce son CONTENU qui change, jamais son nom calculé
           (revue-correction #6195, motif `LensPaginationFooter`). */
        <MeeshyGlass
          as="span"
          tone="theme"
          density="dense"
          tint="card"
          role="status"
          className="thread-older-pill rounded-chip inline-flex items-center px-3 py-1.5"
          style={{ color: 'var(--color-ios-ink-2)', border: '0.5px solid var(--color-edge)' }}
        >
          <TypingDots color="currentColor" />
          <span className="sr-only">{translate(currentInterfaceLanguage(), 'thread.older.loading')}</span>
        </MeeshyGlass>
      ) : (
        /* UN REFUS OFFRE SON REJEU — un échec silencieux laisserait le haut
           du fil muet et l'historique inatteignable sans que rien ne le dise
           (loi 4 : un contrôle existe s'il a un effet). Cible de 44 px,
           comme le « Réessayer » de la Lentille. */
        <MeeshyGlass
          as="button"
          type="button"
          interactive
          tone="theme"
          tint="card"
          onClick={onRetry}
          className="thread-older-pill rounded-chip inline-flex items-center gap-2 px-3 text-mini font-semibold"
          style={{ color: 'var(--color-ios-ink)', border: '0.5px solid var(--color-edge)', minHeight: 44 }}
        >
          {translate(currentInterfaceLanguage(), 'thread.older.failed')} <span aria-hidden>·</span>{' '}
          {translate(currentInterfaceLanguage(), 'common.retry')}
        </MeeshyGlass>
      )}
    </div>
  );
}

/**
 * LA PILULE VISIBLE (revue #5814, défaut majeur 10 ; extrait de
 * `routes/thread.tsx` au lot #7429, découpage sans changer un pixel) — le
 * refus d'une réaction (plafond de 5), « Message copié », « Message protégé »
 * n'avaient AUCUN retour à l'œil : leur seul canal était la région
 * `role="status"` de l'écran hôte, `className="offscreen"` — visuellement
 * masquée. `aria-hidden` ICI : le MÊME texte est déjà lu par cette
 * région-là, l'annoncer deux fois doublerait la lecture au lecteur d'écran.
 *
 * FLOTTANTE, et ancrée au bord bas MESURÉ (#6213) — jamais dans le flux : en
 * frère de flux elle poussait tout l'écran d'une trentaine de pixels à
 * chaque annonce, et le fil sautait sous les yeux du lecteur pour dire
 * « Message copié ».
 */
export function NoticePill({ text, bottom = 'var(--thread-notice-bottom)' }: { readonly text: string; readonly bottom?: string }) {
  if (text === '') return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4" style={{ bottom }} aria-hidden>
      <MeeshyGlass
        key={text}
        as="span"
        tone="theme"
        density="dense"
        tint="card"
        className="thread-notice-pill rounded-chip px-3 py-1.5 text-mini font-semibold"
        style={{ color: 'var(--color-ios-ink)', border: '0.5px solid var(--color-edge)' }}
      >
        {text}
      </MeeshyGlass>
    </div>
  );
}
