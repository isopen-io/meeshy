import { useScrollDepthTelemetry } from '@/lib/telemetry/scroll-depth';
import { LiveAnnouncement } from '@/components/live-announcement';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { CommentThread } from '@/components/comment-thread';
import { FeedPostCard } from '@/components/feed-post-card';
import { ModelPostMenu } from '@/components/feed-post-menu';
import { Glyph } from '@/components/glyph';
import { SceneFullscreenGallery } from '@/components/scene-fullscreen-gallery';
import { RefusedContentBackdrop, RefusedContentNotice, refusalViewOf } from '@/components/refused-content';
import { isContentRefusal as isRefusal, useVisitorInvitation } from '@/components/visitor-invitation';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { usePost } from '@/lib/api/query';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { publicationImageable } from '@/lib/feed/publication-imageable';
import { useFeedAutoplayRoot } from '@/lib/feed/use-feed-autoplay';
import { useSceneGallery } from '@/lib/feed/use-scene-gallery';
import { useOnline } from '@/lib/net/online';
import { useParams, useRoute, useSearch } from '@/lib/router';
import { COMMENTS_ANCHOR, revealComments, useCommentsReveal } from '@/lib/view/comments-anchor';
import { useMinute } from '@/lib/view/use-minute';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { returnToOrigin } from '@/lib/view/header-back';
import { usePublicationRoom } from '@/lib/view/use-publication-room';
import { READING_COLUMN_STYLE } from '@/lib/view/reading-column';
import { detailImpressionSourceOf, dwellContentTypeOf, useReadingSession, useViewAttribution } from '@/lib/view/reading-telemetry';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { Link, href, navigate } from '@/routes/route-table';

import { FeedSkeleton } from './feed';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';

/**
 * LE DÉTAIL D'UNE PUBLICATION (#6278, D-48, D-49) — `/post/$post` et
 * `/feeds/post/$post`, miroir réduit de `PostDetailView.swift` : la carte du
 * fil, en entier, avec ses gestes. Même modèle (`resolveFeedCardModel` — le
 * Prisme, l'accent, la géométrie ne se recalculent jamais ici, D-14), même
 * hôte des gestes (`usePostGesture`), même cache que le fil pour l'état du
 * lecteur (`performPostGesture` bascule les deux).
 *
 * **LES COMMENTAIRES VIVENT ICI** — `CommentThread` (liste + composeur,
 * `components/comment-thread.tsx`), la surface que le lecteur de stories
 * partage. C'est là que mène le compteur de commentaires de TOUTE carte du
 * fil : il était un `<span>` inerte, il conduit désormais à ce fil.
 *
 * **ET L'ANCRE ARRIVE VRAIMENT** (#7113) — `/post/$post#commentaires` était
 * l'adresse que le compteur visait, mais le routeur ne lit pas le fragment et
 * ce `<main>`-ci défile pour son compte : le lecteur atterrissait EN HAUT
 * d'une carte pleine hauteur. `useCommentsReveal` l'honore à l'arrivée, une
 * fois la publication SERVIE — un refus n'ouvre aucun fil (D-6), donc révéler
 * plus tôt viserait le vide.
 *
 * Le compteur de CETTE carte ne navigue pas — le fil est déjà sous elle. Il
 * révèle, par la même fonction : un hôte de moins qui réécrit le geste.
 *
 * **AIMER, MODIFIER ET SUPPRIMER UN COMMENTAIRE** sont livrés (#7135,
 * `lib/api/comment-gestures.ts`) : chaque geste a un effet immédiat, et le
 * refus du réseau le reprend sur SA rangée.
 *
 * **LE MENU « ⋯ » DE LA CARTE EST CÂBLÉ** (#7534, suivi de #7533 — la fiche
 * en manquait) : `usePostGesture().menu` est déstructuré ici comme sur les
 * quatre autres hôtes (`feed.tsx`, `bookmarks.tsx`, `hashtag.tsx`,
 * `user-profile.tsx`), et `isDetail` retire déjà l'entrée « Ouvrir »
 * (`feed-post-card.tsx`, `postMenuEntries`).
 *
 * CE QUI N'EST PAS REPRIS, ASSUMÉ : la republication, et dans le fil de
 * commentaires lui-même RÉPONDRE (les réponses imbriquées, le compteur
 * `↰ N`), les médias d'un commentaire et les échos socket — chacun à sa
 * propre marche, toutes tenues par #7118.
 */

