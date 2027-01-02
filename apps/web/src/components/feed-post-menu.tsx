import { lazy, Suspense, useState, type ReactNode } from 'react';

import type { EditPostOutcome } from '@/lib/api/publication-actions';
import type { PublicationImageRequest } from '@/lib/export/publication-image-store';
import { hasOtherLanguages } from '@/lib/feed/content-translation';
import type { FeedCardModel } from '@/lib/feed/card-model';
import type { ReportReason } from '@/lib/api/reports';
import type { DraftStore } from '@/lib/send/draft-store';
import type { PostToggleKind } from '@/lib/feed/interactions';
import type { PostImagingInput } from '@/lib/feed/publication-imaging';
import { postMenuEntries } from '@/lib/feed/publication-menu';
import { translate } from '@/lib/i18n-catalog';
import { isSceneExportCatalogLoaded, loadSceneExportCatalog } from '@/lib/i18n-scene-export-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { postLinkOf } from '@/lib/kernel/kernel-kept';
import { placePopover, placePopoverVertical } from '@/lib/view/popover';
import { LAYER_MOTION_MS } from '@/lib/view/dialog-exit';
import type { ReasonRule, VisibilityChange, VisibilityModeration } from '@/lib/view/content-removal';
import { useRovingMenu } from '@/lib/view/roving-menu';
import { useKernelLinkDoor } from '@/lib/view/use-kernel-link-door';

import { GlyphSvg } from './glyph';
import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';
import { MeeshyGlass } from './kit/meeshy-glass-tone';

/**
 * LE PANNEAU, À LA DEMANDE — le fil ne paie que ce bouton (voir le
 * doc-comment de `publication-menu-panel.tsx`).
 */
const PostMenuPanel = lazy(() => import('./publication-menu-panel').then((m) => ({ default: m.PostMenuPanel })));

/** Ce que « Sauvegarder » rend (#13873) — la scène de la carte et son auteur, sans rien charger tant que le menu n'est pas ouvert. */
export type PostMenuSceneExport = Pick<FeedCardModel, 'id' | 'isReel' | 'scene' | 'author'>;

/** Ce qu'« Imager » remet à l'atelier de carte (#16166, #16393) — la loi ne se charge qu'à l'ouverture du menu. */
export type PostMenuImaging = PostImagingInput & Pick<FeedCardModel, 'isReel'>;

/**
 * **LE MENU « ⋯ » D'UNE CARTE DU FIL** (#7533, directive porteur du
 * 2026-09-23) — en HAUT À DROITE de la carte post comme de la carte réel,
 * miroir `FeedPostCard+Header.swift:235` et `ReelFeedCard.swift:308`.
 *
 * Les ENTRÉES sont une loi pure (`postMenuEntries`, `lib/feed/publication-menu.ts`) ;
 * le panneau (`publication-menu-panel.tsx`) les peint. La MÉCANIQUE est celle
 * des menus de rangée du dépôt (`notification-row-menu.tsx`, `row-actions.tsx`)
 * : portail, clavier par `useRovingMenu`, placement par `popover.ts`, 44 px
 * par entrée. Seul écart : le bouton est TOUJOURS visible — sur iOS il l'est,
 * et une carte du fil n'a pas de survol au doigt.
 *
 * Les GESTES viennent de l'hôte (`usePostGesture().menu`), comme le cœur et le
 * signet : c'est lui qui tient la région d'annonce et les caisses. Sans hôte
 * de menu, le bouton ne se monte pas — loi 4.
 */
