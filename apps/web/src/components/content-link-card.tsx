import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react';

import { accentOnMedia } from '@meeshy/shared/utils/accent-on-media';
import type { ContentKind, ContentPathTarget } from '@meeshy/shared/utils/content-link';

import {
  contentLinkTargetQueryOptions,
  contentPostQueryOptions,
  contentPostStateOf,
  contentTargetStateOf,
  type ContentCardDeps,
} from '@/lib/api/content-card';
import { performPostGesture } from '@/lib/api/feed-gestures';
import { recordTrackingClick } from '@/lib/api/tracking-links';
import { contentCardModelOf, type ContentCardModel } from '@/lib/feed/content-card';
import type { PostToggleKind } from '@/lib/feed/interactions';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { browserClickEnvironment, collectClickContext } from '@/lib/links/click-context';
import { contentRouteOf, type ContentLinkCandidates } from '@/lib/links/content-link';
import { impact } from '@/lib/view/haptics';
import { openLinkProps } from '@/lib/view/reading-telemetry';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useMinute } from '@/lib/view/use-minute';
import { usePublicationDetailSheet } from '@/lib/view/use-publication-detail-sheet';
import { Link } from '@/routes/route-table';

import { ContentCardAuthorBand, ContentCardStatsBand, TYPE_GLYPH, TYPE_LABEL } from './content-card-face-overlay';
import { ContentCardImagerFace } from './content-card-imager-face';
import { ContentCardMediaBlock, ContentCardSceneBlock, ContentCardSlideshow, ContentCardSoundBlock } from './content-card-visual';
import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';
import { PrismPastille } from './message-blocks';
import { PublicationDetailSheetLazy } from './publication-detail-sheet-lazy';
import { PublicationViewersSheetLazy } from './publication-viewers-sheet-lazy';

import '@/styles/content-card.css';

/**
 * **LA CARTE VIVANTE D'UN LIEN MEESHY VERS UN CONTENU** (#19334, parapluie
 * #19331, référence iOS #19332) — sous le texte d'une bulle ou d'une
 * publication, un lien vers une publication, un réel, une story ou une humeur
 * montre le contenu lui-même : son média, son auteur, son texte dans la langue
 * du lecteur, ses vues et ses favoris.
 *
 * Quatre états (`contentPostStateOf`) : le squelette quand rien n'est connu,
 * la carte (même périmée, revalidée en silence), la ligne « indisponible » sur
 * le refus de la passerelle, et rien sur une panne — le lien du texte reste
 * alors le seul geste, comme avant cette carte.
 *
 * **LA FACE ET SA SURIMPRESSION** (#21165, planche validée
 * `docs/product/planche-carte-publication-en-conversation.html`) : la face
 * est le média, ou, sans média, le visuel Imager que la graine de
 * l'identifiant tire ; l'auteur se pose dessus en haut, les compteurs en bas,
 * sur deux voiles. Le j'aime et le favori sont des commandes OPTIMISTES, par
 * le même port que le fil (`performPostGesture`) : toutes les cartes du même
 * contenu bougent ensemble, un refus revient à l'état d'avant et s'annonce.
 * La légende traduite se pose sous un média ; une face sans média n'a rien
 * dessous.
 *
 * **UN LIEN ÉTIRÉ** sous toute la carte désigne le contenu à sa place (le
 * lecteur de réels, la visionneuse de story, la page de l'humeur, le détail),
 * avec `?from=link_preview` pour que la vue dise d'où elle vient — et, venue
 * d'un lien suivi, ce lien même (`/l/<jeton>`, comme iOS). Son nom prononce ce
 * que la carte peint.
 *
 * **SON TOUCHER OUVRE LA FEUILLE DE DÉTAIL** (#21167, planche § 7.2) —
 * au-dessus de la conversation, comme iOS et Android, sans quitter son
 * adresse ; la vue garde la provenance du lien, et un lien suivi compte son
 * clic. Le lien reste pour ce que le navigateur sait faire seul (Cmd+clic,
 * clic molette, nouvel onglet), et pour un visiteur sans compte, qui suit
 * l'adresse comme avant. Les commandes se posent au-dessus,
 * en contrôles natifs distincts (jamais dans le lien). Un clic ne remonte pas
 * jusqu'aux gestes de la bulle ; l'appui long, lui, reste celui de la bulle.
 *
 * **Un lien suivi** (`/l/<jeton>`) attend sa résolution sous un squelette ;
 * s'il ne désigne pas un contenu, le lien de contenu suivant du texte prend sa
 * place (`ContentLinkSlot`).
 */

