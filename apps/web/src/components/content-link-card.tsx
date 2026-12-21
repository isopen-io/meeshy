import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import { accentOnMedia } from '@meeshy/shared/utils/accent-on-media';
import type { ContentKind, ContentPathTarget } from '@meeshy/shared/utils/content-link';

import {
  contentLinkTargetQueryOptions,
  contentPostQueryOptions,
  contentPostStateOf,
  contentTargetStateOf,
  type ContentCardDeps,
} from '@/lib/api/content-card';
import { performPostGesture, postGestureRefusalText } from '@/lib/api/feed-gestures';
import { recordTrackingClick } from '@/lib/api/tracking-links';
import { cardTextIn, contentCardModelOf, seesContentViews, type ContentCardModel } from '@/lib/feed/content-card';
import { FEED_FOCUS_PARAM } from '@/lib/feed/feed-focus';
import type { PostToggleKind } from '@/lib/feed/interactions';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { browserClickEnvironment, collectClickContext } from '@/lib/links/click-context';
import { contentRouteOf, type ContentLinkCandidates } from '@/lib/links/content-link';
import { isCleanTap, type TapPoint } from '@/lib/view/clean-tap';
import { impact } from '@/lib/view/haptics';
import { leaveThreadForContentFlow } from '@/lib/view/content-flow-return';
import { openLinkProps } from '@/lib/view/reading-telemetry';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useMinute } from '@/lib/view/use-minute';
import { Link } from '@/routes/route-table';

import { ContentCardAuthorBand, ContentCardStatsBand, TYPE_GLYPH, TYPE_LABEL } from './content-card-face-overlay';
import { ContentCardImagerFace } from './content-card-imager-face';
import { ContentCardMediaBlock, ContentCardSceneBlock, ContentCardSlideshow, ContentCardSoundBlock } from './content-card-visual';
import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';
import { PublicationViewersSheetLazy } from './publication-viewers-sheet-lazy';

import '@/styles/content-card.css';
import '@/styles/content-press.css';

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
 * l'identifiant tire ; l'auteur et le type se posent dessus en haut, les
 * compteurs en bas, sur deux voiles. Le j'aime et le favori sont des
 * commandes OPTIMISTES, par le même port que le fil (`performPostGesture`).
 *
 * **CARTE ÉPURÉE** (#21307, parapluie #21305, directive porteur du
 * 2026-12-02) — « Envoyer » se pose dans la rangée des compteurs, juste
 * avant le favori, et ouvre la vue d'envoi de Meeshy, qui porte la copie, le
 * partage hors Meeshy et l'enregistrement. Il n'y a plus de barre du bas :
 * la zone sous la face ne porte que le TEXTE du contenu, servi par le Prisme,
 * et sa pastille de langue ; un contenu sans texte n'a pas de zone. Rien ne
 * s'y répète : ni type, ni titre, ni copier, ni ouvrir.
 *
 * **TOUCHER LA CARTE OUVRE LE FLUX, JAMAIS LE DÉTAIL** (`OpenLink`) — le
 * Feed positionné sur la publication, les réels sur le réel, le groupe de
 * stories, la page de l'humeur. Un seul lien nommé couvre la face ; le
 * toucher n'est retenu que FRANC (`clean-tap.ts`) : un balayage part à la
 * bulle (répondre, transférer), un appui long ouvre le menu du message. Le
 * texte ne navigue pas, et son clic remonte à la bulle ; seul le clic d'une
 * COMMANDE de la carte s'arrête à elle.
 *
 * **Un lien suivi** (`/l/<jeton>`) attend sa résolution sous un squelette ;
 * s'il ne désigne pas un contenu, le lien de contenu suivant du texte prend sa
 * place (`ContentLinkSlot`).
 */

/** Largeur de la carte, en px CSS — bornée par la bulle qui la porte. */
const CARD_WIDTH = 280;
const CARD_RADIUS = 16;
/** La face d'une publication sans média (post texte, humeur) ; celle d'un son, plus basse. */
const IMAGER_FACE_HEIGHT = 350;
const SOUND_FACE_HEIGHT = 280;
/** Le squelette devine la face attendue d'après l'adresse : un réel ou une story est un portrait. */
const SKELETON_PORTRAIT_HEIGHT = 420;
const SKELETON_HEIGHT = 210;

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

const CARD_CONTROL = 'a, button, input, [role="slider"]';

/** Le clic d'une commande de la carte ne remonte pas jusqu'aux gestes de la bulle (sélection, double appui) ; le reste de la carte est à la bulle. */
const keepControlClicks = (event: MouseEvent<HTMLElement>) => {
  const control = event.target instanceof Element ? event.target.closest(CARD_CONTROL) : null;
  if (control !== null && event.currentTarget.contains(control)) event.stopPropagation();
};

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
  /** La langue choisie sur le MESSAGE qui porte la carte, par ses drapeaux (#21305) : la description la suit. */
  readonly chosenLanguage?: string | undefined;
  /** Le message qui porte la carte : le flux ouvert depuis sa conversation y revient, sur lui (#21339). */
  readonly returnToMessage?: string | undefined;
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
  chosenLanguage,
  returnToMessage,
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
    <ContentCard
      model={model}
      token={token}
      language={language}
      readerLanguages={readerLanguages}
      deps={deps}
      viewerId={viewerId ?? null}
      chosenLanguage={chosenLanguage}
      returnToMessage={returnToMessage}
      onSend={
        viewerId == null || post === undefined
          ? undefined
          : () => void import('@/lib/view/publication-share').then(({ openPublicationShare }) => openPublicationShare({ postId: target.postId, lookup: () => post }))
      }
    />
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