export type PostMenuHost = {
  readonly viewerId: string | null;
  /** MODERATOR/ADMIN/BIGBOSS (#9727, #26973) — absent ⇒ non : « Vues » ne s'offre pas. */
  readonly viewerReadsViewers?: boolean;
  /** MODERATOR/ADMIN/BIGBOSS (#11150) — absent ⇒ non : « Retirer » ne s'offre pas. */
  readonly viewerModerates?: boolean;
  readonly onCopyText: (text: string) => void;
  readonly onPin: (postId: string) => void;
  /** MODIFIER LE TEXTE (#7534) — la SEULE entrée du menu qui rend son issue :
   * la feuille l'attend pour se fermer (`'done'`) ou rester ouverte
   * (`'offline'`/`'failed'`/`'busy'`, revue-correction — un second appel
   * pendant le vol du premier), là où les autres gestes n'ont pas de surface
   * qui attend. */
  readonly onEdit: (postId: string, content: string) => Promise<EditPostOutcome>;
  readonly onDelete: (postId: string) => void;
  /** RETIRER LA PUBLICATION D'UN AUTRE (#11150) — le motif nettoyé, saisi dans `ContentRemovalSheet`. Absent ⇒ aucune entrée. */
  readonly onRemove?: (postId: string, reason: string) => void;
  /** LES NIVEAUX QUE LA MODÉRATION PEUT POSER (#26974) — `null` ou absent ⇒ aucune entrée « Visibilité… ». */
  readonly visibilityModeration?: VisibilityModeration | null;
  /** Le motif de « Visibilité… » selon le rang ; absent ⇒ exigé. */
  readonly reasonRule?: ReasonRule;
  readonly onChangeVisibility?: (postId: string, visibility: VisibilityChange['visibility'], reason: string | null) => void;
  readonly onReport: (postId: string, reason: ReportReason) => void;
  /** FERMER (`true`) OU ROUVRIR (`false`) LES COMMENTAIRES (#16541) — l'auteur ou la modération. Absent ⇒ aucune entrée. */
  readonly onToggleComments?: (postId: string, disable: boolean) => void;
  /** LA FEUILLE DE SIGNALEMENT S'OUVRE (#10503) — un signal négatif, même sans motif choisi. */
  readonly onReportOpen?: (postId: string) => void;
  /** LE BROUILLON DE L'ÉDITION EN COURS (#8849, jumelle de #8848) — absent,
   * la feuille ne sauvegarde rien. */
  readonly editDrafts?: DraftStore;
};

const MENU_WIDTH = 240;
const MENU_MARGIN = 8;
const MENU_GAP = 4;
const MENU_ITEM_HEIGHT = 44;
const MENU_PADDING = 8;
/** Le disque DESSINÉ ; la cible, elle, fait 44 (`size-11`). */
const DISC_SIZE = 34;

