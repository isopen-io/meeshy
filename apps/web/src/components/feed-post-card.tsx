import { interactionOf, prismOf } from '@/lib/telemetry/card-context';
import { contentTapOf } from '@/lib/telemetry/content-taps';
import { useContentScrollTelemetry } from '@/lib/telemetry/content-scroll';
import type { ListingContext } from '@/lib/api/social-events-v2-types';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { usePopsOn } from '@/lib/view/use-pops';
import '@/styles/kit-motion.css';
import { contentLinksIn } from '@/lib/links/content-link';
import { EmbeddedLinkText } from './embedded-link-text';

import { PeerAvatar } from './peer-avatar';
import { FeedActionsRow, type CommentHandler, type GestureHandler, type RepostHandler, type ShareHandler } from './feed-actions-row';
import { ModelPostMenu, type PostMenuHost } from './feed-post-menu';
import { FeedRepostEmbed } from './feed-repost-embed';
import { PostContentLinkCard } from './content-link-cards';
import { PersonName } from './person-name';
import { FeedCarouselChrome, FeedCarouselDots } from './feed-carousel-chrome';
import { FeedMediaMosaic } from './feed-media-mosaic';
import { feedMediaOwnerOf, useFeedMediaViewer, type FeedMediaOwner } from './feed-media-viewer';
import { FeedPostReach } from './feed-post-reach';
import { ReelCaption } from './reel-caption';
import { FeedCommentsPreview } from './feed-comments-preview';
import { FeedMediaSurface } from './feed-media-surface';
import { FeedSceneCarousel } from './feed-scene-carousel';
import { FeedSceneMosaic } from './feed-scene-mosaic';
import { FeedSceneSurface } from './feed-scene-surface';
import { useSnapPager } from './use-snap-pager';
import { publicationImageable } from '@/lib/feed/publication-imageable';
import { imagerReel } from '@/lib/reels/reel-imager';
import { RichText } from './rich-text';
import { CAPTION_SCRIM } from './feed-media-mosaic';
import { ViewerCaption } from './viewer-caption';
import { PrismPastille } from './message-blocks';
import { PostPointsMark } from './publication-points-mark';
import { feedCardBody, reelPosterOf, type FeedCardMedia, type FeedCardModel, type FeedCardText } from '@/lib/feed/card-model';
import { isPagedLayout, type TiledLayoutMode } from '@/lib/feed/mosaic-layout';
import { SCENE_ASPECT, cardAspect, clampedCardAspect } from '@/lib/feed/scene-framing';
import { useIsActiveScene } from '@/lib/feed/use-feed-autoplay';
import type { ContentSurface, ImpressionSource } from '@/lib/api/social-events';
import type { OpenOrigin } from '@meeshy/shared/types/content-reach';
import { openOriginOfSurface } from '@/lib/view/content-open';
import { openLinkProps, readingTelemetry, useImpressionRef } from '@/lib/view/reading-telemetry';
import { FEED_TEXT_TRUNCATION_LIMIT, truncateWords } from '@/lib/feed/text';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { Link } from '@/routes/route-table';

/* Le crédit du son (#9678) À LA DEMANDE — jamais un nom de plus dans la table de l'entrée. */
const BackgroundSoundCredit = lazy(() => import('./background-sound-credit'));

/**
 * `FeedPostCard` (#5893) — la carte de publication du fil, DEUX FORMES,
 * miroir § 1.2 de la spécification : `FeedPostCard.swift` (le POST — en-tête
 * AU-DESSUS du média) et `ReelFeedCard.swift` (le RÉEL — plein cadre,
 * identité et actions POSÉES SUR le média, scrim bas). `model.isReel` est le
 * SEUL aiguillage — `resolveFeedCardModel` (`lib/feed/card-model.ts`) a déjà
 * tranché tout le reste (Prisme, accent, géométrie).
 *
 * LES GESTES QUI ÉCRIVENT (#6278) : « Aimer » et « Enregistrer » sont des
 * boutons à bascule DÈS QU'UN HÔTE porte `onGesture` — la carte ne tient
 * aucun état de geste, elle peint `model.viewer` (le cache du fil) et remet
 * l'intention. Sans hôte, ou pour une statistique qui n'a pas encore d'effet,
 * elle reste un `<span>` : un bouton sans effet mentirait (loi 4).
 *
 * **COMMENTER MÈNE AU FIL** — `onComment` rend le compteur de commentaires
 * ATTEIGNABLE (`FeedPostCard.swift`, où le même compteur ouvre
 * `FeedCommentsSheet`). Le web n'a pas de couche modale de fil : l'hôte
 * conduit au détail de la publication, où la liste et le composeur vivent.
 * Le compteur était un `<span>` INERTE, et c'est le défaut nommé par la loi
 * 4 — « cliquer une traduction change-t-il le texte lu ? » posé à un chiffre.
 *
 * **`repostCount` EST UN BOUTON DÈS QU'UN HÔTE SAIT REPARTAGER** (#6278,
 * dernière action de la rangée) — le repost SIMPLE, même hôte que le rail des
 * Réels (`usePostGesture().onRepost`) ; « citer » reste hors tranche (#7463).
 * Sans hôte, statistique inerte (loi 4) ; un repost posé (`viewer.reposted`)
 * ne se défait jamais au clic (append-only, miroir `ReelsViewModel.repostedIds`).
 */

