import { lazy, Suspense, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react';

import type { ContentTrackingLink } from '@meeshy/shared/types/post';

import { preloadImager } from '@/components/imager-wand';
import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { NOTIFICATIONS_GLYPHS } from '@/components/glyphs-notifications';
import { STORY_READER_GLYPHS } from '@/components/glyphs-story-reader';
import type { SoundCreditControl } from '@/components/background-sound-credit';
import { ViewerBottomBar, ViewerTopBar, type ViewerIdentityModel } from '@/components/viewer-chrome';
import { mayCarryLink, ViewerCaption } from '@/components/viewer-caption';
import { ViewerMenu } from '@/components/viewer-chrome-menu';
import type { CanvasDocument } from '@/lib/canvas/document';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';

import type { StoryCaption } from './story-parts';

/**
 * **LE CHROME DU LECTEUR DE STORIES, COMPOSÉ DES PRIMITIVES COMMUNES** (#8879,
 * `docs/product/visionneuse-plein-ecran.md`) — extrait de `story.tsx`, qui
 * franchissait 1 000 lignes : « on extrait d'abord, on ajoute ensuite ».
 *
 * La barre haute (segments de progression, identité, menu « … », croix) et la
 * barre basse (légende, rail, « Répondre… ») ne dessinent plus rien ici : le
 * voile, le disque de verre, la cible de 44, la croix en fin de barre sont ceux
 * de la story, du réel, du média de conversation. **Ce qui reste propre à la
 * story** — la progression, l'avance au tiers de l'écran — vit dans
 * `story-parts.tsx` et `story.tsx` (divergence admise : une story se REGARDE).
 *
 * Les prises des gates (`data-story-header`, `data-story-author`,
 * `data-story-options`) voyagent en `probe` : le comportement mesuré ne bouge
 * pas avec le dessin.
 */

/** Quatre lignes au plus, comme la légende du fil — partagé par les DEUX
 * contenus du pied (`Post.content` et `PostMedia.caption`, #6944). */
const CLAMPED_CAPTION: CSSProperties = {
  color: 'var(--color-on-media)',
  display: '-webkit-box',
  WebkitLineClamp: 4,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
};

const UNFOLDED_CAPTION: CSSProperties = { color: 'var(--color-on-media)' };

const UNFOLDED_SCROLL: CSSProperties = { maxHeight: '50dvh', overflowY: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-y' };

const keepFromScene = (event: SyntheticEvent): void => event.stopPropagation();

function CaptionFold({
  expanded,
  onExpandedChange,
  label,
  children,
}: {
  readonly expanded: boolean;
  readonly label: string;
  readonly onExpandedChange: ((expanded: boolean) => void) | undefined;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [truncated, setTruncated] = useState(false);
  useLayoutEffect(() => {
    const root = ref.current;
    if (root === null || expanded) return;
    setTruncated(Array.from(root.children).some((child) => child.scrollHeight > child.clientHeight + 1));
  }, [children, expanded]);
  if (onExpandedChange === undefined || (!truncated && !expanded)) {
    return (
      <div ref={ref} data-story-caption-fold="" className="flex min-w-0 flex-col gap-1">
        {children}
      </div>
    );
  }
  const toggle = (): void => {
    impact('light');
    onExpandedChange(!expanded);
  };
  return (
    <>
      <div
        ref={ref}
        data-story-caption-fold=""
        data-claims-gesture=""
        className="pointer-events-auto flex min-w-0 cursor-pointer flex-col gap-1"
        {...(expanded ? { style: UNFOLDED_SCROLL } : {})}
        onPointerDown={keepFromScene}
        onPointerUp={keepFromScene}
        onClick={(event) => {
          event.stopPropagation();
          if (event.target instanceof Element && event.target.closest('a, button') !== null) return;
          toggle();
        }}
      >
        {children}
      </div>
      <button
        type="button"
        data-story-caption-toggle=""
        aria-expanded={expanded}
        className="btn-press-fade sr-only pointer-events-auto self-start rounded-chip px-2 text-caption font-semibold focus-visible:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-on-media)', outlineColor: 'var(--color-on-media)' }}
        onPointerDown={keepFromScene}
        onPointerUp={keepFromScene}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        {label}
      </button>
    </>
  );
}

/**
 * **SORTIR DU PLEIN ÉCRAN SANS LE GESTE** (#21966 — miroir de
 * `StoryFullscreenExitAction`, `StoryViewerView+PlaybackHold.swift`). Le chrome
 * y est masqué et rien ne le révèle : le menu « … » n'est plus atteignable, et
 * le glisser vers le bas n'existe ni au clavier ni au lecteur d'écran. Monté
 * SEULEMENT pendant la session ; visible quand il a le focus.
 */
export function StoryFullscreenExit({ language, onExit }: { readonly language: InterfaceLanguage; readonly onExit: () => void }) {
  return (
    <div className="pointer-events-none absolute start-3" style={{ top: 'calc(var(--safe-top, 0px) + 12px)', zIndex: 2 }}>
      <button
        type="button"
        data-story-fullscreen-exit=""
        data-claims-gesture=""
        className="btn-press-fade sr-only pointer-events-auto rounded-chip px-2 text-caption font-semibold focus-visible:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-on-media)', outlineColor: 'var(--color-on-media)' }}
        onPointerDown={keepFromScene}
        onPointerUp={keepFromScene}
        onClick={(event) => {
          event.stopPropagation();
          onExit();
        }}
      >
        {translate(language, 'story.viewer.fullscreen.exit')}
      </button>
    </div>
  );
}

export function StoryTopBar({
  authorId,
  identity,
  progress,
  hidden,
  language,
  onClose,
  onSave,
  onCompose,
  onShare,
  onImager,
  onToggleComments,
  commentsDisabled = false,
  onRemove,
  onViews,
  visibility,
  fullscreen = false,
  onToggleFullscreen,
  ownStory = false,
  onReport,
  onDelete,
  onOptionsOpenChange,
  onTranslate,
  keep = null,
  soundDocument,
  soundControl,
}: {
  /** `data-story-author` est la PRISE de mesure du gate de la Lentille : une comparaison d'identifiants, jamais de libellés. */
  readonly authorId: string;
  readonly identity: ViewerIdentityModel;
  /** Les segments de progression : posés AU-DESSUS de la ligne d'identité. */
  readonly progress: ReactNode;
  readonly hidden: boolean;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  /** « Enregistrer » du menu « … » — offert à tout lecteur, l'auteur compris : le rail n'en montre que l'anneau (#8823, #25787). */
  readonly onSave?: (() => void) | undefined;
  /** « Post it » — la story d'autrui amorce le studio ; au menu seul, comme iOS (#9953, #25787). */
  readonly onCompose?: (() => void) | undefined;
  /** « Partager » — le FICHIER composé remis à la feuille du système (#13881), distinct d'« Envoyer » (la feuille Meeshy). */
  readonly onShare?: (() => void) | undefined;
  /** « Imager » — la même composition, longueur au choix au-delà d'une minute (#13881). */
  readonly onImager?: (() => void) | undefined;
  /** « Désactiver / Réactiver les commentaires » (#16541) — l'auteur ou la modération ; absent ⇒ aucune entrée. */
  readonly onToggleComments?: (() => void) | undefined;
  /** Le réglage propre de la story — décide du libellé de l'entrée ci-dessus. */
  readonly commentsDisabled?: boolean;
  /** « Retirer » (#11150) — la modération, sur la story d'un autre ; absent ⇒ aucune entrée. */
  readonly onRemove?: (() => void) | undefined;
  /** « Vues » (#26973) — la modération, sur la story d'un autre ; l'auteur a les siennes au rail. */
  readonly onViews?: (() => void) | undefined;
  /** « Visibilité… » (#26974) — la modération, quand un niveau plus étroit s'offre ; absent ⇒ aucune entrée. */
  readonly visibility?: { readonly label: string; readonly onSelect: () => void } | undefined;
  /** La session plein écran, dont le menu dit l'entrée ou la sortie. */
  readonly fullscreen?: boolean;
  readonly onToggleFullscreen?: (() => void) | undefined;
  /** La story regardée est celle du lecteur : « Supprimer » au lieu de « Signaler ». */
  readonly ownStory?: boolean;
  /** « Signaler » — la story d'autrui ; absent ⇒ aucune entrée. */
  readonly onReport?: (() => void) | undefined;
  /** « Supprimer » — la sienne ; absent ⇒ aucune entrée. */
  readonly onDelete?: (() => void) | undefined;
  readonly onOptionsOpenChange?: ((open: boolean) => void) | undefined;
  /** « Traduire » — la feuille de traduction (#26316) ; absent ⇒ la story n'a rien d'autre à montrer ni à demander. */
  readonly onTranslate?: (() => void) | undefined;
  /** « Ajouter au Kernel » (#26059) — son lien ; `null` ⇒ aucune entrée. */
  readonly keep?: { readonly label: string; readonly run: () => void } | null;
  /** La scène qui joue : son crédit de son (#9678, vue `2f`) a sa propre ligne, sous le nom. */
  readonly soundDocument?: CanvasDocument | null;
  /** Présent ⇒ la note du crédit est le muet de la story (#9698) : plus de bouton « Son » au rail. */
  readonly soundControl?: SoundCreditControl | undefined;
}) {
  return (
    <ViewerTopBar
      probe={{ 'data-story-header': '', 'data-story-author': authorId }}
      placement="overlay"
      hidden={hidden}
      above={progress}
      identity={identity}
      soundDocument={soundDocument}
      soundControl={soundControl}
      exit={{ kind: 'close', label: translate(language, 'common.close'), onExit: onClose }}
      trailing={
        <>
          <ViewerMenu
            label={translate(language, 'feed.post.more_options')}
            probe={{ 'data-story-options': '' }}
            onOpenChange={(open) => {
              if (open && onImager !== undefined) preloadImager();
              onOptionsOpenChange?.(open);
            }}
            items={[
              {
                key: 'fullscreen',
                section: 'reading',
                label: translate(language, fullscreen ? 'story.viewer.fullscreen.exit' : 'story.viewer.fullscreen.enter'),
                glyph: <GlyphSvg glyph={fullscreen ? STORY_READER_GLYPHS.cornersIn : STORY_READER_GLYPHS.cornersOut} size={18} />,
                onSelect: onToggleFullscreen,
              },
              { key: 'translate', section: 'reading', label: translate(language, 'message.menu.translate'), glyph: <GlyphSvg glyph={GLYPHS.translate} size={18} />, onSelect: onTranslate },
              { key: 'share', section: 'making', label: translate(language, 'story.action.forward'), glyph: <GlyphSvg glyph={FEED_GLYPHS.paperPlaneTilt} size={18} />, onSelect: onShare },
              { key: 'compose', section: 'making', label: translate(language, 'media.viewer.compose'), glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.notePencil} size={18} />, onSelect: onCompose },
              { key: 'save', section: 'making', label: translate(language, 'story.action.save'), glyph: <GlyphSvg glyph={GLYPHS.downloadSimple} size={18} />, onSelect: onSave },
              { key: 'keep', section: 'making', label: keep?.label ?? '', glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.lockSimple} size={18} />, onSelect: keep?.run },
              { key: 'imager', section: 'making', label: translate(language, 'media.viewer.imager'), glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.imageSquare} size={18} />, onSelect: onImager },
              {
                key: 'comments',
                section: 'acting',
                label: translate(language, commentsDisabled ? 'feed.post.menu.comments_on' : 'feed.post.menu.comments_off'),
                glyph: <GlyphSvg glyph={FEED_GLYPHS.chatCircle} size={18} />,
                onSelect: onToggleComments,
              },
              { key: 'report', section: 'acting', label: translate(language, 'report.action'), glyph: <GlyphSvg glyph={GLYPHS.warningCircle} size={18} />, onSelect: ownStory ? undefined : onReport, destructive: true },
              { key: 'views', section: 'acting', label: translate(language, 'story.action.views'), glyph: <GlyphSvg glyph={GLYPHS.eye} size={18} />, onSelect: onViews },
              { key: 'visibility', section: 'acting', label: visibility?.label ?? '', glyph: <GlyphSvg glyph={GLYPHS.lock} size={18} />, onSelect: visibility?.onSelect },
              { key: 'remove', section: 'acting', label: translate(language, 'moderation.remove.action'), glyph: <GlyphSvg glyph={NOTIFICATIONS_GLYPHS.trash} size={18} />, onSelect: onRemove, destructive: true },
              { key: 'delete', section: 'acting', label: translate(language, 'storiesMine.action.delete'), glyph: <GlyphSvg glyph={NOTIFICATIONS_GLYPHS.trash} size={18} />, onSelect: ownStory ? onDelete : undefined, destructive: true },
            ]}
          />
        </>
      }
    />
  );
}