export function PostDetailHeader({ trailing }: { readonly trailing?: ReactNode } = {}) {
  return (
    <header className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
      <Link
        to="feed"
        replace
        onClick={returnToOrigin}
        aria-label={translate(currentInterfaceLanguage(), 'reels.back')}
        className="grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="caretLeft" size={20} className="rtl:-scale-x-100" />
      </Link>
      <h1 className="text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
        {translate(currentInterfaceLanguage(), 'post.detail.title')}
      </h1>
      {trailing === undefined ? null : (
        <>
          <span className="flex-1" />
          {trailing}
        </>
      )}
    </header>
  );
}

export function PostDetailError({ online, onRetry, isPending = false }: { readonly online: boolean; readonly onRetry: () => void; readonly isPending?: boolean }) {
  const language = currentInterfaceLanguage();
  return (
    <div className="grid flex-1 content-center">
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={translate(language, online ? 'post.detail.error' : 'common.offline')}
        message={translate(language, online ? 'post.detail.error.body' : 'post.detail.offline.body')}
        primary={{ title: translate(language, 'common.retry'), perform: onRetry, isPending }}
      />
    </div>
  );
}

export type PostDetailBody = 'card' | 'visitor-refused' | 'refused' | 'error' | 'loading';

/**
 * CE QUE LE DÉTAIL MONTRE, selon le verdict de la passerelle (#10314, #10318).
 * Un refus — 403 et 404 confondus (D-6) — se présente comme un réel refusé
 * (`components/refused-content.tsx`) : le noir de média, l'invitation par-dessus
 * pour un visiteur, la notice « Retour » pour un membre. Une panne garde
 * « Réessayer » — jamais confondue avec un refus.
 */
export function postDetailBodyOf(input: {
  readonly served: boolean;
  readonly visitor: boolean;
  readonly refused: boolean;
  readonly failed: boolean;
}): PostDetailBody {
  if (input.served) return 'card';
  if (input.refused) return refusalViewOf({ visitor: input.visitor }) === 'invitation' ? 'visitor-refused' : 'refused';
  return input.failed ? 'error' : 'loading';
}