/**
 * LE CARROUSEL — vue 3f de la planche : « un lot de médias se PARCOURT, il
 * ne se contemple pas ». L'index de page vit ICI (`useState`), jamais dans
 * `FeedPostCard`, pour ne pas invalider toute la carte à chaque page
 * (`FeedPostCardCarousel.swift:20-25`).
 */
const SOUND_PAGE_PX = 96;

function FeedMediaCarousel({ media, accent, postId, owner }: { readonly media: readonly FeedCardMedia[]; readonly accent: string; readonly postId?: string; readonly owner: FeedMediaOwner }) {
  const { trackRef, current, scrollTo, trackHandlers } = useSnapPager(media.length);
  const scrollProbe = useContentScrollTelemetry({
    target: postId === undefined || media.length < 2 ? null : { kind: 'post', id: postId },
    contentKind: 'carousel',
    itemsTotal: media.length,
  });
  const noteIndex = scrollProbe.noteIndex;
  useEffect(() => {
    noteIndex(current);
  }, [current, noteIndex]);
  const language = currentInterfaceLanguage();
  const { open, viewer } = useFeedMediaViewer(media, owner);
  const lead = media[0];
  if (lead === undefined) return null;
  const isSoundOnly = media.every((piece) => piece.kind === 'audio' && piece.caption === undefined);

  return (
    <div>
      <div className="relative overflow-hidden" style={{ borderRadius: 12, ...(isSoundOnly ? { height: SOUND_PAGE_PX } : { aspectRatio: `1 / ${lead.ratio}` }) }} data-feed-media data-feed-layout="carousel">
        <div
          ref={trackRef}
          data-feed-media-track
          {...trackHandlers}
          className="scrollbar-none flex size-full overflow-x-auto overscroll-x-contain"
          style={{ scrollSnapType: 'x mandatory' }}
        >
          {media.map((piece, index) => (
            <div
              key={piece.id}
              className="relative size-full shrink-0"
              style={{ scrollSnapAlign: 'start' }}
              {...(index === current ? { 'aria-current': 'true' } : { inert: true })}
            >
              <FeedMediaSurface media={piece} playable onOpen={() => open(index)} />
              {piece.caption !== undefined ? (
                <ViewerCaption
                  probe={{ 'data-feed-carousel-caption': piece.captionOrigin ?? 'media' }}
                  text={piece.caption}
                  trackingLinks={piece.trackingLinks}
                  className="absolute inset-x-0 bottom-0 px-3 py-2 text-check text-on-media"
                  style={CAPTION_SCRIM}
                  lang={piece.captionLanguage}
                />
              ) : null}
            </div>
          ))}
        </div>
        <FeedCarouselChrome
          page={current}
          count={media.length}
          labels={{ previous: translate(language, 'feed.post.media.previous'), next: translate(language, 'feed.post.media.next') }}
          onPrevious={() => scrollTo(current - 1)}
          onNext={() => scrollTo(current + 1)}
        />
      </div>
      <FeedCarouselDots page={current} count={media.length} accent={accent} />
      {viewer}
    </div>
  );
}

/**
 * **L'HEURE RELATIVE EST LA PORTE DE LA PUBLICATION** (#7284) — l'horodatage
 * comme lien permanent est la convention de tous les fils du web, et l'élément
 * était INERTE : on lui donne un effet plutôt que d'en inventer un.
 *
 * Elle porte le nom accessible de sa DESTINATION (« Ouvrir la publication de
 * X »), jamais l'heure : « il y a 2 h » ne dit pas où l'on va, et c'est le
 * seul contrôle du fil qui y mène pour qui n'y voit pas.
 *
 * ELLE EST LA PORTE DE 44, et c'est ce qui rend le calque du corps possible :
 * `check-profile.mjs` exempte un petit contrôle dont l'adresse a DÉJÀ une
 * grande porte (`grandesPortes`, dérivée du relevé). Le calque du texte peut
 * donc faire une ligne de haut sans que rien ne devienne inatteignable.
 */
