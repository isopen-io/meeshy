import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CAPTURED_VIDEO_MAX_MS } from '@meeshy/shared/types/capture-limits';
import { STORY_LIMITS, storyTextLength } from '@meeshy/shared/utils/story-limits';
import { playPattern, success, warning } from '@/lib/view/haptics';
import { useLayerPresence } from '@/lib/view/dialog-exit';
import { useStore } from 'zustand';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { apiDeps, postMediaUploadDeps } from '@/lib/api/deps';
import { attachmentSrc } from '@/lib/api/media-url';
import type { PostMediaUploadDeps } from '@/lib/api/post-media-upload';
import { protectedMediaDeps, type ProtectedMediaDeps } from '@/lib/api/protected-media';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { STORIES_QUERY_PREFIX } from '@/lib/api/stories';
import { refreshFeedAction } from '@/lib/api/query';
import type { SceneCarrier } from '@/lib/canvas/carrier';
import { parseCanvasDocument } from '@/lib/canvas/document';
import { resolveSceneText } from '@/lib/canvas/text';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { storyReturn } from '@/lib/onboarding/story-return';
import { audienceLabelKey, defaultAudienceOf, seededAudience, servedAudience, shownAudience, type ChoosableAudience } from '@/lib/stories/publication-audience';
import { studioPublishRefusal, type PublicationKind, type StudioOrigin } from '@/lib/stories/publication-kind';
import { communityPostsQueryKey } from '@/lib/api/communities';
import { layoutIsServed, type PublishChoice } from '@/lib/stories/publication-layout';
import { composeStoryCanvas } from '@/lib/stories/story-document';
import { isStudioPageEmpty, type StudioDoor } from '@/lib/stories/studio-page';
import type { StudioPageEdit } from '@/lib/stories/studio-page-edit';
import {
  STUDIO_PAGE_MAX,
  canPublishStudioDraft,
  isStudioDraftEmpty,
  currentStudioPage,
  selectedTextLayer,
  studioDraftFromSnapshot,
  studioPublishablePageCount,
  studioSnapshotOf,
  withAddedPage,
  studioTextRefusal,
  withAddedText,
  withCurrentPage,
  withPage,
  withSelected,
  withSoundPlane,
  withAnimated,
  withBackgroundFrame,
  withStatic,
  withAudience,
  withCommentsDisabled,
  withPlacedWhileAnimated,
  withPostText,
  withText,
  withTextLayer,
  withTrackTiming,
  withVisualCaption,
  withVisualFilter,
  withVisualPose,
  withoutPage,
  withoutPages,
  emptyStudioDraft,
  withoutSound,
  withoutText,
  withoutVisual,
  spokenTextOfStudio,
  type StudioDraft,
} from '@/lib/stories/studio';
import { takeStudioSeed } from '@/lib/stories/studio-seed';
import { studioPreviewDocument } from '@/lib/stories/studio-preview';
import { studioDraftStore, type StudioDraftStore } from '@/lib/stories/studio-draft-store';
import { studioOutbox, type StudioOutbox } from '@/lib/stories/studio-outbox';
import { settlePages, studioPublishPlan } from '@/lib/stories/studio-publish';
import { publishStudioPlan } from '@/lib/stories/studio-publish-flow';
import { armedPublishChoice, companionReelOffered, publishedKinds, toggledPublishChoice } from '@/lib/stories/publish-also-as-reel';
import { useStudioReelOffer } from '@/routes/story-compose-reel-offer';
import type { StudioCompositeDeps } from '@/lib/stories/studio-composite-plan';
import type { FilterThumbnailRenderer } from '@/lib/stories/studio-filter-thumbnails';
import { studioFloor } from '@/lib/stories/studio-floor';
import { emptyStudioHistory, rebaseStudioLive, recordStudioStep, redoStudioStep, undoStudioStep, withoutBirthStep } from '@/lib/stories/studio-history';
import { STUDIO_INLINE_SECTION_KEYS } from '@/lib/stories/studio-inline-edit';
import { clampPose, type StudioPose } from '@/lib/stories/studio-pose';
import { pageIsAnimated, studioPageDuration, studioTracks, timingEnteringAt, timingExitingAt, type StudioTrack } from '@/lib/stories/studio-timeline';
import type { StudioTiming } from '@/lib/stories/studio-text';
import type { StoryFrame } from '@/lib/stories/story-document';
import type { StudioTextLayer } from '@/lib/stories/studio-text';
import { studioWritingStyle } from '@/lib/stories/studio-writing';
import { spokenLanguageName } from '@/lib/view/language-name';
import { useStudioLanguage } from '@/lib/view/use-studio-language';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { PublishSplitButton } from '@/components/publish-split-button';
import { href, navigate } from '@/routes/route-table';
import { StudioShell } from '@/routes/story-compose-shell';
import { AudienceChip } from '@/routes/story-compose-audience';
import { publicationRefusalText, studioAssetsShown, StudioFooterMessage, studioFooterSpeaks, StudioPageAssets, studioPublishLabels, StudioRetouchDoneRow, StudioSocleCard, type StudioPlaceRefusalNotice, type StudioPublishFailureNotice } from '@/routes/story-compose-footer';
import { StudioAddPanel } from '@/routes/story-compose-add';
import { chromeFade, FrameMark, StudioAnimatedToggle, StudioMoreMenu, StudioPostTextButton, StudioTile, type StudioMenuItem } from '@/routes/story-compose-chrome';
import { StudioRefusal } from '@/routes/story-compose-parts';
import { StudioLeadingRail } from '@/routes/story-compose-rail';
import { StudioAddSceneButton } from '@/routes/story-compose-scene-rails';
import { cueStudioPublish, useArrivalRebound, useCapsuleArrival, useRiseRebound } from '@/routes/studio-rebound';
import { withBackgroundForward, withOverlayAsBackground } from '@/lib/stories/studio-scene-edit';
import { useStudioReelAutoSwitch } from '@/routes/use-studio-reel-auto-switch';
import { useStudioSceneColumns } from '@/routes/use-studio-scene-columns';
import { StudioScene } from '@/routes/story-compose-scene';
import { revokePageMedia, studioPlacer } from '@/routes/story-compose-place';
import { useStudioBackgroundSound } from '@/routes/use-studio-background-sound';
import { useStudioCompositeHash } from '@/routes/use-studio-composite-hash';
import { useStudioTextBox } from '@/routes/use-studio-text-box';
import { RETOUCH_DRAFTS, useStudioRetouchFinish, type StudioRetouch } from '@/routes/use-studio-retouch';
import { useEntityImagePlacement } from '@/routes/use-entity-image-placement';
import { EDIT_DRAFTS, studioEditSaver, type StudioEdit } from '@/routes/use-studio-edit';
import type { StudioSeededPiece } from '@/lib/stories/studio-retouch-finish';
import { useStudioObjects } from '@/routes/use-studio-objects';
import { ALL_DOORS, uploadKey, useStudioUploads } from '@/routes/use-studio-uploads';
import { useStudioTimeline } from '@/routes/use-studio-timeline';
import { useStudioQuickCapture } from '@/routes/use-studio-quick-capture';
import { StudioPendingBand, StudioPendingCancel, StudioPendingStatus, useStudioPendingSend } from '@/routes/story-compose-pending';
import { useStudioOutbox } from '@/routes/use-studio-outbox';
import { studioChrome, studioOpenTool } from '@/lib/stories/studio-focus';
import type { StudioBackgroundEdit } from '@/lib/stories/studio-background-tools';
import { StudioBackLayer, useStudioBackgroundTools } from '@/routes/use-studio-background-tools';
import type { CameraEngine } from '@/lib/stories/studio-camera-engine';