/** Largeur de la carte, en px CSS — bornée par la bulle qui la porte. */
const CARD_WIDTH = 280;
const CARD_RADIUS = 16;
/** La face d'une publication sans média (post texte, humeur) ; celle d'un son, plus basse. */
const IMAGER_FACE_HEIGHT = 220;
const SOUND_FACE_HEIGHT = 180;
/** Le squelette devine la face attendue d'après l'adresse : un réel ou une story est un portrait. */
const SKELETON_PORTRAIT_HEIGHT = 260;
const SKELETON_HEIGHT = 160;

const INK_2 = 'var(--color-ios-ink-2)';

const shell: CSSProperties = {
  width: CARD_WIDTH,
  maxWidth: '100%',
  borderRadius: CARD_RADIUS,
  border: '1px solid var(--color-edge)',
  backgroundColor: 'var(--color-ios-card)',
  color: 'var(--color-ios-ink)',
  overflow: 'hidden',
};

/** Un clic dans la carte ne remonte pas jusqu'aux gestes de la bulle (sélection, double appui). */
const contained = (event: MouseEvent) => event.stopPropagation();

/** « Réel de X », « Humeur de X » se disent déjà ailleurs : les mêmes clés. */
const HEAD_OF: Readonly<Record<ContentKind, (language: InterfaceLanguage, author: string) => string>> = {
  POST: (language, author) => translate(language, 'content.card.of.post', { author }),
  REEL: (language, author) => translate(language, 'feed.post.reel.of', { author }),
  STORY: (language, author) => translate(language, 'content.card.of.story', { author }),
  STATUS: (language, author) => translate(language, 'mood.peek.title', { name: author }),
};

export type ContentLinkSlotProps = {
  /** Les liens de contenu du texte, dans son ordre (`contentLinksIn`). */
  readonly candidates: ContentLinkCandidates;
  readonly deps: ContentCardDeps;
  readonly language: InterfaceLanguage;
  /** Le Prisme du lecteur (`useReaderLanguages`) — il sert le texte de la carte. */
  readonly readerLanguages: readonly string[];
  /** La publication qui porte le texte : elle ne se cite pas elle-même. */
  readonly excludePostId?: string;
  /** Le lecteur connecté : sur SA publication, le compteur de vues ouvre la liste des spectateurs. */
  readonly viewerId?: string | null;
};

/** LA CARTE DU PREMIER LIEN DE CONTENU — un lien suivi qui ne désigne rien passe la main au suivant. */
export function ContentLinkSlot(props: ContentLinkSlotProps) {
  const [first, ...rest] = props.candidates;
  if (first === undefined) return null;
  if (first.kind === 'tracked') return <TrackedContentCard {...props} token={first.token} rest={rest} />;
  return <ContentPostCard {...props} target={{ postId: first.postId, type: first.type }} token={null} />;
}

function TrackedContentCard({ token, rest, ...props }: ContentLinkSlotProps & { readonly token: string; readonly rest: ContentLinkCandidates }) {
  const query = useQuery(contentLinkTargetQueryOptions(props.deps, token));
  const state = contentTargetStateOf(query, props.excludePostId);
  switch (state.kind) {
    case 'loading':
      return <ContentCardSkeleton language={props.language} type={null} />;
    case 'failed':
      return null;
    case 'none':
      return <ContentLinkSlot {...props} candidates={rest} />;
    case 'content':
      return <ContentPostCard {...props} target={state.target} token={token} />;
  }
}