function FeedPostHeader({ model, storyRing, mood, isDetail, menuHosted, openOrigin, hosts }: { readonly model: FeedCardModel; readonly storyRing?: AuthorStoryRing; readonly mood?: string; readonly isDetail: boolean; readonly menuHosted: boolean; readonly openOrigin: OpenOrigin | null; readonly hosts: CardHosts }) {
  const language = currentInterfaceLanguage();
  return (
    <div className="flex items-center gap-2.5 px-3 pt-3">
      {/* L'AVATAR OUVRE LE PROFIL (#6396), ici comme sur la variante RÉEL, où le
          lien vers le lecteur est un calque FRÈRE de l'identité, jamais son parent. */}
      <PeerAvatar
        presenceKey={model.author.id}
        ringRef={model.author.ring}
        initials={model.author.initials}
        color={model.author.accentColor}
        size={40}
        name={model.author.name}
        {...(model.author.avatarSrc !== undefined ? { src: model.author.avatarSrc } : {})}
        {...(model.author.username !== undefined ? { profileUsername: model.author.username } : {})}
        {...(storyRing === undefined ? {} : { storyRing })}
        {...(mood === undefined ? {} : { mood })}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* L'HEURE QUALIFIE L'AUTEUR — même ligne, miroir
            `FeedPostCard+Header.swift:51-60`. */}
        {/* `items-center` et non `items-baseline` : la porte de 44 ne s'aligne pas
            sur une ligne de base sans creuser la rangée. L'heure reste sur la
            LIGNE DU NOM — c'est ce que la vue `1h` prescrit, pas son mode
            d'alignement. */}
        <div className="flex items-center gap-1.5">
          {/* LE NOM MÈNE OÙ L'AVATAR MÈNE (#7241) — y compris l'anneau de
              story, qui PRIME sur le profil : c'est `identityTarget` qui le
              tranche, une fois, pour les deux moitiés de l'identité. */}
          <PersonName
            name={model.author.name}
            username={model.author.username}
            {...(storyRing === undefined ? {} : { storyRing })}
            className="truncate text-body font-semibold"
            style={{ color: 'var(--color-ios-ink)' }}
          />
          {isDetail ? (
            <span className="shrink-0 text-check" style={{ color: 'var(--color-ios-ink-3)' }}>
              {model.relativeTime}
            </span>
          ) : (
            <Link
              to="post"
              params={{ post: model.id }}
              {...openLinkProps(model.id, openOrigin)}
              aria-label={translate(language, 'feed.post.open', { author: model.author.name })}
              data-feed-post-open="heure"
              className="inline-flex shrink-0 items-center text-check focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ color: 'var(--color-ios-ink-3)', minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
            >
              {model.relativeTime}
            </Link>
          )}
          {/* CE QUE CE POST A RAPPORTÉ AU LECTEUR (#9570) — « · +99 » après la
              date, à sa taille et à son encre ; absent ou nul, rien. */}
          {model.viewerPoints === undefined ? null : <PostPointsMark points={model.viewerPoints} language={language} />}
          {hosts.menu !== undefined && hosts.menu.viewerId === model.author.id ? (
            <FeedPostReach postId={model.id} reach={model.reach} language={language} canOpenViewers={hosts.menu.viewerIsAdministrator === true} />
          ) : null}
        </div>
        {/* LE CRÉDIT DU SON (#9678, vue `1h`) — sa PROPRE ligne sous le nom :
            qui publie et à qui appartient la musique sont deux attributions. */}
        {model.scene === undefined ? null : (
          <Suspense fallback={null}>
            <BackgroundSoundCredit document={model.scene.document} language={language} surface="card" />
          </Suspense>
        )}
      </div>
      {/* LE « ⋯ » EN HAUT À DROITE (#7533) — miroir
          `FeedPostCard+Header.swift:164-241`, après le `Spacer()`. */}
      {menuHosted ? null : <CardMenu model={model} isDetail={isDetail} tone="card" hosts={hosts} />}
    </div>
  );
}

/** Le texte d'un POST — tronqué à 20 mots avec « voir plus »/« voir moins »
 * (`truncateWords`, `lib/feed/text.ts`) ; `lang` porte la langue SERVIE.
 *
 * **ET C'EST LA SEULE SURFACE OÙ LE HASHTAG EST CLIQUABLE** (#7032) : les
 * hashtags n'existent que pour les PUBLICATIONS (`PostHashtag` relie un
 * hashtag à un post, jamais à un message) — d'où `hashtags` posé ICI et nulle
 * part ailleurs. L'enrichissement porte sur le texte AFFICHÉ, donc déjà
 * traduit par le Prisme ET déjà tronqué : c'est ce que le lecteur voit qu'il
 * peut cliquer, jamais un original qu'il ne lit pas. */