/** Le titre de la carte : « Réel de X », ou le seul type quand l'auteur n'a pas de nom. */
const headOf = (model: ContentCardModel, language: InterfaceLanguage): string =>
  model.author.name === '' ? translate(language, TYPE_LABEL[model.type]) : HEAD_OF[model.type](language, model.author.name);

/** Ce que la carte prononce : ce qu'elle peint, dans l'ordre où elle le peint ; le j'aime et le favori se disent sur leurs boutons. Les vues, à l'auteur seul (#24747). */
function cardLabelOf(model: ContentCardModel, language: InterfaceLanguage, seesViews: boolean): string {
  const head = headOf(model, language);
  const body = [model.moodEmoji, model.text?.full].filter((part): part is string => part !== undefined).join(' ');
  const views = translate(language, model.stats.views === 1 ? 'story.views.count.one' : 'story.views.count.other', { count: String(model.stats.views) });
  const figures = seesViews ? [views, ...(model.viewed === true ? [translate(language, 'content.card.viewed')] : [])].join(', ') : '';
  return [head, body, figures].filter((part) => part !== '').join('. ');
}

/** La réponse d'appui de la face : un voile bref sous le doigt (`content-card.css`), et la carte entière qui se resserre (`content-press.css`). */
const OPEN_PRESS_CLASS = 'content-card-press content-press-source';

/** Les routes du flux qu'ouvre chaque type : le glissé du bord y reste armé tant qu'on y est (#21339). */
const flowRoutesOf = (type: ContentCardModel['routeType']): readonly string[] =>
  type === 'REEL' ? ['reel', 'reels'] : type === 'STORY' ? ['story'] : type === 'STATUS' ? ['mood'] : ['feed'];

/** Le FLUX qui porte un réel, une story, une humeur — jamais leur page de détail. */
const flowRouteOf = (type: ContentCardModel['routeType']) => (type === 'REEL' ? 'reel' : type === 'STORY' ? 'story' : 'mood');

/**
 * LA PORTE DU GESTE (#21307, directive porteur du 2026-12-02) — toucher la
 * carte ouvre le FLUX du contenu, positionné sur lui, jamais son détail : une
 * publication ouvre le Feed sur elle (`/feed?post=<id>`), un réel le lecteur
 * de réels sur lui, une story le groupe de stories de son auteur, une humeur
 * sa page. Un lien suivi compte son clic (`/l/<jeton>`, comme iOS). Un
 * visiteur sans compte, qui n'a pas de flux, suit l'adresse du contenu comme
 * avant. Un toucher qui n'est pas FRANC (un balayage, un appui long) n'ouvre
 * rien : il appartient à la bulle.
 */