/** `token` : le jeton du lien suivi qui a mené à ce contenu, par lequel le geste repasse ; `null` pour une adresse directe. */
function ContentPostCard({
  target,
  token,
  deps,
  language,
  readerLanguages,
  viewerId,
}: ContentLinkSlotProps & { readonly target: ContentPathTarget; readonly token: string | null }) {
  const queryClient = useQueryClient();
  const query = useQuery(contentPostQueryOptions({ ...deps, postId: target.postId, queryClient }));
  const state = contentPostStateOf(query);
  const post = state.kind === 'card' ? state.post : undefined;
  const minute = useMinute();
  const model = useMemo(
    () =>
      post === undefined
        ? undefined
        : contentCardModelOf(post, { preferredLanguages: readerLanguages, now: new Date(minute * 60_000), linkType: target.type, language }),
    [post, readerLanguages, minute, target.type, language],
  );
  if (state.kind === 'loading') return <ContentCardSkeleton language={language} type={target.type} />;
  if (state.kind === 'unavailable') return <ContentUnavailable type={target.type} language={language} />;
  return model === undefined ? null : (
    <ContentCard model={model} token={token} language={language} readerLanguages={readerLanguages} deps={deps} viewerId={viewerId ?? null} />
  );
}

function ContentCardSkeleton({ language, type }: { readonly language: InterfaceLanguage; readonly type: ContentKind | null }) {
  const bar = (width: string): CSSProperties => ({
    height: 10,
    width,
    borderRadius: 5,
    backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)',
  });
  return (
    <div
      data-content-card="loading"
      role="status"
      aria-busy="true"
      aria-label={translate(language, 'content.card.loading')}
      className="mt-1.5"
      style={shell}
    >
      <div
        data-content-card-skeleton-face
        style={{
          height: type === 'REEL' || type === 'STORY' ? SKELETON_PORTRAIT_HEIGHT : SKELETON_HEIGHT,
          backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)',
        }}
      />
      <div className="grid gap-2 p-3">
        <div style={bar('55%')} />
        <div style={bar('85%')} />
      </div>
    </div>
  );
}

function ContentUnavailable({ type, language }: { readonly type: ContentKind | null; readonly language: InterfaceLanguage }) {
  return (
    <p
      data-content-card="unavailable"
      data-content-type={type ?? undefined}
      className="mt-1.5 mb-0 flex items-center gap-2 px-3 py-2 text-mini"
      style={{ ...shell, color: INK_2 }}
    >
      <GlyphSvg glyph={type === null ? GLYPHS.linkSimple : TYPE_GLYPH[type]} size={16} className="shrink-0" />
      <span className="min-w-0">{translate(language, 'content.card.unavailable')}</span>
    </p>
  );
}

/** Ce que la carte prononce : ce qu'elle peint, dans l'ordre où elle le peint ; le j'aime et le favori se disent sur leurs boutons. */
function cardLabelOf(model: ContentCardModel, language: InterfaceLanguage): string {
  const head = model.author.name === '' ? translate(language, TYPE_LABEL[model.type]) : HEAD_OF[model.type](language, model.author.name);
  const body = [model.moodEmoji, model.text?.full].filter((part): part is string => part !== undefined).join(' ');
  const views = translate(language, model.stats.views === 1 ? 'story.views.count.one' : 'story.views.count.other', { count: String(model.stats.views) });
  const figures = [views, ...(model.viewed === true ? [translate(language, 'content.card.viewed')] : [])].join(', ');
  return [head, body, figures].filter((part) => part !== '').join('. ');
}