export function StoryBottomBar({
  hidden,
  held = false,
  language,
  content,
  mediaCaption,
  showsCaption,
  translation,
  rail,
  onReply,
  trackingLinks,
  storyId,
  captionExpanded = false,
  onCaptionExpandedChange,
}: {
  readonly hidden: boolean;
  /** Appui long (#9072) : les contrôles cèdent, la légende reste et redescend — comme iOS. */
  readonly held?: boolean;
  readonly language: InterfaceLanguage;
  /** `Post.content` servi par le Prisme. */
  readonly content: StoryCaption | null;
  /** `PostMedia.caption`, contenu DISTINCT avec sa propre langue (#6944). */
  readonly mediaCaption: StoryCaption | null;
  /** Les légendes ne se posent que sur un MÉDIA : sur une story de texte, le texte EST la scène. */
  readonly showsCaption: boolean;
  /** « Voir en français » (#26316), sous la légende ; elle cède avec les contrôles pendant l'appui long. */
  readonly translation?: ReactNode;
  readonly rail: ReactNode;
  /** Absent ⇒ aucune capsule (loi 4) : la story d'autrui l'offre, la sienne non. */
  readonly onReply?: (() => void) | undefined;
  /** La carte `{ url, token }` de la story (#9074) — elle couvre son corps ET chaque légende de média. */
  readonly trackingLinks?: readonly ContentTrackingLink[] | undefined;
  /** La story lue : elle ne se cite pas elle-même par sa carte. */
  readonly storyId?: string;
  /** La légende dépliée (iOS `toggleCaptionExpansion`) ; l'hôte met la lecture en pause et efface la scène. */
  readonly captionExpanded?: boolean;
  readonly onCaptionExpandedChange?: ((expanded: boolean) => void) | undefined;
}) {
  const captionStyle = captionExpanded ? UNFOLDED_CAPTION : CLAMPED_CAPTION;
  const hasCaption = showsCaption && (content !== null || mediaCaption !== null);
  const mark = held ? null : (translation ?? null);
  return (
    <ViewerBottomBar
      probe={{ 'data-viewer-footer': '' }}
      placement="overlay"
      /* Le voile ne tient que la LÉGENDE lisible : sans elle, le rail et la capsule sont du verre, et le fond de l'AUTEUR reste intact. */
      scrim={hasCaption ? 'soft' : 'none'}
      hidden={hidden}
      held={held}
      {...(hasCaption || mark !== null
        ? {
            caption: (
              <>
              {hasCaption ? <CaptionFold expanded={captionExpanded} onExpandedChange={onCaptionExpandedChange} label={translate(language, 'action.more')}>
                {content === null ? null : (
                  <StoryContentCaption caption={content} trackingLinks={trackingLinks} style={captionStyle} {...(storyId === undefined ? {} : { storyId })} />
                )}
                {/* Deux contenus, deux `lang=` : un lecteur d'écran qui prononcerait la seconde avec la voix de la première est le défaut du cycle 122 rendu audible. */}
                {mediaCaption === null ? null : (
                  <ViewerCaption
                    probe={{ 'data-story-media-caption': '' }}
                    text={mediaCaption.text}
                    trackingLinks={trackingLinks}
                    className="text-body"
                    style={captionStyle}
                    lang={mediaCaption.language}
                  />
                )}
              </CaptionFold> : null}
              {mark === null ? null : <div data-story-translation="" className="pointer-events-auto self-start">{mark}</div>}
              </>
            ),
          }
        : {})}
      {...(rail === null ? {} : { rail })}
      reply={{ label: translate(language, 'comments.placeholder'), onReply }}
    />
  );
}

/**
 * Le lien d'un contenu dans la légende devient sa carte (#21307) — chargée à
 * la demande : seule une légende qui porte une adresse paie le module, et le
 * lecteur de stories garde son plafond de première peinture.
 */
const StoryCaptionWithCard = lazy(() => import('@/components/caption-content-card'));

function StoryContentCaption({
  caption,
  trackingLinks,
  storyId,
  style,
}: {
  readonly caption: StoryCaption;
  readonly trackingLinks: readonly ContentTrackingLink[] | undefined;
  readonly storyId?: string;
  readonly style: CSSProperties;
}) {
  const plain = <ViewerCaption text={caption.text} trackingLinks={trackingLinks} className="text-body" style={style} lang={caption.language} />;
  if (!mayCarryLink(caption.text)) return plain;
  return (
    <Suspense fallback={plain}>
      <StoryCaptionWithCard caption={caption} trackingLinks={trackingLinks} style={style} {...(storyId === undefined ? {} : { storyId })} />
    </Suspense>
  );
}