/**
 * **CRÉER UNE STORY** (#6900, devenue un PLATEAU par #6943/#6944) — plusieurs
 * objets texte (chacun avec sa pose, sa langue et son style), un fond, un
 * calque d'avant-plan, un son qui se place en fond ou sur la scène, une
 * légende par média, un aperçu par le MOTEUR PARTAGÉ (`ScenePlayer`, D-79),
 * publiée en CanvasV3 comme iOS.
 *
 * **La géographie plein écran** (maquette `docs/product/composer-plein-ecran/`,
 * #8370, #8413) : une COLONNE — la barre haute (✕, scènes, ⋯), la zone de la
 * scène, le socle ; la carte 9:16 se cadre ENTRE eux, sur un sol peint de son
 * thumbhash. Le couloir GAUCHE porte ce qu'on POSE, le rail DROIT les tuiles
 * (scène, objet, Cadre, historique) ; seules les poignées sont SUR la scène.
 *
 * QUATRE lois tenues ici, les trois premières inchangées depuis #6900 :
 *  - **le brouillon est persisté à CHAQUE changement** (par lecteur,
 *    `studio-draft-store.ts`) — un échec, un départ par ✕, un rechargement le
 *    conservent ; seul un succès le purge ;
 *  - **un média PRÊT n'est jamais remonté** : la publication lit son identité
 *    dans le brouillon ; seul un média EN VOL est attendu (§ 1.4) ;
 *  - **hors ligne, l'intention de publier est ARMÉE** et part seule au retour
 *    du réseau — l'écran ne promet que ce qu'il fait ; l'auteur la RETIRE,
 *    armée ou en vol (#10316, `story-compose-pending.tsx`) ;
 *  - **LE PLAN EST FIGÉ AU PREMIER CLIC SUR PUBLIER** (#7707, revue-correction)
 *    — `studioPublishPlan` lit le brouillon UNE fois, avant la première
 *    requête de la séquence ; tant que `publishing` est vrai, la composition
 *    entière (couloirs, plateau, rail de pages, pied, audience) passe en
 *    LECTURE SEULE, comme iOS ferme le composer à la publication
 *    (`StoryViewModel+Publication.swift:549`). Sans ce verrou, une page
 *    retirée du rail pendant l'envoi partait quand même, une retouche de
 *    texte partait dans son ancienne version puis se perdait, et un
 *    changement d'audience était ignoré en silence (défauts 1 et 2, revue de
 *    #7707). Seuls le ✕ (`StudioShell`) et la capsule Publier restent actifs.
 */

/** LA FEUILLE D'AUDIENCE, CHARGÉE À LA DEMANDE (#7683) — même discipline que
 * `LanguageSheet`/`EffectsSheet` du composeur du fil : elle ne pèse sur le
 * chunk du studio que si l'auteur touche la pastille. */
const StudioTextSectionControls = lazy(() => import('@/routes/story-compose-editor').then((m) => ({ default: m.StudioTextSectionControls })));
const StudioInlinePanel = lazy(() => import('@/routes/story-compose-editor').then((m) => ({ default: m.StudioInlinePanel })));
const StudioOverlaySectionControls = lazy(() => import('@/routes/story-compose-editor').then((m) => ({ default: m.StudioOverlaySectionControls })));
/** Le menu d'un objet (appui long, clic droit), à la demande. */
const StudioObjectMenu = lazy(() => import('@/routes/story-compose-object-menu').then((m) => ({ default: m.StudioObjectMenu })));

const AudienceSheet = lazy(() => import('@/routes/story-compose-audience-sheet').then((m) => ({ default: m.AudienceSheet })));

/** LE RAIL DES PAGES (#7684), CHARGÉ À LA DEMANDE — même discipline que
 * `StudioObjectEditor`/`AudienceSheet` : il ne pèse sur le chunk du studio
 * que si le document porte DEUX pages ou plus (`ComposerTopBar.swift:90-93` :
 * « un rail d'un seul élément ne navigue vers rien », loi 4). Un post d'UNE
 * page ne le télécharge jamais. */
const StudioPageRail = lazy(() => import('@/routes/story-compose-pages').then((m) => ({ default: m.StudioPageRail })));

/** L'APERÇU et le TEXTE DU POST (#8413), CHARGÉS À LA DEMANDE — ils ne pèsent
 * que si l'auteur ouvre ⋯ › Aperçu ou touche le bouton document du socle. */
const StudioPreviewSheet = lazy(() => import('@/routes/story-compose-overlays').then((m) => ({ default: m.StudioPreviewSheet })));
const StudioPostTextFrame = lazy(() => import('@/routes/story-compose-overlays').then((m) => ({ default: m.StudioPostTextFrame })));

/** LA FRISE DU MODE ANIMÉ (#8415), CHARGÉE À LA DEMANDE — elle ne pèse que si
 * l'auteur ouvre Animé. */
const StudioTimelinePanel = lazy(() => import('@/routes/story-compose-timeline').then((m) => ({ default: m.StudioTimelinePanel })));

/** LE SOL (#8413), CHARGÉ À LA DEMANDE (#8534) — il n'existe qu'avec un média. */
const StudioFloorLayer = lazy(() => import('@/routes/story-compose-floor').then((m) => ({ default: m.StudioFloorLayer })));

/** Le Cadre d'un fond qu'on n'a pas encore réglé — le contrat (#8414). */
const DEFAULT_FRAME: StoryFrame = { fitMode: 'fit', backdrop: 'blur' };

/** Le retour d'un geste REFUSÉ par un plafond : deux touches courtes (#13590). */
const REFUSAL_HAPTIC = [20, 40, 20] as const;

export type StoryStudioDeps = {
  readonly api: ConversationsDeps;
  readonly upload: PostMediaUploadDeps;
  readonly drafts: StudioDraftStore;
  /** LES PUBLICATIONS NON ENVOYÉES (#13416) — fichiers et intention, sur l'appareil. */
  readonly outbox?: StudioOutbox;
  /** LE TRANSPORT D'UNE PISTE PROTÉGÉE (#7015) — injectable pour les témoins
   * UNIQUEMENT, comme tout le réseau de cet écran. La production prend
   * `protectedMediaDeps`, le site UNIQUE. */
  readonly media?: ProtectedMediaDeps;
  /** LE RENDU RÉDUIT de la scène pour le sol (#8425) — injectable pour les
   * témoins ; la production dessine dans un canvas hors écran. */
  readonly composite?: StudioCompositeDeps;
  /** LA CAMÉRA de la capture rapide (#8654) — injectable pour les témoins. */
  readonly camera?: CameraEngine;
  /** LES MINIATURES des effets visuels (#9828) — injectables pour les témoins. */
  readonly thumbnails?: FilterThumbnailRenderer;
};

const defaultStoryStudioDeps: StoryStudioDeps = {
  api: apiDeps,
  upload: postMediaUploadDeps,
  drafts: studioDraftStore,
  outbox: studioOutbox,
  media: protectedMediaDeps,
};

/** L'aperçu adresse ses médias par `mediaURL` (URL locale) : le porteur est
 * VIDE, et CONSTANT — une nouvelle identité à chaque rendu re-rendrait le
 * moteur à chaque frappe. */
const PREVIEW_CARRIER: SceneCarrier = { postId: 'story-studio-preview', media: [] };

/**
 * LE COMPOSER UNIQUE de la story, du post et du réel (#7497) — `initialKind`
 * est le format du POINT D'ENTRÉE (`/stories/new` ⇒ story, `/posts/new` ⇒
 * post, `?type=` le précise) ; la capsule `[Publier … | ▾]` en choisit un
 * autre au moment de publier.
 */