function FeedPostText({
  postId,
  text,
  mentions,
}: {
  readonly postId: string;
  readonly text: FeedCardText;
  /* `| undefined` EXPLICITE, et non un `?` seul : sous `exactOptionalPropertyTypes`
     les deux ne disent pas la même chose, et c'est l'ABSENCE de distinction qui
     compte ici. `undefined` est une valeur PORTEUSE de sens pour le Prisme des
     mentions — « le serveur ne s'est pas prononcé, souligne tout handle » — à
     distinguer de `[]`, « il s'est prononcé, n'en souligne aucun ». La passer
     doit donc rester possible, exactement comme `RichText` la déclare. */
  readonly mentions?: readonly string[] | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const textId = useId();
  const language = currentInterfaceLanguage();

  /**
   * **CE QUI EST RÉELLEMENT RENDU** (#7141) — le Prisme sert la traduction par
   * défaut ; ce drapeau ne dit que le GESTE du lecteur, qui a demandé l'original.
   *
   * Il gouverne le TEXTE **et** `lang` ensemble : les séparer ferait prononcer
   * l'espagnol avec une voix anglaise — le défaut que `lang` existe pour
   * empêcher, déplacé d'un cran (motif `showContent={false}`, cycle 123 du
   * `CLAUDE.md` racine). Et il passe AVANT la troncature : c'est le texte LU
   * qu'on coupe, jamais la traduction pendant qu'on lit l'original.
   */
  const [showingOriginal, setShowingOriginal] = useState(false);
  const swaps = usePopsOn(showingOriginal);
  /* LA CARTE REMPLACE SON LIEN (#21307) — l'adresse que la carte de dessous
     représente quitte le texte lu ; le texte publié n'est pas réécrit. */
  const candidates = useMemo(() => contentLinksIn(text.original, { trackingLinks: text.trackingLinks, excludePostId: postId }), [text.original, text.trackingLinks, postId]);
  const read = showingOriginal ? { full: text.original, language: text.originalLanguage } : { full: text.full, language: text.language };

  return (
    <EmbeddedLinkText candidates={candidates} served={read.full} trackingLinks={text.trackingLinks} excludePostId={postId}>
      {(full) => {
        const lu = { ...read, full };
        const truncated = truncateWords(lu.full, FEED_TEXT_TRUNCATION_LIMIT);
        const shown = !truncated.truncated || expanded ? lu.full : truncated.text;
        return (
          <div className="px-3">
            <div className="flex items-start gap-1">
              <RichText
                key={swaps}
                data-feed-text
                id={textId}
                text={shown}
                className={`min-w-0 flex-1 whitespace-pre-wrap text-bubble${swaps === 0 ? '' : ' kit-fade-in'}`}
                {...(lu.language !== '' ? { lang: lu.language } : {})}
                style={{ color: 'var(--color-ios-ink)' }}
                hashtags
                mentions={mentions}
                trackingLinks={text.trackingLinks}
              />
              {/* LA PASTILLE SE GARDE ELLE-MÊME (`servedLanguage === originalLanguage`
                  ⇒ `null`) : une publication non traduite n'annonce rien, et aucune
                  condition n'est tenue en double ici. */}
              <PrismPastille
                servedLanguage={text.language}
                originalLanguage={text.originalLanguage}
                active={showingOriginal ? text.originalLanguage : null}
                language={language}
                subject="post"
                onToggle={() => {
                  readingTelemetry.recordV2(interactionOf(postId, showingOriginal ? 'translation_toggle' : 'original_view'));
                  setShowingOriginal(!showingOriginal);
                }}
              />
            </div>
            {truncated.truncated ? (
              <button
                type="button"
                onClick={() => {
                  if (!expanded) readingTelemetry.recordV2(interactionOf(postId, 'caption_expand'));
                  setExpanded(!expanded);
                }}
                /* CIBLE 44 (charte du chantier, et convention de TOUT le dépôt —
                   `attachment-blocks.tsx:264` pose le même 44 sur une bascule de
                   texte en ligne). La première forme reprenait les 24 pt d'iOS,
                   qui n'a pas la même loi de cible : 24 px est le PLANCHER de
                   WCAG 2.5.8, pas la règle d'ici (revue-correction #5893). */
                aria-expanded={expanded}
                aria-controls={textId}
                className={`${PRESS_FEEDBACK} rounded-chip pb-1.5 text-start text-check font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
                style={{ color: 'var(--color-ios-brand)', minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
              >
                {translate(language, expanded ? 'feed.post.see_less' : 'feed.post.see_more')}
              </button>
            ) : null}
          </div>
        );
      }}
    </EmbeddedLinkText>
  );
}

/** Le RÉEL — plein cadre, identité et actions SUR le média, scrim bas (miroir
 * `ReelFeedCard.swift`). Rendu en AFFICHE IMMOBILE : la lecture reste hors
 * tranche (D-42), le média est son propre repli (poster/placeholder). */
type CardHosts = {
  readonly onGesture?: GestureHandler;
  readonly onShare?: ShareHandler;
  readonly onComment?: CommentHandler;
  readonly onRepost?: RepostHandler;
  /** Le menu « ⋯ » (#7533) — absent, le bouton ne se monte pas (loi 4). */
  readonly menu?: PostMenuHost;
};

/** Les hôtes optionnels passent tels quels — `exactOptionalPropertyTypes`
 * refuse de poser une clé optionnelle à `undefined`. « Republier » tombe sur
 * un contenu dont l'audience le ferme (`repostClosed`, #14501) : le compte
 * reste une statistique lue (loi 4). */
const hostsOf = ({ onGesture, onShare, onComment, onRepost }: CardHosts, model: FeedCardModel): Omit<CardHosts, 'menu'> => ({
  ...(onGesture !== undefined ? { onGesture } : {}),
  ...(onShare !== undefined ? { onShare } : {}),
  ...(onComment !== undefined ? { onComment } : {}),
  ...(onRepost !== undefined && model.repostClosed !== true ? { onRepost } : {}),
});

/** LA BAGUETTE « IMAGER » (#16393, #21836) — le toucher ouvre l'atelier,
 * l'appui long l'export rapide. Les deux natures de carte la posent pareil. */
const imagerHandlersOf = (hosts: CardHosts, model: FeedCardModel): { readonly onImager?: () => void; readonly onImagerQuick?: () => void } =>
  hosts.menu !== undefined && publicationImageable(model) ? { onImager: () => void imagerReel(model), onImagerQuick: () => void imagerReel(model, { quick: true }) } : {};

/** LE « ⋯ » D'UNE CARTE (#7533) — la MÊME pose pour les deux natures, seul le
 * fond change (`tone`). `null` sans hôte de menu. Ce que la rangée porte quitte
 * le ⋯ : « Imager » (#21864), « Partager » et le signet (#25982). */
function CardMenu({ model, isDetail, tone, hosts }: { readonly model: FeedCardModel; readonly isDetail: boolean; readonly tone: 'card' | 'overlay'; readonly hosts: CardHosts }) {
  if (hosts.menu === undefined) return null;
  return (
    <ModelPostMenu
      model={model}
      isDetail={isDetail}
      tone={tone}
      menu={hosts.menu}
      onShare={hosts.onShare}
      onGesture={hosts.onGesture}
      {...railActionsOf(hosts, model)}
    />
  );
}

/** CE QUE LA RANGÉE DE LA CARTE PORTE DÉJÀ (#25982) — les mêmes conditions que
 * `FeedActionsRow` : « Partager » avec son hôte, le signet avec `onGesture`, la
 * baguette avec `imagerHandlersOf`. */
const railActionsOf = (hosts: CardHosts, model: FeedCardModel): { readonly shareInRail: boolean; readonly bookmarkInRail: boolean; readonly imagerInRail: boolean } => ({
  shareInRail: hosts.onShare !== undefined,
  bookmarkInRail: hosts.onGesture !== undefined,
  imagerInRail: imagerHandlersOf(hosts, model).onImager !== undefined,
});

function FeedReelCard({ model, impressionRef, openOrigin, ...hosts }: { readonly model: FeedCardModel; readonly impressionRef: (node: Element | null) => void; readonly openOrigin: OpenOrigin | null } & CardHosts) {
  const poster = reelPosterOf(model);
  const ratio = poster?.ratio ?? 1.25;
  const language = currentInterfaceLanguage();
  const isAuthor = hosts.menu !== undefined && hosts.menu.viewerId === model.author.id;

  return (
    <div
      ref={impressionRef}
      role="group"
      aria-label={translate(language, 'feed.post.reel.of', { author: model.author.name })}
      className="relative overflow-hidden"
      style={{ borderRadius: 18, aspectRatio: `1 / ${ratio}` }}
      data-feed-card="reel"
      /* MÊME identité que la carte de post (#6864) : un marqueur posé sur une
         seule des deux natures est une asymétrie silencieuse — le jour où une
         recette vise un réel par son id, elle trouverait le vide et conclurait
         à l'absence de la carte plutôt qu'à l'absence de l'attribut. */
      data-feed-card-id={model.id}
    >
      {poster !== undefined ? (
        <FeedMediaSurface media={poster} />
      ) : (
        <div className="absolute inset-0" style={{ backgroundColor: 'var(--color-ios-card)' }} />
      )}
      {/* TOUCHER LE RÉEL L'OUVRE (#6457) — miroir `ReelFeedCard.onTapMedia` ⇒
          `ReelsPresenter.present(posts:startId:)`. Le lien couvre la carte
          SOUS tout le reste : le voile, la puce et l'identité le laissent
          passer (`pointer-events-none`), seule la rangée des gestes le
          recouvre. `draggable={false}` : le glisser natif d'une ancre volerait
          le défilement du fil. */}
      <Link
        to="reels"
        {...openLinkProps(model.id, openOrigin, { seed: model.id })}
        aria-label={translate(language, 'reels.open', { author: model.author.name })}
        draggable={false}
        data-feed-reel-open
        className="absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-4"
        style={{ borderRadius: 18, outlineColor: 'var(--color-on-media)' }}
      >
        {null}
      </Link>
      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(to top, var(--color-scrim-strong), transparent 55%)' }} aria-hidden="true" />
      {/* LA PUCE « RÉEL » (§ 1.5 de la spécification, manquante à la première
          forme) — la carte est rendue en AFFICHE IMMOBILE, et un réel dont la
          pièce de tête est une IMAGE (la moitié du corpus de recette de
          staging) ne se distingue alors d'un post par RIEN d'autre que son
          cadrage. La puce nomme le médium tant que la lecture reste hors
          tranche (D-42). */}
      <span
        data-feed-reel-chip
        className="pointer-events-none absolute top-3 start-3 rounded-chip px-2 py-0.5 text-check font-semibold text-on-media"
        style={{ backgroundColor: 'var(--color-scrim)' }}
      >
        {translate(language, 'feed.post.reel.chip')}
      </span>
      {/* LE « ⋯ » EN HAUT À DROITE, AU-DESSUS du lien qui couvre la carte —
          miroir `ReelFeedCard.swift:297-325` (disque sombre sur le média). */}
      <div className="absolute top-1 end-1">
        <CardMenu model={model} isDetail={false} tone="overlay" hosts={hosts} />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-2 p-3">
        <div data-feed-reel-identity="" className="pointer-events-auto flex items-center gap-2 self-start">
          <PeerAvatar
            presenceKey={model.author.id}
            ringRef={model.author.ring}
            initials={model.author.initials}
            color={model.author.accentColor}
            size={34}
            name={model.author.name}
            {...(model.author.avatarSrc !== undefined ? { src: model.author.avatarSrc } : {})}
            {...(model.author.username !== undefined ? { profileUsername: model.author.username } : {})}
          />
          <div className="flex min-w-0 flex-col">
            <PersonName name={model.author.name} username={model.author.username} className="truncate text-body font-semibold text-on-media" />
            {model.author.username !== undefined || isAuthor ? (
              <div className="flex min-w-0 items-center gap-1.5 text-check text-on-media-2">
                {model.author.username === undefined ? null : <span className="truncate">@{model.author.username}</span>}
                {isAuthor ? <FeedPostReach postId={model.id} reach={model.reach} language={language} canOpenViewers={hosts.menu?.viewerIsAdministrator === true} ink="var(--color-on-media-2)" /> : null}
              </div>
            ) : null}
          </div>
        </div>
        {model.text !== undefined ? (
          <div className="pointer-events-none">
            <ReelCaption text={model.text} mentions={model.validatedMentions} language={language} expandable={false} clampLines={2} className="text-check" ink="var(--color-on-media-2)" />
          </div>
        ) : null}
        <div className="pointer-events-auto">
          <FeedActionsRow
            postId={model.id}
            stats={model.stats}
            viewer={model.viewer}
            tone="onDark"
            {...hostsOf(hosts, model)}
            {...imagerHandlersOf(hosts, model)}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * `onOpenScene`/`registerScene` — LES DEUX HÔTES DE LA SCÈNE (D-78, #6898) :
 * le premier remet l'intention d'ouvrir une scène précise — `useSceneGallery`
 * (#6902, `routes/feed.tsx`/`routes/post.tsx`) l'ouvre EN PLACE, à l'ÉCHELLE
 * uniforme et centrée (`SceneFullscreenGallery`, `MediaViewer` réutilisée) ;
 * sans hôte, `FeedSceneSurface` ne pose aucun bouton, jamais un tap sans
 * effet (loi 4). Le second enregistre la boîte de la carte auprès du magasin
 * d'élection (`useFeedAutoplayRoot.registerScene`, `lib/feed/use-feed-
 * autoplay.ts`) — une réf de rappel STABLE (voir son doc-comment), jamais une
 * réf inline.
 */
type SceneHosts = {
  readonly preferredLanguages?: readonly string[];
  readonly onOpenScene?: (postId: string, sceneIndex: number) => void;
  readonly registerScene?: (id: string, node: Element | null) => void;
};

/**
 * **LE CALQUE QUI OUVRE LA PUBLICATION** (#7284) — LE TEXTE, et le texte seul.
 *
 * La fiche `/post/$post` existait, complète et routée, et RIEN dans le fil n'y
 * menait : le seul lien du dépôt vivait dans `notification-row.tsx`. Une liste
 * sans son lien rend sa fiche inatteignable, et aucun gate ne le voit — les
 * témoins de la route passent, ceux de la carte passent, et le produit est
 * cassé entre les deux.
 *
 * **ÉCART ASSUMÉ AVEC iOS, ET IL SE CONSIGNE ICI.** `FeedPostCard.swift`
 * enferme l'EN-TÊTE *et* le texte dans sa zone tapable
 * (`.contentShape(Rectangle()).onTapGesture`) ; le web n'enferme que le TEXTE.
 * Ce n'est pas une infidélité, c'est une contrainte de plateforme :
 * `contentShape` donne à SwiftUI une zone qui n'entre pas en concurrence avec
 * les gestes de ses enfants, là où un calque CSS est un CONTRÔLE parmi les
 * autres. `check-profile.mjs` exige qu'un contrôle POSSÈDE SON CENTRE — ce qui
 * fait qu'un doigt visant le milieu d'une cible atteint cette cible — et un
 * calque étiré ne peut pas posséder le sien quand d'autres contrôles vivent
 * dans sa région. L'en-tête porte l'avatar et le nom, deux `<Link>` : mesuré,
 * le centre du calque tombait sur le nom de l'auteur (320x568 et 390x844,
 * pile `A(/u/...)` au-dessus de `A[open](/post/...)`). L'identité SORT donc de
 * la région couverte, et l'heure relative devient la porte de l'en-tête.
 * **Ne pas « corriger » cet écart en réétendant le calque à l'en-tête : il
 * rouvrirait ce défaut.**
 *
 * **CE QUI RESTE DEHORS, ET POURQUOI.** iOS sort déjà chaque autre surface du
 * geste, en l'écrivant : la scène ouvre le PLEIN ÉCRAN (directive porteur
 * 2026-09-05 — « la scène EST le contenu : la toucher demande à la voir en
 * grand, pas à lire ses commentaires »), le média a « its own fullscreen
 * gesture », la rangée d'actions est « not inside the tap target ».
 *
 * **LE CALQUE PASSE SOUS, LE TEXTE LAISSE TRAVERSER.** Un `<a>` englobant est
 * exclu : les mentions, les hashtags et les URL du corps sont DÉJÀ des liens,
 * et un `<a>` imbriqué se rend sans s'activer — le défaut que #7251 vient de
 * corriger sur la rangée de conversation. Le calque couvre donc le texte SOUS
 * lui ; le texte est `pointer-events-none` et ses cibles internes ré-arment le
 * clic.
 *
 * **ET « SOUS » EST UNE QUESTION D'ORDRE DE PEINTURE, PAS D'ORDRE DU DOCUMENT.**
 * `pointer-events-auto` rend une cible HITTABLE, il ne la REMONTE pas : un
 * élément ré-armé qu'un calque recouvre reste inatteignable. Un
 * `position: absolute` peint à l'étape 8 de l'ordre de peinture CSS, le
 * contenu en flux normal aux étapes 4 à 7. D'où `relative z-[1]` sur
 * l'enveloppe : elle passe AU-DESSUS du calque avec tous ses descendants tout
 * en restant TRANSPARENTE au doigt, si bien que le texte tombe toujours sur le
 * calque et que les mentions gagnent. UN seul élément positionné plutôt qu'un
 * par cible.
 *
 * **LE CALQUE EST LE DOUBLON, L'HEURE EST LE CONTRÔLE.** Deux liens de même
 * destination se liraient deux fois et prendraient deux tours de clavier : le
 * calque sort donc de l'arbre d'accessibilité et du parcours (`aria-hidden`,
 * `tabIndex={-1}`), exactement comme le lien d'avatar dupliqué de
 * `lens-row.tsx`. Il est GÉNÉREUX au doigt, jamais annoncé ; l'heure est
 * annoncée, focusable, et fait 44.
 *
 * `isDetail` — **LA FICHE NE MÈNE PAS À ELLE-MÊME.** `routes/post.tsx` monte
 * cette même carte sur le détail. Le défaut par DÉFAUT est le geste PRÉSENT :
 * un hôte qui arrive demain l'obtient sans rien câbler, là où un rappel à
 * passer se serait oublié — ce qui est arrivé deux fois à `onComment` (#7113,
 * `routes/post-card-hosts.test.ts`).
 */
function FeedPostOpenZone({
  postId,
  isDetail,
  openOrigin,
  children,
}: {
  readonly postId: string;
  readonly isDetail: boolean;
  readonly openOrigin: OpenOrigin | null;
  readonly children: ReactNode;
}) {
  if (isDetail) {
    return <div data-feed-post-open-zone>{children}</div>;
  }
  return (
    <div className="relative" data-feed-post-open-zone>
      <Link
        to="post"
        params={{ post: postId }}
        {...openLinkProps(postId, openOrigin)}
        aria-hidden
        tabIndex={-1}
        draggable={false}
        data-feed-post-open="corps"
        className="absolute inset-0"
        style={{ borderRadius: 12 }}
      >
        {null}
      </Link>
      <div
        data-feed-post-open-through
        className="pointer-events-none relative z-[1] [&_a]:pointer-events-auto [&_button]:pointer-events-auto"
      >
        {children}
      </div>
    </div>
  );
}

/**
 * LE VISUEL D'UN POST (D-78, #6898) — LA SCÈNE d'abord (`model.scene`), le
 * MÉDIA en repli (`model.media`, D-70) quand `storyEffects` est absent,
 * invalide, ou `v < 3`. La forme (mono-scène / carrousel / mosaïque) suit
 * exactement celle du média (§ 1.3 de la spécification `scenes-fil`) : seule
 * la SOURCE de la tuile change.
 */
function FeedPostVisual({
  model,
  active,
  preferredLanguages,
  onOpenScene,
  registerScene,
}: {
  readonly model: FeedCardModel;
  readonly active: boolean;
} & SceneHosts) {
  // **RÉFS DE RAPPEL STABLES** (motif `use-out-of-view.ts`/`use-feed-autoplay.ts`)
  // — appelées AVANT tout retour anticipé (règle des Hooks). Une réf inline
  // (`ref={(n) => registerScene(model.id, n)}` recréée à CHAQUE rendu) fait
  // désinscrire puis réinscrire la boîte à CHAQUE bascule d'élection (le
  // rendu déclenché par `useIsActiveScene`) : la réinscription relance
  // l'observation, dont la notification relance l'élection, qui relance le
  // rendu — une BOUCLE SANS FIN, mesurée : deux scènes cinématiques
  // adjacentes jouaient alors SIMULTANÉMENT, chacune alternant `playing`
  // à la fréquence des trames (§ 5.7 de la spécification, gate rouge avant
  // ce correctif).
  const registerBox = useCallback(
    (node: Element | null) => registerScene?.(model.id, node),
    [registerScene, model.id],
  );
  const openScene = useCallback((index: number) => onOpenScene?.(model.id, index), [onOpenScene, model.id]);

  const scene = model.scene;
  if (scene !== undefined) {
    const { document, carrier } = scene;
    const languages = preferredLanguages ?? [];
    const openHost = onOpenScene !== undefined ? { onOpenScene } : {};

    if (document.scenes.length === 1) {
      const firstScene = document.scenes[0]!;
      const boxAspect = clampedCardAspect(cardAspect(firstScene) ?? SCENE_ASPECT);
      return (
        <div
          {...(registerScene !== undefined ? { ref: registerBox } : {})}
          data-feed-scene-box
          className="relative overflow-hidden"
          style={{ aspectRatio: String(boxAspect), borderRadius: 16 }}
        >
          <FeedSceneSurface
            document={document}
            sceneIndex={0}
            carrier={carrier}
            preferredLanguages={languages}
            active={active}
            frame="page"
            authorName={model.author.name}
            {...(onOpenScene !== undefined ? { onOpen: openScene } : {})}
          />
        </div>
      );
    }

    return isPagedLayout(model.layout) ? (
      <FeedSceneCarousel
        document={document}
        carrier={carrier}
        preferredLanguages={languages}
        accent={model.author.accentColor}
        active={active}
        authorName={model.author.name}
        {...openHost}
        {...(registerScene !== undefined ? { registerRef: registerBox } : {})}
      />
    ) : (
      <FeedSceneMosaic
        document={document}
        carrier={carrier}
        preferredLanguages={languages}
        layout={model.layout as TiledLayoutMode}
        authorName={model.author.name}
        {...openHost}
      />
    );
  }

  if (model.media.length === 0) return null;
  const owner = feedMediaOwnerOf(model);
  return isPagedLayout(model.layout) || model.media.length < 2 ? (
    <FeedMediaCarousel media={model.media} accent={model.author.accentColor} postId={model.id} owner={owner} />
  ) : (
    <FeedMediaMosaic media={model.media} layout={model.layout as TiledLayoutMode} owner={owner} />
  );
}

export function FeedPostCard({ model, preferredLanguages, onOpenScene, registerScene, storyRing, mood, isDetail = false, menuHosted = false, impressionSource = 'feed', impressionSurface = 'feed', listing, ...hosts }: { readonly model: FeedCardModel; readonly storyRing?: AuthorStoryRing; readonly mood?: string; readonly isDetail?: boolean; readonly menuHosted?: boolean; readonly impressionSource?: ImpressionSource | null; readonly impressionSurface?: ContentSurface; readonly listing?: ListingContext } & CardHosts & SceneHosts) {
  // La lecture est une VALEUR REÇUE du magasin d'élection (#6898 § 5.3) —
  // JAMAIS un état local : seules les deux cartes dont le booléen bascule se
  // re-rendent (Zero Unnecessary Re-render).
  const active = useIsActiveScene(model.id);
  // L'IMPRESSION DE LA CARTE (#10401) — une par apparition, posée ICI pour
  // que tout écran qui monte la carte (fil, profils, hashtag, favoris) compte
  // sans rien câbler. Le détail compte la sienne (`detail`) à l'ouverture.
  const prism = prismOf(model.text);
  const impressionRef = useImpressionRef(model.id, isDetail ? null : impressionSource, impressionSurface, {
    ...(listing === undefined ? {} : { listing }),
    targetKind: model.isReel ? 'reel' : 'post',
    ...(prism === undefined ? {} : { prism }),
  });
  /* LE TAP OUVRE DEPUIS CE LISTING (#10483) — l'engagement `open` et
     `?from=<origine>` ; la fiche elle-même n'ouvre rien. */
  const openOrigin = isDetail ? null : openOriginOfSurface(impressionSurface);
  /* LES TAPS D'IDENTITÉ (#10502) — un écouteur pour l'auteur, les mentions et
     les hashtags, en CAPTURE : `peekProfileOnClick` peut arrêter le clic. */
  const postId = model.id;
  const onTapCapture = useCallback((event: { readonly target: EventTarget | null }) => {
    const tap = contentTapOf(event.target);
    if (tap !== null) readingTelemetry.recordV2(interactionOf(postId, tap));
  }, [postId]);

  if (model.isReel) return <FeedReelCard model={model} impressionRef={impressionRef} openOrigin={openOrigin} {...hostsOf(hosts, model)} {...(hosts.menu === undefined ? {} : { menu: hosts.menu })} />;

  // Repli du contenu sur la légende d'un média SEUL (#6864, `resolveMedia`) :
  // le texte du post est alors DÉJÀ peint comme légende par `FeedMediaCarousel`
  // — le répéter ici peindrait deux fois la même phrase sur la même carte.
  // Une carte à SCÈNE ne monte pas `FeedMediaCarousel` et ne descend jamais le
  // texte du post en légende (`resolveSceneCaption`) : son texte reste ICI.
  // La PRÉSÉANCE iOS du corps (`feedCardBody`) : la scène, le média et la
  // carte citée ne se peignent jamais en doublon. Le repli de légende ne vaut
  // que si le média est effectivement PEINT.
  const body = feedCardBody(model);
  const soleMedia = body.visual && model.scene === undefined && model.media.length === 1 ? model.media[0] : undefined;
  const bodyText = model.text !== undefined && soleMedia?.caption === model.text.full ? undefined : model.text;
  /* LA CARTE DU PREMIER LIEN DE CONTENU DU TEXTE (#19334) — sous le texte, à la
     place de la façade vidéo d'iOS ; sous le visuel quand le texte y est peint
     en légende. L'ORIGINAL, jamais la traduction : une URL ne se traduit pas. */
  const linkCard =
    model.text === undefined ? null : (
      <PostContentLinkCard className="px-3" postId={model.id} text={model.text.original} trackingLinks={model.text.trackingLinks} />
    );

  return (
    <article
      ref={impressionRef}
      className="flex flex-col gap-2 pb-3"
      style={{ backgroundColor: 'var(--color-ios-card)', borderRadius: 18, border: '0.5px solid var(--color-edge)' }}
      data-feed-card="post"
      onClickCapture={onTapCapture}
      /* L'IDENTITÉ DU POST, pour que la recette puisse viser UNE carte (#6864).
         `key={model.id}` existe déjà côté route, mais une clé de réconciliation
         n'est pas un attribut rendu : rien dans le DOM ne distinguait deux
         cartes. Un gate devait alors cibler par le TEXTE attendu — fragile, et
         incapable de dire de quelle publication il parle. */
      data-feed-card-id={model.id}
    >
      <FeedPostHeader model={model} isDetail={isDetail} menuHosted={menuHosted} openOrigin={openOrigin} hosts={hosts} {...(storyRing === undefined ? {} : { storyRing })} {...(mood === undefined ? {} : { mood })} />
      {bodyText !== undefined ? (
        <FeedPostOpenZone postId={model.id} isDetail={isDetail} openOrigin={openOrigin}>
          <FeedPostText postId={model.id} text={bodyText} mentions={model.validatedMentions} />
        </FeedPostOpenZone>
      ) : null}
      {bodyText === undefined ? null : linkCard}
      {/* Un post à SCÈNES SANS média (cas réel, § 3 de la spécification) ne
          doit plus rester nu sous son texte (D-78) : `body.visual` porte donc
          sur `model.scene` autant que sur `model.media.length`. */}
      {body.visual ? (
        <div className="px-3">
          <FeedPostVisual
            model={model}
            active={active}
            {...(preferredLanguages !== undefined ? { preferredLanguages } : {})}
            {...(onOpenScene !== undefined ? { onOpenScene } : {})}
            {...(registerScene !== undefined ? { registerScene } : {})}
          />
        </div>
      ) : null}
      {bodyText === undefined ? linkCard : null}
      {/* LA PUBLICATION CITÉE (#6278 c) — miroir `FeedPostCard.swift:822-910`,
          APRÈS le visuel (`:668-678`). Sa propre porte (`/post/<original>`)
          reste HORS de `FeedPostOpenZone` : deux `<a>` de destinations
          différentes ne s'imbriquent pas. */}
      {body.repostOf !== undefined ? (
        <div className="px-3">
          <FeedRepostEmbed repost={body.repostOf} openOrigin={openOrigin} />
        </div>
      ) : null}
      <div className="px-3">
        <FeedActionsRow
          postId={model.id}
          stats={model.stats}
          viewer={model.viewer}
          tone="onLight"
          {...hostsOf(hosts, model)}
          {...imagerHandlersOf(hosts, model)}
        />
      </div>
      {isDetail ? null : <FeedCommentsPreview model={model} onComment={hosts.onComment} />}
    </article>
  );
}