export function FeedPostMenu({
  postId,
  postType = 'POST',
  authorId,
  authorName,
  text,
  originalText,
  originalLanguage,
  canTranslate = false,
  bookmarked,
  commentsDisabled = false,
  visibility,
  studioEditable = false,
  sceneExport,
  imaging,
  isDetail,
  tone,
  menu,
  onShare,
  onGesture,
  bookmarkInRail = false,
  shareInRail = false,
  imagerInRail = false,
  face,
}: {
  readonly postId: string;
  /** Le genre servi, écrit dans le lien que « Ajouter au Kernel » garde (#26059). */
  readonly postType?: string;
  readonly authorId: string | undefined;
  readonly authorName: string;
  readonly text: string | undefined;
  /** LE TEXTE TEL QUE L'AUTEUR L'A ÉCRIT (#7534, `card-model.ts#FeedCardText.original`)
   * — ce que la feuille d'édition ouvre, JAMAIS `text` (la traduction servie
   * par le Prisme) : `EditPostSheet.swift` hydrate depuis `post.content`,
   * l'original, pas l'affiché. */
  readonly originalText: string | undefined;
  /** La langue de `originalText` — le `lang` du champ d'édition. */
  readonly originalLanguage: string | undefined;
  /** « Traduire » (#26315) — la carte porte un texte qu'on peut lire dans une autre langue. */
  readonly canTranslate?: boolean;
  readonly bookmarked: boolean;
  /** LE RÉGLAGE PROPRE de la publication (#16541) — « Désactiver » ou « Réactiver les commentaires ». */
  readonly commentsDisabled?: boolean;
  /** L'AUDIENCE SERVIE (#26974) — ce que « Visibilité… » peut resserrer. */
  readonly visibility?: string | undefined;
  /** « MODIFIER » ROUVRE LE STUDIO (#9317) — la carte porte une scène ou un
   * média, et n'est pas une republication : sa modification se fait dans le
   * studio (`/posts/:id/edit`). Sinon, la feuille de texte (#7534). */
  readonly studioEditable?: boolean;
  /** LA SCÈNE À EXPORTER (#13873) — absente, pas de « Sauvegarder ». */
  readonly sceneExport?: PostMenuSceneExport | undefined;
  /** CE QU'« IMAGER » COMPOSE (#16166) — absent, ou rien qui s'image : pas d'« Imager ». */
  readonly imaging?: PostMenuImaging | undefined;
  readonly isDetail: boolean;
  /** `card` sur le fond de la carte, `overlay` sur un média (le réel). */
  readonly tone: 'card' | 'overlay';
  readonly menu: PostMenuHost;
  readonly onShare?: ((postId: string) => void) | undefined;
  readonly onGesture?: ((postId: string, kind: PostToggleKind) => void) | undefined;
  readonly bookmarkInRail?: boolean;
  /** « Partager » est dans la rangée ou le rail de l'hôte (#25982). */
  readonly shareInRail?: boolean;
  /** La baguette « Imager » est dans la rangée ou le rail de l'hôte (#21864). */
  readonly imagerInRail?: boolean;
  /** Le disque visible et la cible, fournis par l'hôte : la barre des Réels y pose le disque de ses visionneuses (#21863). */
  readonly face?: PostMenuFace | undefined;
}) {
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [restricting, setRestricting] = useState(false);
  const audiences = menu.onChangeVisibility === undefined ? [] : (menu.visibilityModeration?.audiencesFor(visibility) ?? []);
  /* Les libellés de l'export vivent dans un catalogue chargé à l'ouverture du
     menu, avec le panneau et la loi d'« Imager » : les entrées s'offrent dès
     qu'ils sont là. */
  const [, setExportLabelsReady] = useState(false);
  const [imageRequest, setImageRequest] = useState<PublicationImageRequest | null>(null);
  const { door, prepare } = useKernelLinkDoor();
  const link = postLinkOf({ id: postId, type: postType });
  const labelsLoaded = isSceneExportCatalogLoaded(currentInterfaceLanguage());
  const entries = postMenuEntries({
    viewerId: menu.viewerId,
    authorId,
    isDetail,
    hasText: text !== undefined && text.trim() !== '',
    canTranslate,
    canShare: onShare !== undefined,
    canSave: onGesture !== undefined,
    canKeep: door !== null && link !== null,
    viewerReadsViewers: menu.viewerReadsViewers === true,
    viewerModerates: menu.viewerModerates === true && menu.onRemove !== undefined,
    canRestrict: audiences.length > 0,
    canSaveScene: sceneExport?.scene !== undefined && labelsLoaded,
    canImage: imageRequest !== null && labelsLoaded,
    canToggleComments: menu.onToggleComments !== undefined,
    bookmarkInRail,
    shareInRail,
    imagerInRail,
  });

  const [box, setBox] = useState<{ top: number; right: number; width: number }>({ top: 0, right: 0, width: MENU_WIDTH });
  const { open, mounted, leaving, setOpen, closeAndFocusButton, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown } = useRovingMenu({
    itemCount: entries.length,
    exitMs: LAYER_MOTION_MS,
    onScroll: () => setOpen(false),
    onResize: () => setOpen(false),
  });

  if (entries.length === 0) return null;

  const measure = () => {
    const anchor = buttonRef.current?.getBoundingClientRect();
    if (anchor === undefined) return;
    const placement = placePopover({ anchorRight: anchor.right, viewportWidth: window.innerWidth, preferredWidth: MENU_WIDTH, margin: MENU_MARGIN });
    const vertical = placePopoverVertical({
      anchorTop: anchor.top,
      anchorBottom: anchor.bottom,
      viewportHeight: window.innerHeight,
      estimatedHeight: entries.length * MENU_ITEM_HEIGHT + MENU_PADDING,
      gap: MENU_GAP,
      margin: MENU_MARGIN,
    });
    setBox({ top: vertical.top, right: window.innerWidth - anchor.right + placement.right, width: placement.width });
  };

  const label = translate(currentInterfaceLanguage(), 'feed.post.more_options');
  const overlay = tone === 'overlay';

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-feed-post-menu
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!open) {
            measure();
            prepare();
          }
          if (!open && (sceneExport?.scene !== undefined || imaging !== undefined)) {
            void Promise.all([loadSceneExportCatalog(currentInterfaceLanguage()), imaging === undefined ? null : import('@/lib/export/publication-image')]).then(
              ([, module]) => {
                setImageRequest(module === null || imaging === undefined ? null : module.postImageRequestOf(imaging));
                setExportLabelsReady(true);
              },
              () => undefined,
            );
          }
          setOpen((value) => !value);
        }}
        /* UNE VRAIE BOÎTE DE 44 (`check-profile.mjs` mesure la boîte, pas un
           débord `::after`) ; le DISQUE visible garde 34, la cote iOS. */
        className={face?.className ?? 'grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:-outline-offset-2'}
        style={face === undefined ? { outlineColor: overlay ? 'var(--color-on-media)' : 'var(--color-ios-brand)' } : undefined}
      >
        {face !== undefined ? (
          face.disc
        ) : overlay ? (
          <MeeshyGlass
            as="span"
            aria-hidden="true"
            tone="deep"
            className="grid place-items-center rounded-full"
            style={{ width: DISC_SIZE, height: DISC_SIZE, color: 'var(--color-on-media)' }}
          >
            <GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={20} />
          </MeeshyGlass>
        ) : (
          <span aria-hidden className="grid place-items-center rounded-chip" style={{ width: DISC_SIZE, height: DISC_SIZE, color: 'var(--color-ios-ink-3)' }}>
            <GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={20} />
          </span>
        )}
      </button>

      {mounted || reporting || editing || viewing || removing || restricting ? (
        <Suspense fallback={null}>
          <PostMenuPanel
            open={mounted}
            leaving={leaving}
            entries={entries}
            postId={postId}
            authorName={authorName}
            text={text}
            originalText={originalText}
            originalLanguage={originalLanguage}
            bookmarked={bookmarked}
            commentsDisabled={commentsDisabled}
            studioEditable={studioEditable}
            sceneExport={sceneExport}
            imageRequest={imageRequest}
            keep={door === null || link === null ? null : { label: door.label, run: () => door.keep(link, authorName) }}
            menu={menu}
            onShare={onShare}
            onGesture={onGesture}
            box={box}
            label={label}
            activeIndex={activeIndex}
            menuRef={menuRef}
            itemRefs={itemRefs}
            onMenuKeyDown={onMenuKeyDown}
            closeAndFocusButton={closeAndFocusButton}
            reporting={reporting}
            setReporting={setReporting}
            editing={editing}
            setEditing={setEditing}
            viewing={viewing}
            setViewing={setViewing}
            removing={removing}
            setRemoving={setRemoving}
            audiences={audiences}
            restricting={restricting}
            setRestricting={setRestricting}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/**
 * **LE « ⋯ » D'UNE PUBLICATION, DEPUIS SON MODÈLE** — le SEUL passage du
 * modèle de carte aux props du menu : la carte du fil (post et réel) et la
 * barre haute du plein écran des Réels (#11156) le montent toutes deux, aucune
 * ne recopie l'aiguillage (texte original, studio, signet).
 */
/** La face du « ⋯ » quand l'hôte la dessine : la classe de la cible et le disque, enfant direct du bouton. */
export type PostMenuFace = { readonly className: string; readonly disc: ReactNode };

export function ModelPostMenu({
  model,
  isDetail,
  tone,
  menu,
  onShare,
  onGesture,
  bookmarkInRail = false,
  shareInRail = false,
  imagerInRail = false,
  face,
}: {
  readonly model: FeedCardModel;
  readonly isDetail: boolean;
  readonly tone: 'card' | 'overlay';
  readonly menu: PostMenuHost;
  readonly onShare?: ((postId: string) => void) | undefined;
  readonly onGesture?: ((postId: string, kind: PostToggleKind) => void) | undefined;
  readonly bookmarkInRail?: boolean;
  readonly shareInRail?: boolean;
  readonly imagerInRail?: boolean;
  readonly face?: PostMenuFace | undefined;
}) {
  return (
    <FeedPostMenu
      postId={model.id}
      postType={model.otherType ?? (model.isReel ? 'REEL' : 'POST')}
      authorId={model.author.id}
      authorName={model.author.name}
      text={model.text?.full}
      originalText={model.text?.original}
      originalLanguage={model.text?.originalLanguage}
      canTranslate={(!model.isReel || model.text !== undefined) && hasOtherLanguages(model.translatable, menu.viewerId !== null)}
      bookmarked={model.viewer.bookmarked}
      commentsDisabled={model.commentsDisabled === true}
      visibility={model.visibility}
      studioEditable={model.repostOf === undefined && (model.scene !== undefined || model.media.length > 0)}
      sceneExport={model.scene === undefined ? undefined : model}
      imaging={model}
      isDetail={isDetail}
      tone={tone}
      menu={menu}
      onShare={onShare}
      onGesture={onGesture}
      bookmarkInRail={bookmarkInRail}
      shareInRail={shareInRail}
      imagerInRail={imagerInRail}
      face={face}
    />
  );
}