export default function StoryComposeScreen({
  deps = defaultStoryStudioDeps,
  initialKind = 'STORY',
  requestedAudience = null,
  origin = null,
  communityId = null,
  retouch,
  edit,
}: {
  readonly deps?: StoryStudioDeps;
  readonly initialKind?: PublicationKind;
  readonly requestedAudience?: ChoosableAudience | null;
  readonly origin?: StudioOrigin | null;
  /** PUBLIER DANS UNE COMMUNAUTÉ (#21454) — `?community=<id>`, voir `communityPublicationFields`. */
  readonly communityId?: string | null;
  /** LA RETOUCHE d'une image du fil (#8416) — voir `StudioRetouch`. */
  readonly retouch?: StudioRetouch;
  /** MODIFIER UNE PUBLICATION (#9317) — voir `StudioEdit`. */
  readonly edit?: StudioEdit;
} = {}) {
  const session = useStore(sessionStore, (s) => s.session);
  // Une retouche ne publie rien et ne touche AUCUN brouillon de story : ni
  // compte exigé, ni lecteur (`viewerId` nul ⇒ rien de persisté ni de mémorisé).
  if (retouch !== undefined) {
    return <StoryStudio deps={{ ...deps, drafts: RETOUCH_DRAFTS }} viewerId={null} initialKind="POST" requestedAudience={null} origin={null} retouch={retouch} />;
  }
  if (session.status === 'guest') {
    return <StudioShell kind={initialKind} origin={origin}>{<StudioRefusal lang={currentInterfaceLanguage()} />}</StudioShell>;
  }
  // Une modification n'écrit dans aucun brouillon de création : sans lecteur.
  if (edit !== undefined) {
    return <StoryStudio deps={{ ...deps, drafts: EDIT_DRAFTS }} viewerId={null} initialKind={edit.origin.kind} requestedAudience={null} origin={null} edit={edit} />;
  }
  const viewerId = session.status === 'authenticated' ? session.user.id : null;
  return (
    <StoryStudio
      key={viewerId ?? 'anonymous'}
      deps={deps}
      viewerId={viewerId}
      initialKind={initialKind}
      requestedAudience={requestedAudience}
      origin={origin}
      communityId={communityId}
    />
  );
}