function OpenLink({
  model,
  token,
  signedIn,
  onTrackedOpen,
  returnToMessage,
  className,
  children,
  ...rest
}: {
  readonly model: ContentCardModel;
  readonly token: string | null;
  /** Un lecteur connecté a un flux où replacer le contenu ; un visiteur suit l'adresse. */
  readonly signedIn: boolean;
  /** Le message qui porte la carte, dans une conversation : le flux y reviendra (#21339). */
  readonly returnToMessage: string | undefined;
  /** Venue d'un lien suivi : le clic se compte, comme par `/l/<jeton>`. */
  readonly onTrackedOpen: (token: string) => void;
  readonly className: string;
  readonly children?: ReactNode;
} & Readonly<Record<string, unknown>>) {
  const open = openLinkProps(model.postId, 'link_preview');
  const pressed = useRef<TapPoint | null>(null);
  const onPointerDown = (event: ReactPointerEvent) => {
    pressed.current = event.isPrimary ? { x: event.clientX, y: event.clientY, at: Date.now() } : pressed.current;
  };
  const onClick = (event: MouseEvent) => {
    const start = pressed.current;
    pressed.current = null;
    if (!isCleanTap(start, { x: event.clientX, y: event.clientY, at: Date.now() })) {
      event.preventDefault();
      return;
    }
    open.onClick?.();
    if (signedIn && token !== null) onTrackedOpen(token);
    if (signedIn && returnToMessage !== undefined) leaveThreadForContentFlow({ messageId: returnToMessage, flowRoutes: flowRoutesOf(model.routeType) });
  };
  const shared = { draggable: false, onClick, onPointerDown, ...rest };
  const post = { post: model.postId };
  if (!signedIn && token !== null) {
    return (
      <Link to="trackingLink" params={{ token }} {...shared} className={`${className} ${OPEN_PRESS_CLASS}`}>
        {children}
      </Link>
    );
  }
  if (!signedIn || model.routeType === 'REEL' || model.routeType === 'STORY' || model.routeType === 'STATUS') {
    return (
      <Link to={signedIn ? flowRouteOf(model.routeType) : contentRouteOf(model.routeType)} params={post} search={open.search} {...shared} className={`${className} ${OPEN_PRESS_CLASS}`}>
        {children}
      </Link>
    );
  }
  return (
    <Link to="feed" search={{ ...open.search, [FEED_FOCUS_PARAM]: model.postId }} {...shared} className={`${className} ${OPEN_PRESS_CLASS}`}>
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
  chosenLanguage,
  returnToMessage,
  onSend,
}: {
  readonly model: ContentCardModel;
  readonly token: string | null;
  readonly language: InterfaceLanguage;
  readonly readerLanguages: readonly string[];
  readonly deps: ContentCardDeps;
  readonly viewerId: string | null;
  readonly chosenLanguage: string | undefined;
  readonly returnToMessage: string | undefined;
  /** « Envoyer » : la vue d'envoi de Meeshy (#21307) ; absent pour un visiteur, qui n'a personne à qui envoyer. */
  readonly onSend: (() => void) | undefined;
}) {
  const queryClient = useQueryClient();
  const ref = useRef<HTMLElement | null>(null);
  useCardRing(ref, model.author.accentColor);
  const { text: notice, announce } = useLiveAnnouncer();
  const [viewersOpen, setViewersOpen] = useState(false);
  const { postId } = model;
  const onTrackedOpen = useCallback(
    (tracked: string) => void recordTrackingClick(deps, tracked, collectClickContext(browserClickEnvironment())),
    [deps],
  );

  const onToggle = useCallback(
    (kind: PostToggleKind) => {
      impact('light');
      void performPostGesture({ postId, kind, deps: { ...deps, queryClient } }).then((result) => {
        if (!result.ok) announce(postGestureRefusalText(language, result), 'error');
        else if (result.notice !== undefined) announce(translate(language, result.notice));
      });
    },
    [postId, deps, queryClient, announce, language],
  );

  const accent = model.author.accentColor;
  const { visual, text } = model;
  const signedIn = viewerId !== null;
  const seesViews = seesContentViews(model, viewerId);
  const shownText = text === undefined ? undefined : cardTextIn(text, chosenLanguage);
  const page = (face: ReactNode) => (
    <OpenLink model={model} token={token} signedIn={signedIn} onTrackedOpen={onTrackedOpen} returnToMessage={returnToMessage} tabIndex={-1} aria-hidden="true" data-content-card-page-open="" className="block size-full">
      {face}
    </OpenLink>
  );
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
      <ContentCardImagerFace seed={model.seed} {...(model.moodEmoji === undefined ? {} : { emoji: model.moodEmoji })} height={visual.kind === 'sound' ? SOUND_FACE_HEIGHT : IMAGER_FACE_HEIGHT}>
        {visual.kind === 'sound' ? <ContentCardSoundBlock sound={visual.sound} postId={postId} accent={accent} language={language} /> : null}
      </ContentCardImagerFace>
    );
  return (
    <article
      ref={ref}
      data-content-card="card"
      data-content-type={model.type}
      aria-label={cardLabelOf(model, language, seesViews)}
      className="content-card content-press mt-1.5"
      onClick={keepControlClicks}
    >
      <div className="content-card-face" data-content-card-face={visual.kind}>
        <OpenLink
          model={model}
          token={token}
          signedIn={signedIn}
          onTrackedOpen={onTrackedOpen}
          returnToMessage={returnToMessage}
          aria-label={translate(language, 'content.card.open')}
          data-content-card-open=""
          className="content-card-open"
        />
        {face}
        <span className="content-card-veil" data-edge="top" aria-hidden="true" />
        <span className="content-card-veil" data-edge="bottom" aria-hidden="true" />
        <ContentCardAuthorBand model={model} language={language} />
        <span role="status" data-content-card-notice className="content-card-notice">
          {notice}
        </span>
        <ContentCardStatsBand
          model={model}
          language={language}
          actions={{
            onToggle,
            ...(onSend === undefined ? {} : { onSend }),
            ...(seesViews ? { onViewers: () => setViewersOpen(true) } : {}),
          }}
        />
      </div>
      {/* LA ZONE DU BAS PORTE LE TEXTE, ET RIEN D'AUTRE (#21307, puis #21305 sur la build 1994) :
          le texte dans la langue choisie sur le MESSAGE, sinon celui du Prisme ; aucun drapeau
          (ceux du message pilotent la description) ; sans texte, pas de zone. */}
      {shownText === undefined ? null : (
        <div className="content-card-caption" data-content-card-body>
          <span data-content-card-text aria-hidden="true" className="content-card-caption-text" {...(shownText.language === '' ? {} : { lang: shownText.language })}>
            {shownText.body}
          </span>
        </div>
      )}
      {viewersOpen ? <PublicationViewersSheetLazy postId={postId} viewCount={model.stats.views} subject="publication" onClose={() => setViewersOpen(false)} /> : null}
    </article>
  );
}