/** Le bloc visuel porte-t-il un média (image, diaporama, scène) ? Sinon la face est le visuel Imager, et rien ne se pose dessous. */
const hasMediaFace = (model: ContentCardModel): boolean => model.visual.kind === 'media' || model.visual.kind === 'slideshow' || model.visual.kind === 'scene';

/**
 * LA PORTE DU GESTE : le lien suivi tel quel (le clic se compte), sinon
 * l'adresse du contenu à sa place. La carte en pose une, étirée sous toute la
 * carte ; chaque page d'un diaporama en pose une autre, muette (le lien de la
 * carte la prononce déjà).
 */
function OpenLink({
  model,
  token,
  onOpen,
  className,
  children,
  ...rest
}: {
  readonly model: ContentCardModel;
  readonly token: string | null;
  /** Le toucher simple (le routeur laisse les clics modifiés au navigateur) : la feuille de détail ; absent, l'adresse. */
  readonly onOpen: (() => void) | undefined;
  readonly className: string;
  readonly children?: ReactNode;
} & Readonly<Record<string, unknown>>) {
  const open = openLinkProps(model.postId, 'link_preview');
  const onClick = (event: MouseEvent) => {
    open.onClick?.();
    if (onOpen === undefined) return;
    event.preventDefault();
    onOpen();
  };
  const shared = { draggable: false, onClick, ...rest };
  return token === null ? (
    <Link to={contentRouteOf(model.routeType)} params={{ post: model.postId }} search={open.search} {...shared} className={className}>
      {children}
    </Link>
  ) : (
    <Link to="trackingLink" params={{ token }} {...shared} className={className}>
      {children}
    </Link>
  );
}

const HEX = /^#?[0-9a-f]{6}$/i;

/**
 * LE LISERÉ DE MON ÉTAT (#21165) — l'accent de la CONVERSATION (`--accent`,
 * posé sur l'écran du fil par `lib/accent.ts`), à défaut celui de l'auteur,
 * assombri jusqu'à 3:1 contre le blanc (`accentOnMedia`). Écrit sur la carte
 * hors de React : aucun rendu de plus.
 */
function useCardRing(ref: RefObject<HTMLElement | null>, fallback: string): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const conversation = getComputedStyle(element).getPropertyValue('--accent').trim();
    element.style.setProperty('--card-ring', accentOnMedia(HEX.test(conversation) ? conversation : fallback));
  }, [ref, fallback]);
}