function StoryStudio({
  deps,
  viewerId,
  initialKind,
  requestedAudience,
  origin,
  communityId = null,
  retouch,
  edit: reopened,
}: {
  readonly deps: StoryStudioDeps;
  readonly viewerId: string | null;
  readonly initialKind: PublicationKind;
  readonly requestedAudience: ChoosableAudience | null;
  readonly origin: StudioOrigin | null;
  readonly communityId?: string | null;
  readonly retouch?: StudioRetouch;
  readonly edit?: StudioEdit;
}) {
  const retouching = retouch !== undefined;
  const lang = currentInterfaceLanguage();
  const displayLanguages = useDisplayLanguages();
  const online = useOnline();

  const [draft, setDraft] = useState<StudioDraft>(() => {
    if (reopened !== undefined) return reopened.draft;
    const snapshot = viewerId === null ? null : deps.drafts.get(viewerId);
    const seeded = studioDraftFromSnapshot(snapshot, attachmentSrc, lang);
    // **RANG 1 le brouillon, RANG 2 la mémoire du dernier choix** (#7683,
    // `publication-audience.ts` § `seededAudience`) — relue UNE FOIS, à
    // l'ouverture, jamais à une bascule de format (`ComposerMoodSurface.swift:662-703`).
    const memoryVisibility = viewerId === null ? null : deps.drafts.lastAudience(viewerId);
    // Ouvert DANS une communauté (#21454), le studio part sur son audience : ni le brouillon ni la mémoire ne l'élargissent en silence.
    if (communityId !== null) return { ...seeded, visibility: 'COMMUNITY' };
    return { ...seeded, visibility: seededAudience({ draftVisibility: seeded.visibility, requestedVisibility: requestedAudience, memoryVisibility }) };
  });
  /** LA FEUILLE D'AUDIENCE (#7683) — fermée par défaut, comme les
   * contrôleurs de l'outil ouvert (§ « les contrôleurs de l'outil »). */
  const [audienceOpen, setAudienceOpen] = useState(false);
  const openAudience = useCallback(() => setAudienceOpen(true), []);
  /** Le GESTE que la partie principale publie — le format de l'entrée, puis
   * le dernier que le chevron a choisi AVEC sa disposition (`PublishChoice`,
   * #7684) : une intention armée hors ligne, ou un échec, repart comme
   * l'auteur l'a DIT. Aucune disposition tant qu'il n'en a choisi aucune.
   * Le chevron CHOISIT, il ne publie jamais : seul Publier envoie
   * (maquette plein écran, porteur 2026-09-27). */
  // La création ROUVERTE reprend son format (#8849) — l'entrée ne décide que
  // d'une création neuve.
  const [entryKind] = useState<PublicationKind>(() => (viewerId === null ? null : deps.drafts.get(viewerId)?.kind) ?? initialKind);
  const [choice, setChoice] = useState<PublishChoice>({ kind: entryKind, layout: reopened?.origin.layout ?? null });
  const kind = choice.kind;
  const [publishing, setPublishing] = useState(false);
  const [publishFailure, setPublishFailure] = useState<StudioPublishFailureNotice | null>(null);
  /** Où en est la séquence (#7707) — la capsule dit « Publication k/N… » dès
   * que le plan porte deux publications ou plus. */
  const [publishProgress, setPublishProgress] = useState<{ readonly published: number; readonly total: number } | null>(null);
  const [placeRefusal, setPlaceRefusal] = useState<StudioPlaceRefusalNotice | null>(null);
  /** Les contrôleurs de l'outil ouvert (zone BASSE d'iOS) — FERMÉS par défaut :
   * la scène garde toute sa hauteur tant que l'auteur ne règle rien. */
  /** Les OUTILS DU FOND (#8849), l'aperçu et le texte du post (#8413) —
   * fermés par défaut, comme les contrôleurs. */
  const [backgroundEdit, setBackgroundEdit] = useState<StudioBackgroundEdit | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [postTextOpen, setPostTextOpen] = useState(false);
  /** Le panneau de la porte « Ajouter » (#23033), et la caméra qu'il ouvre : sa prise se POSE au lieu de remplacer le fond. */
  const [addOpen, setAddOpen] = useState(false);
  const cameraAdds = useRef(false);
  /** La prise de la caméra de la barre (#9123) — rendue telle quelle si l'auteur n'y touche pas. */
  const takenRef = useRef<File | null>(null);
  /** Les pièces du message posées en scènes (#9126) — et la page de chacune. */
  const seededRef = useRef<readonly StudioSeededPiece[]>([]);
  const { finishing, retouchFailed, finishRetouch } = useStudioRetouchFinish(
    retouch,
    () => currentStudioPage(latestDraft.current),
    () => takenRef.current,
    () => ({ pages: latestDraft.current.pages, seeded: seededRef.current }),
  );

  /** La page COURANTE — LE SITE UNIQUE de lecture (#7684) : tout ce qui lisait
   * `draft.texts`/`draft.background`/… lit désormais `page.X`. Son IDENTITÉ ne
   * change que lorsque CETTE page est celle qui vient de muter (`withPage`) —
   * les autres pages restent immobiles (Zero Unnecessary Re-render). */
  const page = currentStudioPage(draft);

  /** L'envoi EN COURS — abandonné au démontage : la séquence s'arrête entre
   * deux requêtes, jamais au milieu d'une (`runStudioPublish`). */
  const sendRef = useRef<AbortController | null>(null);
  /** La publication EN ATTENTE (#10316) — armée hors ligne ou en vol, l'auteur la retire. */
  const pending = useStudioPendingSend({ sendRef, release: () => { setPublishing(false); setPublishProgress(null); } });
  /** Vrai dès que la publication a TOUT emporté : le brouillon est purgé, et
   * un rendu tardif (une page retirée en cours de séquence, rendue APRÈS la
   * purge) ne le réécrit plus — sans quoi le brouillon rouvert reposterait la
   * dernière page retirée. */
  const purgedRef = useRef(false);
  const latestDraft = useRef(draft);
  const writing = useStudioLanguage({ draft, latest: latestDraft, setDraft });
  const { language } = writing;
  latestDraft.current = draft;
  const { pendingRef, startUpload, forgetUpload, retry, resendSwept } = useStudioUploads({ pages: draft.pages, page, upload: deps.upload, setDraft, paused: retouching });
  /** L'HISTORIQUE (#8413, `studio-history.ts`) — une ref : chaque geste
   * l'écrit dans l'updater qui change le brouillon, et le rendu que ce
   * changement provoque le relit (tuiles Annuler / Rétablir). */
  const historyRef = useRef(emptyStudioHistory);
  /** Chaque aperçu local créé — révoqués au DÉPART du studio seulement : un
   * média retiré peut revenir par Annuler, son `blob:` doit vivre jusque-là. */
  const blobsRef = useRef(new Set<string>());
  const outbox = useStudioOutbox({ outbox: deps.outbox ?? null, viewerId, draft, setDraft, language, blobs: blobsRef, purged: purgedRef, keyring: pending.keyring, onResume: (intent) => (setChoice(intent.choice), pending.arm()), onUnsent: (intent) => (reelAuto.authorChose(), reelOffer.restore(intent)) });
  /** SUPPRIMER une publication non envoyée — le geste EXPLICITE qui efface brouillon et médias de l'appareil. */
  const discardUnsent = () => {
    latestDraft.current.pages.forEach((p) => (ALL_DOORS.forEach((door) => forgetUpload(p.id, door)), revokePageMedia(p)));
    historyRef.current = emptyStudioHistory;
    void outbox.discard();
    if (viewerId !== null) deps.drafts.clear(viewerId);
    setDraft(emptyStudioDraft(language));
  };
  /** UN GESTE SUR LA SCÈNE — le site unique qui écrit l'historique. `key`
   * coalise les gestes continus (la frappe dans un même texte) en un pas. */
  const edit = useCallback((change: (current: StudioDraft) => StudioDraft, key: string | null = null) => {
    setDraft((current) => {
      const next = change(current);
      if (next !== current) historyRef.current = recordStudioStep(historyRef.current, current, key);
      return next;
    });
  }, []);
  /** La page COURANTE, écrite par une plaque à la demande (#8518). */
  const editPage = useCallback<StudioPageEdit>((change, key) => edit((current) => withPage(current, current.currentPage, change), key), [edit]);
  const placement = useEntityImagePlacement({ format: retouch?.format, page, editPage });

  useEffect(() => {
    if (viewerId !== null && !purgedRef.current) deps.drafts.set(viewerId, studioSnapshotOf(draft, language, kind));
  }, [draft, language, kind, viewerId, deps.drafts]);

  useEffect(
    () => () => {
      sendRef.current?.abort();
      blobsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const { place, importMedia, add } = studioPlacer({
    latest: latestDraft,
    edit,
    setDraft,
    blobs: blobsRef,
    head: () => clock?.now() ?? 0,
    language,
    startUpload,
    retouching,
    refuse: setPlaceRefusal,
  });

  /* « CRÉER AVEC CE MÉDIA » (#6303) — la visionneuse du fil a déposé la pièce
     avant de naviguer : elle devient le FOND de la page courante par la MÊME
     porte qu'un fichier choisi (montée, cadrage, publication ordinaires). */
  useEffect(() => {
    const series = retouch?.series;
    if (series !== undefined) {
      const placed = importMedia(series.files);
      seededRef.current = series.files.flatMap((original, index) => {
        const at = placed.find((placement) => placement.file === original);
        return at === undefined ? [] : [{ index, pageId: at.pageId, original }];
      });
      const focus = seededRef.current.find((piece) => piece.index === series.focus);
      if (focus !== undefined) setDraft((current) => withCurrentPage(current, focus.pageId));
      return;
    }
    if (retouch !== undefined) {
      if (retouch.file !== null) place('visual', retouch.file);
      // Une image d'identité REMPLIT son cadre (#17256) : un visage, pas des bandes.
      if (retouch.format !== undefined) setDraft((current) => withBackgroundFrame(current, { ...DEFAULT_FRAME, fitMode: 'fill' }));
      return;
    }
    // Une modification (#9317) ne consomme pas la pièce déposée pour une création.
    if (reopened !== undefined) return;
    const seed = takeStudioSeed();
    if (seed === null) return;
    importMedia(seed.files);
    if (seed.text !== '') setDraft((current) => withPostText(current, seed.text));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** RETIRER UNE PAGE (`removeSlide`, #7684) — ses montées en vol sont
   * ABANDONNÉES, comme le retrait d'un média : une page retirée ne coûte plus
   * de bande passante. Ses aperçus locaux, eux, vivent jusqu'au départ du
   * studio : Annuler peut la rendre (#8413), et sa montée reprend alors. */
  const deletePage = useCallback(
    (id: string) => {
      const removed = latestDraft.current.pages.find((p) => p.id === id);
      if (removed === undefined || latestDraft.current.pages.length <= 1) return;
      ALL_DOORS.forEach((door) => forgetUpload(id, door));
      edit((current) => withoutPage(current, id));
    },
    [forgetUpload, edit],
  );
  const selectPage = useCallback((id: string) => setDraft((current) => withCurrentPage(current, id)), []);

  function remove(door: StudioDoor) {
    forgetUpload(page.id, door);
    edit((current) => (door === 'sound' ? withoutSound(current) : withoutVisual(current, door)));
  }

  /** ANNULER / RÉTABLIR (#8413) — le brouillon d'avant, rebasé sur les faits
   * établis depuis (montées, audience, texte du post : `rebaseStudioLive`). */
  const undo = useCallback(() => {
    const step = undoStudioStep(historyRef.current, latestDraft.current);
    if (step === null) return;
    historyRef.current = step.history;
    setDraft((current) => rebaseStudioLive(step.draft, current));
  }, []);
  const redo = useCallback(() => {
    const step = redoStudioStep(historyRef.current, latestDraft.current);
    if (step === null) return;
    historyRef.current = step.history;
    setDraft((current) => rebaseStudioLive(step.draft, current));
  }, []);

  const selectedLayer = selectedTextLayer(draft);
  const selectedId = page.selected;

  /** L'INVITE À ÉCRIRE (#8515) — le texte sélectionné, sinon le premier texte
   * VIDE de la page ; la saisie la cible et le doigt l'ouvre. Sans texte vide
   * ni sélection, elle ne s'affiche que sur une page sans aucun texte écrit :
   * la toucher y pose un texte neuf. */
  // Un MÉDIA sélectionné n'est pas un texte : aucune invite peinte dessus (#8517).
  const mediaSelected = selectedId !== null && selectedLayer === null;
  const inviteLayer = mediaSelected ? null : (selectedLayer ?? page.texts.find((layer) => layer.text.trim() === '') ?? null);
  const inviteShown = !mediaSelected && (inviteLayer !== null || page.texts.every((layer) => layer.text.trim() === ''));

  function onTextChange(value: string) {
    const target = inviteLayer?.id;
    if (target === undefined) return;
    edit((current) => withText(current, target, value), `text:${target}`);
    // `withText` coupe le texte à la borne, comptée en caractères AFFICHÉS : l'auteur doit savoir POURQUOI.
    if (storyTextLength(value) >= STORY_LIMITS.maxTextCharacters) {
      setPlaceRefusal({ reason: 'text-length' });
      playPattern(REFUSAL_HAPTIC);
    } else setPlaceRefusal((current) => (current?.reason === 'text-length' ? null : current));
  }

  /**
   * **L'AUDIENCE COMMISE** (#7683) — un seul site, comme `chooseAudience`
   * iOS (`MeeshyComposerHost+Socle.swift:270-284`) : choisir écrit le
   * brouillon (persisté par l'effet existant) ET la mémoire, dans le MÊME
   * geste, puis ferme la feuille — choisir applique et ferme (§ 1.6).
   */
  function chooseAudience(visibility: ChoosableAudience) {
    setDraft((current) => withAudience(current, visibility));
    if (viewerId !== null) deps.drafts.rememberAudience(viewerId, visibility);
    setAudienceOpen(false);
  }

  /** LA POSE COMMISE — un seul site : le geste sur la scène, le clavier et les
   * boutons du rail y aboutissent tous, pour que « quel objet, quelles
   * bornes ? » se réponde une fois. */
  const commitPose = useCallback((pose: StudioPose) => {
    edit((current) => {
      const selected = currentStudioPage(current).selected;
      if (selected === 'overlay') return withVisualPose(current, 'overlay', pose);
      if (selected === null) return current;
      return withTextLayer(current, selected, (layer) => ({ ...layer, pose: clampPose(pose) }));
    });
  }, [edit]);

  const changeLayer = useCallback(
    (change: (layer: StudioTextLayer) => StudioTextLayer) => {
      edit((current) => {
        const selected = currentStudioPage(current).selected;
        return selected === null ? current : withTextLayer(current, selected, change);
      });
    },
    [edit],
  );

  /** **UNE PAGE PARTIE NE REPART JAMAIS** (#7707, miroir `publishedPostIds`,
   * `StoryViewModel+Publication.swift:240-245` : « otherwise a partial-failure
   * retry creates duplicate slides ») — retirée du brouillon DÈS que sa story
   * est commise, pas à la fin de la séquence : le rail la perd sous les yeux
   * de l'auteur, et le magasin est écrit ICI, en plus de l'effet de
   * persistance, parce qu'un studio quitté pendant l'envoi ne rend plus rien
   * — sans cette écriture, le brouillon rouvert republierait la page 1. */
  function dropPublishedPages(pageIds: readonly string[], publishedKind: PublicationKind) {
    latestDraft.current.pages.filter((p) => pageIds.includes(p.id)).forEach((p) => {
      ALL_DOORS.forEach((door) => forgetUpload(p.id, door));
      revokePageMedia(p);
    });
    const reduced = withoutPages(latestDraft.current, pageIds);
    latestDraft.current = reduced;
    // Une page PARTIE ne revient jamais par Annuler : elle repartirait.
    historyRef.current = emptyStudioHistory;
    if (viewerId !== null) deps.drafts.set(viewerId, studioSnapshotOf(reduced, language, publishedKind));
    setDraft((c) => withoutPages(c, pageIds));
  }

  /**
   * **PLUSIEURS PAGES, PLUSIEURS PUBLICATIONS** (#7684, canal `.scene` #7707)
   * — `settlePages` règle les montées, `studioPublishPlan` décide du NOMBRE
   * de publications (une par page pour une story, une pour tout le reste),
   * `publishStudioPlan` les envoie en séquence. `chosen` porte le GESTE
   * entier (format et disposition) : un échec ou une intention armée hors
   * ligne repart avec les deux.
   */
  async function publish(chosen: PublishChoice = choice, promoted: boolean = reelOffer.promoted, resent = false, gesture = !resent, spoken = language): Promise<void> {
    if (!canPublishStudioDraft(draft) || publishing) return;
    if (studioPublishRefusal(draft, chosen.kind) !== null) return;
    if (gesture) cueStudioPublish();
    setChoice(chosen);
    outbox.arm({ choice: chosen, promoted });
    if (!online) {
      pending.arm();
      return;
    }
    pending.disarm();
    setPublishing(true);
    setPublishFailure(null);
    // Une CRÉATION se retire jusqu'à son issue, montées comprises (#10316).
    const cancelSignal = reopened === undefined ? pending.begin() : null;

    const settledByPage = await settlePages(latestDraft.current.pages, (pageId, door) => pendingRef.current[uploadKey(pageId, door)] ?? null);
    if (reopened !== undefined) {
      const save = studioEditSaver({ edit: reopened, api: deps.api, language, latest: latestDraft, sendRef, setPublishing, setPublishFailure, setPublishProgress, dropPublished: (ids) => dropPublishedPages(ids, reopened.origin.kind) });
      return save(settledByPage);
    }
    if (cancelSignal === null || cancelSignal.aborted) return;
    const current = latestDraft.current;
    const plan = studioPublishPlan({ pages: current.pages, settled: settledByPage, choice: chosen });
    if (plan.kind !== 'ready') {
      outbox.fail();
      pending.settle(cancelSignal);
      setPublishing(false);
      return;
    }

    const send = new AbortController();
    sendRef.current = send;
    setPublishProgress({ published: 0, total: plan.publications.length });
    const outcome = await publishStudioPlan({
      plan,
      api: deps.api,
      kind: chosen.kind,
      visibility: current.visibility,
      language: spoken,
      postText: current.postText,
      promotedFromPost: promoted || reelAuto.autoArmed,
      alsoAsReel: armedPublishChoice(chosen, companionReelOffered({ draft: current, editing: false })).alsoAsReel === true,
      commentsDisabled: current.commentsDisabled === true,
      communityId,
      signal: send.signal,
      requestSignal: cancelSignal,
      keyring: pending.keyring,
      onPublished: ({ pageIds, published, total }) => {
        dropPublishedPages(pageIds, chosen.kind);
        setPublishProgress({ published, total });
      },
    });

    pending.settle(cancelSignal);
    if (cancelSignal.aborted) return;
    // Un média balayé par la passerelle (#13422) remonte depuis l'appareil, et la publication repart UNE fois.
    if (outcome.kind === 'failed' && !resent && resendSwept(latestDraft, outcome.sweptMediaIds ?? [])) return publish(chosen, promoted, true, false, spoken);
    if (outcome.kind !== 'published') {
      setPublishProgress(null);
      setPublishing(false);
      if (outcome.kind === 'failed') (outbox.fail(), warning(), setPublishFailure({ failure: outcome.failure, published: outcome.published, total: outcome.total }));
      return;
    }

    // `publishing` RESTE vrai jusqu'à la navigation : la relâcher ici rouvrait
    // Publier le temps de l'invalidation, et un second geste publiait la même
    // story deux fois.

    success();
    purgedRef.current = true;
    if (viewerId !== null) deps.drafts.clear(viewerId);
    current.pages.forEach(revokePageMedia);
    // L'appareil est vidé AVANT de quitter le studio : une page qui part
    // pendant l'écriture rendrait les médias publiés au studio suivant.
    await outbox.discard();
    if (chosen.kind === 'STORY') {
      if (chosen.alsoAsReel === true) void refreshFeedAction().catch(() => undefined);
      await appQueryClient.invalidateQueries({ queryKey: STORIES_QUERY_PREFIX });
      // La PREMIÈRE story de la séquence — celle par laquelle le lecteur
      // commence — porte le retour de l'accueil post-inscription.
      const firstPostId = outcome.postIds[0];
      // L'auteur a QUITTÉ le studio pendant la dernière requête : la story est
      // partie et le brouillon purgé, mais l'écran ne le ramène pas de force.
      if (send.signal.aborted) return;
      if (origin === 'onboarding' && firstPostId !== undefined) {
        storyReturn.note(firstPostId);
        navigate(href('onboarding', undefined, { story: firstPostId }), true);
        return;
      }
      navigate(href('stories'), true);
      return;
    }
    // Le rafraîchissement du fil ne retient pas la navigation, et son
    // annulation (le cache vidé en route) n'est pas un échec de publication.
    void refreshFeedAction().catch(() => undefined);
    if (communityId !== null) {
      // Publiée DANS la communauté (#21454) : l'auteur la retrouve dans son onglet Publications.
      void appQueryClient.invalidateQueries({ queryKey: communityPostsQueryKey(communityId) }).catch(() => undefined);
      if (!send.signal.aborted) navigate(href('community', { community: communityId }), true);
      return;
    }
    if (!send.signal.aborted) navigate(href('feed'), true);
  }

  const reelOffer = useStudioReelOffer({ lang, draft, choice, setChoice, publish: (chosen, promoted) => writing.askThenPublish((spoken) => void publish(chosen, promoted, false, true, spoken)) });
  /** LA BASCULE POST → RÉEL (#8794) — le chevron la verrouille (`authorChose`). */
  const reelAuto = useStudioReelAutoSwitch({ lang, draft, entryKind, enabled: !retouching && reopened === undefined, setChoice });
  /** Enregistrer une modification ne demande jamais « en réel ? » (#9317). */
  const requestPublish = reopened !== undefined ? () => void publish() : reelOffer.requestPublish;
  const publishRef = useRef(publish);
  publishRef.current = publish;
  useEffect(() => {
    if (!online || !pending.awaitingNetwork) return;
    pending.disarm();
    void publishRef.current(undefined, undefined, false, false);
  }, [online, pending.awaitingNetwork]); // eslint-disable-line react-hooks/exhaustive-deps

  /** LE DOCUMENT D'APERÇU (`studio-preview.ts`) — ce qui partira, adressé en local. */
  const writtenText = useMemo(() => page.texts.map((layer) => layer.text).join('\n'), [page.texts]);
  const previewDocument = useMemo(() => studioPreviewDocument(page), [page.texts, page.background, page.overlay, page.sound, page.duration]); // eslint-disable-line react-hooks/exhaustive-deps

  /** La saisie se DESSINE par le résolveur du player (`resolveSceneText`) :
   * même couleur, même taille relative à la largeur de la carte (`cqw`) que
   * le texte publié — jamais une taille de champ de formulaire. Elle suit le
   * style de l'objet qu'elle ÉCRIT, comme le texte qu'elle recouvre. */
  const textAppearance = useMemo(() => {
    if (inviteLayer === null) return null;
    const probe = parseCanvasDocument(composeStoryCanvas({ texts: [{ ...inviteLayer, text: '·' }] }))?.scenes[0]?.objects.find(
      (o) => o.kind === 'text',
    );
    return probe === undefined ? null : resolveSceneText({ object: probe, preferredLanguages: [inviteLayer.language] });
  }, [inviteLayer]);

  const { soundSrc, soundMuted, setSoundMuted, soundAudioRef } = useStudioBackgroundSound(previewDocument, deps.media ?? protectedMediaDeps);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const { textBox, remeasureText } = useStudioTextBox({ stageRef, selectedId: inviteLayer?.id ?? null, texts: page.texts, textAppearance });

  const canPublish = canPublishStudioDraft(draft);
  const kindRefusal = studioPublishRefusal(draft, kind);
  /** « Aussi en réel » (#9476) : ce qui est armé, réel compris s'il est OFFERT. */
  const companionOffered = companionReelOffered({ draft, editing: reopened !== undefined });
  const armed = armedPublishChoice(choice, companionOffered);
  const publishablePageCount = studioPublishablePageCount(draft);
  /** **CE QUI PARTIRA** (#7683) — l'audience CHOISIE, sinon le défaut de la
   * passerelle pour le format en cours (`defaultAudienceOf`) : la pastille
   * dit toujours ce qui part, même quand rien n'a été choisi. */
  const shown = shownAudience({ chosen: draft.visibility, served: servedAudience(reopened?.origin.visibility), fallback: defaultAudienceOf(kind) });
  const { value: audienceValue, source: audienceSource } = shown;
  /** Ce que CHAQUE format du menu partirait (§ 1.6) — un choix explicite
   * s'applique aux trois formats identiquement ; sans choix, chacun a son
   * propre défaut serveur. */
  const audienceOf = (candidate: PublicationKind) => draft.visibility ?? defaultAudienceOf(candidate);
  const { spoken: publishLabel, capsule: capsuleLabel } = studioPublishLabels({ lang, publishing, progress: publishProgress, awaitingNetwork: pending.awaitingNetwork, editing: reopened !== undefined, armed });

  const objectName = (id: string): string =>
    id === 'overlay'
      ? translate(lang, 'story.studio.object.overlay')
      : translate(lang, 'story.studio.object.text', { index: String(page.texts.findIndex((layer) => layer.id === id) + 1) });

  const { stageObjects, editing, sections, openSection, tapSection, closeSection, setEditingId, objectMenu, setObjectMenu, startEditing, commitPoseOf, objectActions } = useStudioObjects({
    page,
    lang,
    edit,
    select: (id) => setDraft((current) => withSelected(current, id)),
    removeOverlay: () => remove('overlay'),
    overlayToBackground: () => {
      ALL_DOORS.filter((door) => door !== 'sound').forEach((door) => forgetUpload(page.id, door));
      edit(withOverlayAsBackground);
    },
    closeFrame: () => setBackgroundEdit(null),
    onLeaveEmptyText: (id) => {
      historyRef.current = withoutBirthStep(historyRef.current, id);
      setDraft((current) => withoutText(current, id));
    },
  });

  /** LE SOL (#8413) — le hash du COMPOSITE (#8425), sinon celui du fond ;
   * recalculé quand la MATIÈRE change, jamais à la frappe. */
  const sceneHash = useStudioCompositeHash(page, deps.composite ?? null);
  const floor = useMemo(
    () => studioFloor({ page, ...(sceneHash !== undefined ? { sceneHash } : {}) }),
    [page.background, page.overlay, sceneHash], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const frame = page.background?.frame ?? DEFAULT_FRAME;
  const animated = pageIsAnimated(page);
  const { timelineOpen, timelinePlaying, clock, setClock, toggleAnimated, toggleTime, playPause } = useStudioTimeline({
    animated,
    duration: studioPageDuration(page),
    animate: () => edit(withAnimated),
    makeStatic: () => edit(withStatic),
    closePanels: () => {
      setBackgroundEdit(null);
      setEditingId(null);
    },
  });
  /** « T+ » et l'invite sans texte (#8515) — pose un texte (entré à la tête
   * sur une scène animée) ET ouvre sa saisie : on tape aussitôt. */
  const addTextAndWrite = () => {
    if (studioTextRefusal(latestDraft.current) !== null) {
      setPlaceRefusal({ reason: 'text-max' });
      playPattern(REFUSAL_HAPTIC);
      return;
    }
    const id = currentStudioPage(withAddedText(latestDraft.current, language)).selected;
    edit((current) => {
      const added = withAddedText(current, language);
      const placed = currentStudioPage(added).selected;
      return placed === null ? added : withPlacedWhileAnimated(added, placed, clock?.now() ?? 0);
    }, id === null ? null : `text:${id}`);
    if (id !== null) startEditing(id);
  };
  /** La carte du socle — hors retouche, un média en montée ou en échec, le
   * son, et le message du pied ; plus rien de ce qu'on touche (lot 6). */
  const showsSocleCard = !retouching && (studioAssetsShown(page) || studioFooterSpeaks({ placeRefusal, kindRefusal, publishFailure }));
  const pendingGestures = { ...pending, cancel: () => (pending.cancel(), outbox.disarm()) };
  /** UN OUTIL OUVERT (Cadre, édition d'un objet) PREND TOUTE LA PLACE (#8654,
   * jumelle de #8652) — en-tête, rails et leurs (+), socle cèdent en fondu ;
   * restent ses réglages et son (X). La capture rapide, elle, n'existe que sur
   * une scène vide, rien d'ouvert (#8654, jumelle de #8653). */
  const backgroundTools = useStudioBackgroundTools({
    state: { edit: backgroundEdit, setEdit: setBackgroundEdit },
    lang,
    page,
    kind,
    frame,
    retouching,
    formatLocked: retouch?.format !== undefined,
    timelineOpen,
    locked: publishing,
    edit,
    editPage,
  });
  const tool = studioOpenTool({ editing, editsBackground: backgroundTools.active });
  const chrome = studioChrome({ tool, timelineOpen });
  const cameraEngine = deps.camera ?? retouch?.camera;
  const quick = useStudioQuickCapture({
    lang,
    kind,
    scene: { pageBlank: isStudioPageEmpty(page), toolOpen: tool !== null, timelineOpen, retouching: retouching && retouch.file !== null, locked: publishing },
    armsOnOpen: retouch !== undefined && retouch.file === null,
    ...(retouching ? { maxFilmMs: CAPTURED_VIDEO_MAX_MS } : {}),
    onTake: (file) => {
      takenRef.current = file;
      if (cameraAdds.current) (setAddOpen(false), add([file]));
      else place('visual', file);
    },
    ...(cameraEngine !== undefined ? { engine: cameraEngine } : {}),
  });
  const cameraToAdd = () => ((cameraAdds.current = true), quick.retake());
  const boltRebound = useRiseRebound(animated);
  const objectLayer = useLayerPresence(objectMenu);
  useArrivalRebound(stageRef, page.id, studioTracks(page).map((track) => track.id));
  useArrivalRebound(stageRef, page.id, soundSrc ? ['sound'] : [], () => '[data-story-studio-sound-toggle]');
  useCapsuleArrival(!isStudioDraftEmpty(draft) || publishing);
  const animatedToggle = <StudioAnimatedToggle lang={lang} active={animated} onToggle={toggleAnimated} rebound={boltRebound} disabled={publishing} />;
  /** La tuile Cadre : les outils du fond, le Cadre déjà déplié (#8849). */
  const openFrame = () => {
    setEditingId(null);
    backgroundTools.enter('frame');
  };
  /** LES COLONNES DE LA SCÈNE (#8715, #8794) — options de l'objet touché ou
   * effets du fond à droite, l'historique en bas ; le carrousel d'effets à la
   * place de l'audience et de Publier ; le menu d'appui long du fond. */
  const columns = useStudioSceneColumns({
    lang,
    page,
    kind,
    locked: publishing,
    retouching,
    tool,
    timeline: { open: timelineOpen, onToggle: animated ? toggleTime : null },
    history: { onUndo: !timelineOpen && historyRef.current.past.length > 0 ? undo : null, onRedo: !timelineOpen && historyRef.current.future.length > 0 ? redo : null },
    objects: {
      ids: stageObjects.map((object) => object.id),
      nameOf: objectName,
      actionsOf: objectActions,
      onDeselect: () => setDraft((current) => withSelected(current, null)),
    },
    edit,
    stageRef,
    background: {
      onEdit: () => {
        setEditingId(null);
        backgroundTools.enter(null);
      },
      onRetake: () => ((cameraAdds.current = false), quick.retake()),
      onForward: () => {
        forgetUpload(page.id, 'visual');
        edit(withBackgroundForward);
      },
      onRemove: () => remove('visual'),
    },
    backgroundTools: { column: backgroundTools.column, onSection: backgroundTools.onSection, onExit: backgroundTools.leave },
    editing: {
      column: editing === null ? null : { id: editing, sections, open: openSection, actions: objectActions(editing).map((action) => action.id) },
      onSection: tapSection,
      onExit: () => setEditingId(null),
    },
    hidden: !chrome.trailingRail,
    thumbnails: deps.thumbnails,
  });
  /** « Entre ici » / « Sort ici » — la fenêtre de l'objet SÉLECTIONNÉ, à la tête. */
  const moveSelectedEdge = (head: number, law: (timing: StudioTiming, head: number, duration: number) => StudioTiming) => {
    const track = studioTracks(page).find((candidate) => candidate.id === selectedId);
    if (track !== undefined) edit((current) => withTrackTiming(current, track.id, law(track.timing, head, studioPageDuration(page))));
  };
  const trackLabel = (track: StudioTrack): string =>
    track.kind === 'overlay' ? translate(lang, 'story.studio.timeline.overlay') : (page.texts.find((layer) => layer.id === track.id)?.text.trim() ?? '');
  const menuItems: readonly StudioMenuItem[] = [
    ...(previewDocument !== null ? [{ id: 'preview', label: translate(lang, 'story.studio.preview'), onSelect: () => setPreviewOpen(true) }] : []),
    ...(spokenTextOfStudio(draft) !== '' ? [{ id: 'language', label: translate(lang, 'composer.language.pill', { language: spokenLanguageName(language) }), onSelect: writing.openSheet }] : []),
  ];

  return (
    <StudioShell
      kind={kind}
      origin={origin}
      chromeHidden={!chrome.header}
      floor={
        floor === null ? undefined : (
          <Suspense fallback={null}>
            <StudioFloorLayer floor={floor} />
          </Suspense>
        )
      }
      {...(retouch !== undefined ? { onCancel: retouch.onCancel } : reopened !== undefined ? { onCancel: reopened.onCancel, cancelLabel: translate(lang, 'story.studio.edit.cancel') } : {})}
      menu={
        retouching ? undefined : (
          <>
            {!timelineOpen && draft.pages.length < STUDIO_PAGE_MAX ? (
              <StudioAddSceneButton lang={lang} onAdd={() => edit((current) => withAddedPage(current, language))} disabled={publishing} />
            ) : null}
            <StudioMoreMenu lang={lang} items={menuItems} disabled={publishing} />
          </>
        )
      }
      rail={
        !retouching || retouch.series !== undefined ? (
          <Suspense fallback={<span className="min-w-0 flex-1" />}>
            <StudioPageRail
              lang={lang}
              pages={draft.pages}
              currentPageId={draft.currentPage}
              onSelect={selectPage}
              {...(retouching ? {} : { onDelete: deletePage })}
              locked={publishing}
            />
          </Suspense>
        ) : undefined
      }
    >
      {/* LA ZONE DE LA SCÈNE (#8413) — ENTRE la barre haute et le socle : ni ✕
          ni ⋯ ni Publier ne se posent sur le dessin. La carte reste 9:16 et se
          centre dans ce qui reste ; les deux rails flottent sur ses bords. */}
      <div data-story-studio-plateau className="relative z-10 min-h-0 flex-1">
        {/* Frise ouverte, les portes cèdent : seul l'ÉCLAIR reste, là où il a
            ouvert le mode — le geste qui l'éteint demeure à sa place. */}
        {timelineOpen ? (
          <div data-story-scene-toggles className="absolute start-2.5 top-1/2 z-10 -translate-y-1/2 p-0.5">
            {animatedToggle}
          </div>
        ) : (
          <StudioLeadingRail lang={lang} locked={publishing} onPlace={place} onAddText={addTextAndWrite} sound={!retouching} soundPosed={page.sound !== null} hidden={!chrome.leadingRail} {...(retouching ? {} : { add: { open: addOpen && !publishing, onToggle: () => setAddOpen((open) => !open), onCamera: cameraToAdd } })}>
            {/* L'ÉCLAIR puis le CADRE, après les portes (#8713). */}
            {retouching ? null : animatedToggle}
            {page.background !== null ? (
              <StudioTile label={translate(lang, 'story.studio.tile.frame')} probe="frame" pressed={backgroundTools.active} onPress={openFrame} disabled={publishing}>
                <FrameMark size={20} />
              </StudioTile>
            ) : null}
          </StudioLeadingRail>
        )}

        {/* 10 px de RESPIRATION de chaque côté (lot 7, la marge des rails d'iOS) :
            la carte ne colle jamais au bord de l'écran. */}
        <StudioScene
          lang={lang}
          stageRef={stageRef}
          capture={quick.capture}
          {...(retouch?.format !== undefined ? { format: retouch.format } : {})}
          placement={placement}
          pageId={page.id}
          writtenText={writtenText}
          locked={publishing}
          preview={{ document: previewDocument, carrier: PREVIEW_CARRIER, preferredLanguages: displayLanguages, onContentReady: remeasureText, onClock: setClock }}
          sound={{ src: soundSrc, muted: soundMuted, audioRef: soundAudioRef, onToggle: () => setSoundMuted((current) => !current) }}
          timeline={{ open: timelineOpen, playing: timelinePlaying, onEnded: () => clock?.seek(0) }}
          writing={
            inviteShown && tool !== 'background'
              ? {
                  lang,
                  targetId: inviteLayer?.id ?? null,
                  layer: inviteLayer,
                  fallbackLanguage: language,
                  geometry:
                    inviteLayer !== null && textAppearance !== null
                      ? studioWritingStyle({ layer: inviteLayer, widthFraction: textAppearance.widthFraction, box: textBox })
                      : null,
                  onText: onTextChange,
                  onPublish: requestPublish,
                  locked: publishing,
                  editing: editing !== null && editing === inviteLayer?.id,
                }
              : null
          }
          objects={{
            items: stageObjects,
            nameOf: objectName,
            onSelect: (id) => {
              if (id !== editing) setEditingId(null);
              if (id !== null) backgroundTools.leave();
              columns.onSelectObject(id);
              setDraft((current) => withSelected(current, id));
            },
            ...(columns.onBackgroundMenu !== undefined ? { onBackgroundMenu: columns.onBackgroundMenu } : {}),
            onEdit: startEditing,
            onCommit: commitPoseOf,
            onMenu: (id, point) => setObjectMenu({ id, point }),
            onWrite: (id) => (id === null ? addTextAndWrite() : startEditing(id)),
            editing,
          }}
        />

        {/* LA COLONNE DROITE (#8713, #8714) — options du moment en haut,
            l'historique toujours en bas. */}
        {columns.trailing}

        {/* LES OPTIONS DU SOUS-OUTIL OUVERT, À DROITE DEPUIS LE HAUT (#9140,
            jumelle de #9138) — celles d'un objet en édition, ou du fond. */}
        {editing !== null ? <StudioBackLayer onBack={() => setEditingId(null)} /> : null}
        {editing !== null && openSection !== null ? (
          <Suspense fallback={null}>
            <StudioInlinePanel lang={lang} section={openSection} title={translate(lang, STUDIO_INLINE_SECTION_KEYS[openSection])} probe="section" onClose={closeSection}>
              {/* Les contrôles ont LEUR attente : suspendus sous le panneau, ils le
                  démonteraient, et sa couche rendrait son entrée d'historique —
                  dont le retour refermerait aussitôt le panneau remonté. */}
              <div inert={publishing}>
                <Suspense fallback={null}>
                  {editing === 'overlay' && page.overlay !== null ? (
                    <StudioOverlaySectionControls
                      lang={lang}
                      section={openSection === 'describe' || openSection === 'filter' ? openSection : 'pose'}
                      pose={page.overlay.pose}
                      caption={page.overlay.caption}
                      {...(retouching ? {} : { alt: { value: page.overlay.alt ?? '', onPage: editPage } })}
                      filter={page.overlay.filter ?? null}
                      onFilter={(filter) => edit((current) => withVisualFilter(current, 'overlay', filter))}
                      onPose={(pose) => commitPoseOf('overlay', pose)}
                      onCaption={(value) => edit((current) => withVisualCaption(current, 'overlay', value), 'caption:overlay')}
                    />
                  ) : openSection !== 'describe' && openSection !== 'filter' ? (
                    <StudioTextSectionControls lang={lang} section={openSection} layer={selectedLayer} onChange={changeLayer} onPose={commitPose} />
                  ) : null}
                </Suspense>
              </div>
            </StudioInlinePanel>
          </Suspense>
        ) : null}
        {backgroundTools.panel}
      </div>

      {/* LE SOCLE — sous la scène, jamais sur elle. Les contrôleurs de l'outil
          ouvert et les médias de la page vivent dans sa carte de verre ; la
          rangée iOS (`MeeshyComposerHost+Socle.swift:43-51`) dessous :
          l'audience, un espace, le texte du post (un POST seulement), la
          capsule Publier. VERROUILLÉ pendant l'envoi (#7707). */}
      <footer data-story-studio-bottom className="relative z-20 flex shrink-0 flex-col gap-2 px-2 pt-1 pb-safe">
        {timelineOpen ? (
          <Suspense fallback={null}>
            <StudioTimelinePanel
              lang={lang}
              tracks={studioTracks(page)}
              labelOf={trackLabel}
              selectedId={selectedId}
              duration={studioPageDuration(page)}
              clock={clock}
              playing={timelinePlaying}
              onPlayPause={playPause}
              onSelect={(id) => setDraft((current) => withSelected(current, id))}
              onEnter={(head) => moveSelectedEdge(head, timingEnteringAt)}
              onExit={(head) => moveSelectedEdge(head, timingExitingAt)}
              onTiming={(id, timing) => edit((current) => withTrackTiming(current, id, timing))}
              onClose={toggleTime}
            />
          </Suspense>
        ) : null}
        {/* La carte se MONTRE quand elle a une ligne visible ; sinon elle reste
            pour le lecteur d'écran et le clavier (l'état « Prêt », « Retirer »). */}
        {!retouching ? (
          <StudioSocleCard shown={showsSocleCard} yielded={!chrome.socleCard}>
            <StudioPageAssets
              lang={lang}
              page={page}
              onRetry={retry}
              onRemove={remove}
              onSoundPlane={(plane) => edit((current) => withSoundPlane(current, plane))}
              locked={publishing}
            />
            <StudioFooterMessage lang={lang} placeRefusal={placeRefusal} kindRefusal={kindRefusal} publishFailure={publishFailure} />
          </StudioSocleCard>
        ) : null}
        <StudioPendingBand lang={lang} online={online} pending={pendingGestures} unsent={outbox.unsent === null ? null : { discard: discardUnsent }} volatile={outbox.volatile} />
        <StudioPendingStatus pending={pendingGestures} label={publishLabel} />
        {retouching ? (
          <StudioRetouchDoneRow lang={lang} shown={chrome.socleRow} failed={retouchFailed} finishing={finishing} onDone={() => void finishRetouch()} />
        ) : addOpen && !publishing ? (
          <div className="pb-3">
            <StudioAddPanel lang={lang} onAdd={add} onCamera={cameraToAdd} onClose={() => setAddOpen(false)} />
          </div>
        ) : postTextOpen && kind === 'POST' ? (
          <div className="pb-3">
            <Suspense fallback={null}>
              <StudioPostTextFrame lang={lang} value={draft.postText} onChange={(value) => setDraft((current) => withPostText(current, value))} onClose={() => setPostTextOpen(false)} />
            </Suspense>
          </div>
        ) : columns.carousel !== null ? (
          <div className="pb-3">{columns.carousel}</div>
        ) : (
          <div data-story-socle-row {...chromeFade(chrome.socleRow)} className="flex items-center gap-2.5 pb-3">
            <AudienceChip lang={lang} value={audienceValue} source={audienceSource} open={audienceOpen} onOpen={openAudience} disabled={publishing} compact={pendingGestures.awaitingNetwork || pendingGestures.sending} />
            <span aria-hidden="true" className="flex-1" />
            <StudioPendingCancel lang={lang} pending={pendingGestures} />
            {kind === 'POST' ? (
              <StudioPostTextButton lang={lang} written={draft.postText.trim() !== ''} onOpen={() => setPostTextOpen(true)} disabled={publishing} />
            ) : null}
            {/* PAS de capsule tant qu'il n'y a rien à publier (lot 6) : ni
                bouton grisé, ni phrase ; elle paraît dès le premier objet. */}
            {!isStudioDraftEmpty(draft) || publishing ? (
            <PublishSplitButton
              language={lang}
              kind={kind}
              label={capsuleLabel}
              disabled={!canPublish || publishing || kindRefusal !== null}
              menuDisabled={!canPublish || publishing || reopened !== undefined}
              busy={publishing || pending.awaitingNetwork}
              refusalOf={(candidate) => {
                const refusal = studioPublishRefusal(draft, candidate);
                return refusal === null ? null : publicationRefusalText(lang, refusal);
              }}
              {...(audienceSource === 'default' ? { audienceLabelOf: (candidate: PublicationKind) => translate(lang, audienceLabelKey(audienceOf(candidate))) } : {})}
              layoutsServedFor={(candidate) => layoutIsServed({ publishablePageCount, kind: candidate })}
              checkedKinds={publishedKinds(armed)}
              toggleOf={(candidate) => toggledPublishChoice(candidate, armed, companionOffered)}
              onPrimary={requestPublish}
              onChoose={(chosen) => {
                reelAuto.authorChose();
                reelOffer.choose(chosen);
              }}
            />
            ) : null}
          </div>
        )}
      </footer>

      {reelOffer.dialog}
      {writing.layers}
      {reelAuto.announcement}
      {quick.cameraLayer}
      {columns.backgroundMenu}
      {audienceOpen ? (
        <Suspense fallback={null}>
          <AudienceSheet
            lang={lang}
            repostOfId={null}
            value={audienceValue}
            source={audienceSource}
            onChoose={chooseAudience}
            commentsDisabled={draft.commentsDisabled === true}
            onCommentsDisabledChange={(disabled) => setDraft((current) => withCommentsDisabled(current, disabled))}
            onClose={() => setAudienceOpen(false)}
          />
        </Suspense>
      ) : null}
      {objectLayer.value !== null ? (
        <Suspense fallback={null}>
          <StudioObjectMenu
            label={translate(lang, 'story.studio.object.menu', { name: objectName(objectLayer.value.id) })}
            point={objectLayer.value.point}
            actions={objectActions(objectLayer.value.id)}
            onClose={() => setObjectMenu(null)}
            leaving={objectLayer.leaving}
          />
        </Suspense>
      ) : null}
      {previewOpen && previewDocument !== null ? (
        <Suspense fallback={null}>
          <StudioPreviewSheet
            lang={lang}
            document={previewDocument}
            carrier={PREVIEW_CARRIER}
            preferredLanguages={displayLanguages}
            muted={soundMuted}
            onClose={() => setPreviewOpen(false)}
          />
        </Suspense>
      ) : null}
    </StudioShell>
  );
}