export default function PostDetailScreen() {
  const { post: postId } = useParams<'/post/$post'>();
  const post = usePost(postId);
  /* LA SALLE DE LA PUBLICATION (#7395) — la seule audience par laquelle le
     lecteur qui n'est pas ami de l'auteur reçoit la traduction du texte et les
     commentaires en direct. Tenue dès l'ouverture : un refus (403/404) est
     refusé aussi par `post:join`, indistinctement (D-6). */
  usePublicationRoom(postId);
  const online = useOnline();
  const displayLanguages = useDisplayLanguages();
  const chosen = useContentChoices();
  const minute = useMinute();
  /* SUPPRIMÉE, LA FICHE SE QUITTE (revue-correction #7534) — miroir
     `PostDetailView.swift` (`router.pop()` après `deletePost`) ; vers le FIL,
     comme le retour de l'en-tête, et en REMPLAÇANT l'adresse : un retour
     arrière ne doit pas rouvrir une publication qui n'existe plus. */
  const { announcement, tone, onGesture, onShare, onRepost, repostConfirm, menu } = usePostGesture({
    onDeleted: () => navigate(href('feed'), true),
  });
  const frame = useRef<HTMLElement | null>(null);
  // MÊME élection que le fil (#6898 § 5.3) — un `IntersectionObserver`
  // dédié à ce scrollport.
  const { registerScene } = useFeedAutoplayRoot(frame);
  // LE PLEIN ÉCRAN D'UNE SCÈNE (#6902) — MÊME hôte que le fil (`routes/feed.tsx`).
  const sceneGallery = useSceneGallery();
  const [search] = useSearch();
  const commentsTitle = translate(currentInterfaceLanguage(), 'comments.title');
  const commentsAnchor = useRef<HTMLDivElement | null>(null);
  /* LE FRAGMENT D'ARRIVÉE, lu UNE fois : c'est l'adresse par laquelle ce
     lecteur est entré, pas celle où il en sera dans dix gestes. */
  const arrivalHash = useRef(typeof window === 'undefined' ? '' : window.location.hash).current;
  useCommentsReveal({ anchor: commentsAnchor, ready: post.data !== undefined, hash: arrivalHash });
  const onComment = useCallback(() => revealComments(commentsAnchor.current), []);

  const model = useMemo(
    () => (post.data === undefined ? undefined : resolveFeedCardModel(post.data, { preferredLanguages: displayLanguages, chosen, now: new Date() })),
    // `minute` réévalue `new Date()` (même motif que `feed.tsx`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [post.data, displayLanguages, chosen, minute],
  );
  /* LE VISITEUR D'UN LIEN PARTAGÉ (#9149) — la publication en fond, servie
     sans compte si elle est publique, l'invitation par-dessus ; chaque geste
     qui exige un compte la rappelle. Une humeur (`/mood/`) a son libellé. */
  const { key: routeKey } = useRoute();
  const invitation = useVisitorInvitation({
    kind: routeKey === 'mood' ? 'mood' : 'post',
    state: model !== undefined ? 'served' : isRefusal(post.error) ? 'refused' : 'pending',
  });
  const { visitor, ask } = invitation;
  const [composerSlot, setComposerSlot] = useState<HTMLDivElement | null>(null);
  const [noticeSlot, setNoticeSlot] = useState<HTMLDivElement | null>(null);
  const pinsComposer = model !== undefined && !visitor;
  const body = postDetailBodyOf({ served: model !== undefined, visitor, refused: isRefusal(post.error), failed: post.isError });
  /* LA LECTURE DU DÉTAIL (#10401) — ouvrir une publication est une
     impression `detail` ET une vue, comptées tout de suite ; la durée et la
     séance partent à la sortie. Miroir `PostDetailViewModel` (iOS). La vue
     porte PAR OÙ la fiche est arrivée (#10483) : un tap de listing, une
     notification, un lien de suivi ou de partage, un autre site, ou rien. */
  const attribution = useViewAttribution();
  useScrollDepthTelemetry({ frame, target: model === undefined ? null : { kind: 'post', id: model.id }, contentKind: 'thread', surface: 'detail' });
  useReadingSession({
    postId: model?.id,
    active: model !== undefined,
    contentType: dwellContentTypeOf(post.data?.type),
    surface: 'detail',
    impressionSource: detailImpressionSourceOf(search),
    openView: true,
    attribution: () => attribution,
  });

  // `?scene=N` — LE LIEN PROFOND (#6902, § F de la spécification) : l'ADRESSE
  // que le carrousel de scène (`Next scene`, `share-url.ts`) et un lien reçu
  // peuvent porter. HONORÉ À L'ENTRÉE, une seule fois par publication chargée
  // — `boundedSceneIndex` (`gallery-lot.ts`) le BORNE dans
  // `SceneFullscreenGallery`, jamais une page vide sur un index périmé.
  useEffect(() => {
    if (model === undefined || model.scene === undefined) return;
    const raw = search.get('scene');
    if (raw === null) return;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    sceneGallery.onOpenScene(model.id, parsed);
    // N'ouvrir qu'À L'ENTRÉE de CETTE publication — jamais rejouer au clic
    // d'un lecteur qui a déjà refermé la galerie sur le même écran.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.id, model?.scene !== undefined]);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <PostDetailHeader
        {...(model !== undefined && !visitor && !model.isReel
          ? { trailing: <ModelPostMenu model={model} isDetail tone="card" menu={menu} onShare={onShare} onGesture={onGesture} shareInRail bookmarkInRail imagerInRail={publicationImageable(model)} /> }
          : {})}
      />
      <div ref={setNoticeSlot} className="relative flex min-h-0 flex-1 flex-col">
        <LiveAnnouncement text={announcement} tone={tone} marker="feed" {...(pinsComposer ? { bottomOffset: '12px' } : {})} />
        {/* LA MÊME COLONNE QUE LE FIL (#7449) — cet écran EST la destination du
            geste d'ouverture d'une carte : laissé pleine largeur, il aurait
            étiré, à UN tap du fil borné, la carte que le fil venait de borner.
            Elle est ici sur le SCROLLPORT et non sur les cartes, parce que cet
            écran n'a aucun chrome à l'intérieur de son défilement — pas de
            plateau de stories à laisser courir de bord à bord. L'en-tête, lui,
            prend la fenêtre, comme celui du fil. */}
        <main ref={frame} id="contenu" className={`scrollbar-none flex flex-1 flex-col overflow-y-auto px-3 ${pinsComposer ? '' : 'pb-safe'}`} style={READING_COLUMN_STYLE}>
          {model !== undefined ? (
            <FeedPostCard
              model={model}
              /* LA FICHE NE MÈNE PAS À ELLE-MÊME (#7284) — cet écran EST la
                 destination du geste d'ouverture ; l'y poser ajouterait un tour
                 de clavier vers la page courante. C'est le SEUL hôte de la carte
                 qui le déclare, et `routes/post-card-hosts.test.ts` le garde. */
              isDetail
              onGesture={visitor ? ask : onGesture}
              onShare={visitor ? ask : onShare}
              onComment={visitor ? ask : onComment}
              onRepost={visitor ? ask : onRepost}
              {...(visitor ? {} : { menu })}
              menuHosted={!model.isReel && !visitor}
              preferredLanguages={displayLanguages}
              onOpenScene={sceneGallery.onOpenScene}
              registerScene={registerScene}
            />
          ) : body === 'visitor-refused' ? (
            <RefusedContentBackdrop />
          ) : body === 'refused' ? (
            <RefusedContentNotice language={currentInterfaceLanguage()} onBack={() => navigate(href('feed'), true)} />
          ) : body === 'error' ? (
            <PostDetailError online={online} onRetry={() => void post.refetch()} isPending={post.isFetching} />
          ) : (
            <div aria-busy="true" aria-label={translate(currentInterfaceLanguage(), 'post.detail.loading')}>
              <FeedSkeleton />
            </div>
          )}
          {/* LE FIL — seulement sur une publication SERVIE : l'ouvrir sur un
              refus (D-6) dirait que la publication existe. Le même argument que
              la carte elle-même, appliqué à ce qui la suit. */}
          {model !== undefined && !visitor ? (
            <div id={COMMENTS_ANCHOR} ref={commentsAnchor} className="flex flex-col pt-2">
              <h2 className="text-body font-semibold px-1 pb-1" style={{ color: 'var(--color-ios-ink)' }}>
                {commentsTitle}
              </h2>
              <CommentThread postId={postId} composerSlot={composerSlot} noticeSlot={noticeSlot} />
            </div>
          ) : null}
        </main>
      </div>
      {pinsComposer ? <div ref={setComposerSlot} data-comment-composer-slot="" className="shrink-0 pb-safe" style={READING_COLUMN_STYLE} /> : null}
      {model !== undefined ? (
        <SceneFullscreenGallery
          request={sceneGallery.open}
          models={[model]}
          preferredLanguages={displayLanguages}
          onClose={sceneGallery.close}
        />
      ) : null}
      {repostConfirm}
      {invitation.dialog}
    </div>
  );
}