function ContentCard({
  model,
  token,
  language,
  readerLanguages,
  deps,
  viewerId,
}: {
  readonly model: ContentCardModel;
  readonly token: string | null;
  readonly language: InterfaceLanguage;
  readonly readerLanguages: readonly string[];
  readonly deps: ContentCardDeps;
  readonly viewerId: string | null;
}) {
  const queryClient = useQueryClient();
  const ref = useRef<HTMLElement | null>(null);
  useCardRing(ref, model.author.accentColor);
  const { text: notice, announce } = useLiveAnnouncer();
  const [showOriginal, setShowOriginal] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const { postId } = model;
  const detail = usePublicationDetailSheet({
    origin: 'link_preview',
    countTrackedClick: (tracked) => void recordTrackingClick(deps, tracked, collectClickContext(browserClickEnvironment())),
  });
  const onOpen =
    viewerId === null
      ? undefined
      : () => detail.open({ postId, trackingToken: token, invoker: ref.current?.querySelector<HTMLElement>('[data-content-card-open]') ?? null });

  const onToggle = useCallback(
    (kind: PostToggleKind) => {
      impact('light');
      void performPostGesture({ postId, kind, deps: { ...deps, queryClient } }).then((result) => {
        if (!result.ok) announce(translate(language, result.message), 'error');
        else if (result.notice !== undefined) announce(translate(language, result.notice));
      });
    },
    [postId, deps, queryClient, announce, language],
  );

  const accent = model.author.accentColor;
  const { visual, text } = model;
  const shownText = text === undefined ? undefined : showOriginal ? { body: text.original, lang: text.originalLanguage } : { body: text.full, lang: text.language };
  const pastille =
    text === undefined ? null : (
      <PrismPastille
        servedLanguage={text.language}
        originalLanguage={text.originalLanguage}
        active={showOriginal ? text.originalLanguage : null}
        language={language}
        subject="post"
        onToggle={() => setShowOriginal((value) => !value)}
      />
    );
  const page = (face: ReactNode) => (
    <OpenLink model={model} token={token} onOpen={onOpen} tabIndex={-1} aria-hidden="true" data-content-card-page-open="" className="block size-full">
      {face}
    </OpenLink>
  );
  const mediaFace = hasMediaFace(model);
  const face =
    visual.kind === 'media' ? (
      <span aria-hidden="true" className="block">
        <ContentCardMediaBlock media={visual.media} accent={accent} />
      </span>
    ) : visual.kind === 'scene' && model.scene !== undefined ? (
      <span aria-hidden="true" className="block">
        <ContentCardSceneBlock scene={model.scene} index={visual.index} accent={accent} readerLanguages={readerLanguages} authorName={model.author.name} />
      </span>
    ) : visual.kind === 'slideshow' ? (
      <ContentCardSlideshow
        pages={visual.pages}
        scene={model.scene}
        accent={accent}
        readerLanguages={readerLanguages}
        authorName={model.author.name}
        language={language}
        renderOpen={page}
      />
    ) : (
      <ContentCardImagerFace
        seed={model.seed}
        {...(shownText === undefined ? {} : { text: shownText.body, textLanguage: shownText.lang })}
        {...(model.moodEmoji === undefined ? {} : { emoji: model.moodEmoji })}
        height={visual.kind === 'sound' ? SOUND_FACE_HEIGHT : IMAGER_FACE_HEIGHT}
      >
        {visual.kind === 'sound' ? <ContentCardSoundBlock sound={visual.sound} postId={postId} accent={accent} language={language} /> : null}
      </ContentCardImagerFace>
    );
  return (
    <article ref={ref} data-content-card="card" data-content-type={model.type} className="content-card mt-1.5" onClick={contained}>
      <OpenLink
        model={model}
        token={token}
        onOpen={onOpen}
        aria-label={cardLabelOf(model, language)}
        aria-description={translate(language, 'content.card.hint')}
        data-content-card-open=""
        className="content-card-open"
      />
      <div className="content-card-face" data-content-card-face={visual.kind}>
        {face}
        <span className="content-card-veil" data-edge="top" aria-hidden="true" />
        <span className="content-card-veil" data-edge="bottom" aria-hidden="true" />
        <ContentCardAuthorBand model={model} language={language} {...(mediaFace ? {} : { languagePastille: pastille })} />
        <span role="status" data-content-card-notice className="content-card-notice">
          {notice}
        </span>
        <ContentCardStatsBand
          model={model}
          language={language}
          actions={{ onToggle, ...(viewerId !== null && model.ownerId === viewerId ? { onViewers: () => setViewersOpen(true) } : {}) }}
        />
      </div>
      {mediaFace && shownText !== undefined ? (
        <div className="content-card-caption">
          {pastille}
          <span data-content-card-text aria-hidden="true" className="content-card-caption-text" {...(shownText.lang === '' ? {} : { lang: shownText.lang })}>
            {shownText.body}
          </span>
        </div>
      ) : null}
      {detail.opened !== null ? (
        <PublicationDetailSheetLazy postId={detail.opened.postId} search={detail.opened.search} returnFocus={detail.opened.returnFocus} onClose={detail.close} />
      ) : null}
      {viewersOpen ? <PublicationViewersSheetLazy postId={postId} viewCount={model.stats.views} subject="publication" onClose={() => setViewersOpen(false)} /> : null}
    </article>
  );
}
