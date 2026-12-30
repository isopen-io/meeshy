import { useEffect, useRef, useState } from 'react';

import { preloadImager } from '@/components/imager-wand';
import { recordEmojiUsage, topEmojis } from '@/lib/emoji-usage';
import { appQueryClient } from '@/lib/api/query-client';
import { translate } from '@/lib/i18n-catalog';
import { fetchPiece, savePiece, type NoticeKey } from '@/lib/media/save-piece';
import { servedMediaFile } from '@/lib/media/served-media';
import { isMessagePiecesCatalogLoaded, loadMessagePiecesCatalog, translateMessagePieces } from '@/lib/i18n-message-pieces-catalog';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { openSendSheet, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { offerStudioSeed } from '@/lib/stories/studio-seed';
import { performAttachmentReaction } from '@/lib/view/attachment-reaction';
import { useLayerPresence } from '@/lib/view/dialog-exit';
import { inMediaOrder, MEDIA_ACTIONS, PUBLICATION_ACTIONS } from '@/lib/view/media-actions';
import { QUICK_REACTIONS } from '@/lib/view/message-actions';
import type { MediaViewerPage } from '@/lib/view/viewer-page-offers';
import { href, navigate } from '@/routes/route-table';

import { Glyph, GlyphSvg } from './glyph';
import { FEED_GLYPHS } from './glyphs-feed';
import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';
import { GLYPH_SIZE } from './ui-chrome';
import { ViewerActionRail, type ViewerAction } from './viewer-chrome';
import { ViewerMenu, ViewerReactionTray, type ViewerMenuItem } from './viewer-chrome-menu';
import type { ViewerVideoMenuModel } from './viewer-video-menu';

/**
 * LES ACTIONS DE LA VISIONNEUSE (#6303) — chunk À LA DEMANDE, chargé par
 * `media-viewer.tsx` seulement quand la page courante offre au moins une
 * action (`mediaPageOffers`) : une visionneuse ouverte depuis l'écran des
 * médias sur une pièce protégée n'en paie rien.
 *
 * UNE ACTION N'EST DITE QU'UNE FOIS (#21530, directive porteur du 2026-12-04,
 * qui supplante le doublon voulu par #12424). Le rail vertical porte les actes de
 * la table commune (`media-actions.ts`, #25205), de haut en bas et dans l'ordre
 * d'iOS (`MediaPieceActionLaw`), 40 de verre
 * dans 44 de cible (`viewer-chrome.tsx`, #8879) ; une vidéo y ajoute dessous le
 * son et « ⋯ ». Au repos, la barre haute n'a pas de menu. Sur un plateau COURT
 * (`folded`, un téléphone en paysage), le rail ne garde que Réagir, Répondre et
 * Transférer ; les autres actes se replient derrière UN menu : le
 * « … » de la barre haute pour une image, le « ⋯ » de la colonne pour une vidéo
 * (`videoMenu`), qui porte déjà la vitesse — jamais deux menus à l'écran. Ce menu
 * dit d'abord les actes repliés, puis les vitesses sur UNE rangée : il
 * tient dans un plateau court sans défiler. Transférer ouvre la feuille
 * d'envoi commune (`openSendSheet`), que l'hôte a déjà remplie (`page.share`) ;
 * il s'appelle « Envoyer » quand la pièce n'est pas celle d'un message (#21307).
 * « Réagir » est une ACTION : il ouvre la traînée d'émojis, un choix la referme
 * et laisse son contour d'accent sur le disque ; ce qu'on a posé se lit sur le
 * plateau, dans le badge de réactions de la pièce (`viewer-reaction-badge.tsx`).
 *
 * Chaque geste dit son issue dans la région vivante UNIQUE de la visionneuse
 * (`announce`) : enregistrer, réagir ou composer peut échouer hors ligne, et un
 * échec muet ressemble à un bouton inerte.
 */
export type { NoticeKey } from '@/lib/media/save-piece';
export { ViewerReactionBadge } from './viewer-reaction-badge';

/** Une pièce de message se TRANSFÈRE ; une publication ou un média nu s'ENVOIE par Meeshy (« Partager » est le partage système, #21854). */
const sendVerbOf = (language: InterfaceLanguage, share: SendSheetRequest): string =>
  translate(language, share.intent === 'forward' ? MEDIA_ACTIONS.forward.labelKey : PUBLICATION_ACTIONS.send);

type PieceGesture = { readonly run: (() => void) | undefined; readonly busy: boolean };

function useMounted(): { readonly current: boolean } {
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  return mounted;
}

/** Enregistrer, une fois à la fois — et le disque le montre tant que le fichier descend. */
function useSavePiece(page: MediaViewerPage, announce: (key: NoticeKey) => void): PieceGesture {
  const [saving, setSaving] = useState(false);
  const mounted = useMounted();
  if (!page.offers.save) return { run: undefined, busy: false };
  return {
    busy: saving,
    run: () => {
      if (saving) return;
      setSaving(true);
      void savePiece(page.attachment).then((key) => {
        if (mounted.current) setSaving(false);
        announce(key);
      });
    },
  };
}

/** « Ajouter au Kernel » (#22603), sous « Enregistrer » et par la même loi ; une publication se garde par son lien (#26059). Absent devant une passerelle qui ne le sert pas. */
function useKeepPiece(page: MediaViewerPage, language: InterfaceLanguage, announce: (key: NoticeKey) => void): { readonly label: string; readonly run: (() => void) | undefined } {
  const { attachment, keepsLink } = page;
  const isLink = keepsLink !== undefined;
  const isReady = (): boolean => (isLink ? kernelOffer.keepsLinks() : kernelOffer.isOffered()) && isMessagePiecesCatalogLoaded(language);
  /* La langue pour laquelle l'entrée est prête : en changer la cache le temps que ses textes arrivent (#7487). */
  const [offeredIn, setOfferedIn] = useState(() => (isReady() ? language : null));
  const mounted = useMounted();
  const keeps = isLink || (page.offers.save && page.messageId !== '');
  useEffect(() => {
    if (!keeps) return;
    void Promise.all([kernelOffer.prepare(), loadMessagePiecesCatalog(language)]).then(
      () => mounted.current && setOfferedIn(isReady() ? language : null),
      () => undefined,
    );
  }, [keeps, isLink, language]);
  if (offeredIn !== language || !keeps) return { label: '', run: undefined };
  return {
    label: translateMessagePieces(language, MEDIA_ACTIONS.keep.labelKey),
    run: () => kernelOffer.keep(keepsLink ?? { media: attachment, pieceOnly: true }, () => announce('media.viewer.offline')),
  };
}

/** « Post it » : la pièce part au studio de story, la visionneuse se ferme. */
function useComposePiece(page: MediaViewerPage, announce: (key: NoticeKey) => void, onClose: () => void): PieceGesture {
  const [composing, setComposing] = useState(false);
  const mounted = useMounted();
  if (!page.offers.compose) return { run: undefined, busy: false };
  const settle = (): void => {
    if (mounted.current) setComposing(false);
  };
  return {
    busy: composing,
    run: () => {
      setComposing(true);
      void fetchPiece(page.attachment)
        .then((fetched) => {
          /* La page a été quittée pendant le téléchargement : personne n'est ramené au studio (#7487). */
          if (!mounted.current) return;
          settle();
          if (fetched.status === 'failed') {
            announce(fetched.notice === 'media.viewer.offline' ? fetched.notice : 'media.viewer.compose_failed');
            return;
          }
          offerStudioSeed(servedMediaFile(fetched.blob, fetched.fileName, { type: page.attachment.mimeType }));
          onClose();
          navigate(href('storyCompose'));
        })
        .catch(() => {
          settle();
          announce('media.viewer.offline');
        });
    },
  };
}

const sendOf = (page: MediaViewerPage, { label, run }: ReturnType<typeof useKeepPiece>): (() => void) | undefined => {
  const { share } = page;
  if (!page.offers.share || share === undefined) return undefined;
  /* La vue d'envoi porte aussi l'enregistrement (#21307), « Partager » (#25346) et le Kernel (#26192) quand la page les permet. */
  return () => openSendSheet(page.offers.save ? { ...share, source: { piece: page.attachment }, keep: run === undefined ? undefined : { label, run } } : share);
};

/** Ce que le rail a REPLIÉ sur un plateau court — jamais ce qu'il rend encore. */
function FoldedMenu({
  page,
  language,
  onClose,
  announce,
  onOverlayChange,
  videoMenu,
}: {
  readonly page: MediaViewerPage;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  readonly announce: (key: NoticeKey) => void;
  readonly onOverlayChange?: ((open: boolean) => void) | undefined;
  readonly videoMenu?: ViewerVideoMenuModel | null | undefined;
}) {
  const save = useSavePiece(page, announce);
  const compose = useComposePiece(page, announce, onClose);
  const keep = useKeepPiece(page, language, announce);
  const inColumn = videoMenu !== undefined;
  return (
    <ViewerMenu
      label={videoMenu?.label ?? translate(language, 'feed.post.more_options')}
      onOpenChange={(open) => {
        if (open && page.imager !== undefined) preloadImager();
        onOverlayChange?.(open);
      }}
      busy={compose.busy || save.busy}
      {...(inColumn ? { placement: 'beside' as const, probe: { 'data-viewer-action': 'more' }, badge: videoMenu?.badge ?? null } : {})}
      items={[
        ...inMediaOrder<ViewerMenuItem>({
          imager: { key: 'imager', label: translate(language, MEDIA_ACTIONS.imager.labelKey), glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.imageSquare} size={GLYPH_SIZE.md} />, onSelect: page.imager },
          save: { key: 'save', label: translate(language, MEDIA_ACTIONS.save.labelKey), glyph: <Glyph name="downloadSimple" size={GLYPH_SIZE.md} />, onSelect: save.run },
          keep: { key: 'keep', label: keep.label, glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.lockSimple} size={GLYPH_SIZE.md} />, onSelect: keep.run },
          postIt: { key: 'compose', label: translate(language, MEDIA_ACTIONS.postIt.labelKey), glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.notePencil} size={GLYPH_SIZE.md} />, onSelect: compose.busy ? undefined : compose.run },
        }),
        ...(videoMenu?.items ?? []).map((item) => (item.group === undefined ? item : { ...item, row: true })),
      ]}
    />
  );
}

const rankedReactions = (): readonly string[] => topEmojis({ count: QUICK_REACTIONS.length, defaults: QUICK_REACTIONS });

function ActionRail({
  page,
  language,
  onClose,
  announce,
  hidden,
  folded,
  onOverlayChange,
  onMineChange,
}: {
  readonly page: MediaViewerPage;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  readonly announce: (key: NoticeKey) => void;
  readonly hidden: boolean;
  readonly folded: boolean;
  readonly onOverlayChange?: ((open: boolean) => void) | undefined;
  readonly onMineChange?: ((mine: readonly string[]) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const overlayChangeRef = useRef(onOverlayChange);
  overlayChangeRef.current = onOverlayChange;
  /* La traînée ouverte TIENT le chrome de l'hôte (#10629) — il ne s'efface pas sous elle. */
  useEffect(() => {
    if (!open) return undefined;
    overlayChangeRef.current?.(true);
    return () => overlayChangeRef.current?.(false);
  }, [open]);
  const [mine, setMineState] = useState<readonly string[]>(page.attachment.currentUserReactions ?? []);
  /* L'avance optimiste remonte à l'hôte : le badge du plateau la lit (#21530). */
  const setMine = (next: readonly string[]): void => {
    setMineState(next);
    onMineChange?.(next);
  };
  const [reactions, setReactions] = useState(rankedReactions);
  const reactButton = useRef<HTMLButtonElement | null>(null);
  const { offers } = page;

  const react = (emoji: string): void => {
    setOpen(false);
    recordEmojiUsage(emoji);
    /* Le choix retire la traînée — et le bouton choisi avec elle. Le focus
       revient à « Réagir », jamais au `<body>` : Échap fermerait sinon… rien. */
    reactButton.current?.focus();
    const before = mine;
    setMine(before.includes(emoji) ? before.filter((e) => e !== emoji) : [...before, emoji]);
    void performAttachmentReaction({
      queryClient: appQueryClient,
      conversationId: page.conversationId,
      messageId: page.messageId,
      attachmentId: page.attachment.id,
      emoji,
      mine: before,
    }).then((outcome) => {
      if (outcome === 'ok') return;
      setMine(before);
      announce(outcome === 'offline' ? 'media.viewer.offline' : outcome === 'limit' ? 'media.viewer.react_limit' : 'media.viewer.react_failed');
    });
  };

  const toggleTray = (): void => {
    if (!open) setReactions(rankedReactions());
    setOpen(!open);
  };

  const tray = useLayerPresence(open ? true : null);
  const compose = useComposePiece(page, announce, onClose);
  const save = useSavePiece(page, announce);
  const keep = useKeepPiece(page, language, announce);
  const { share } = page;
  const forwards = share?.intent === 'forward';
  const actions = inMediaOrder<ViewerAction>({
    react: {
      action: 'react',
      label: translate(language, MEDIA_ACTIONS.react.labelKey),
      glyph: <Glyph name="smiley" size={GLYPH_SIZE.lg} />,
      pressed: open,
      contour: mine.length > 0 ? 'var(--accent, var(--color-ios-brand))' : undefined,
      onPress: offers.react ? toggleTray : undefined,
      buttonRef: reactButton,
    },
    reply: {
      action: 'reply',
      label: translate(language, MEDIA_ACTIONS.reply.labelKey),
      glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.arrowUUpLeft} size={GLYPH_SIZE.lg} />,
      onPress: offers.reply ? page.onReply : undefined,
    },
    forward: {
      action: 'share',
      label: share === undefined ? '' : sendVerbOf(language, share),
      glyph: <GlyphSvg glyph={forwards ? THREAD_MENU_GLYPHS.arrowBendUpRight : FEED_GLYPHS.paperPlaneTilt} size={GLYPH_SIZE.lg} />,
      onPress: sendOf(page, keep),
    },
    /* LA BAGUETTE IMAGE LA PIÈCE (#16333) : le message et sa pièce, ou le média
       nu, en carte image. Repliée sur un plateau court, elle garde dans le
       menu « … » son icône d'image. */
    imager: {
      action: 'imager',
      label: translate(language, MEDIA_ACTIONS.imager.labelKey),
      glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.magicWand} size={GLYPH_SIZE.lg} />,
      onPress: folded ? undefined : page.imager,
    },
    save: {
      action: 'save',
      label: translate(language, MEDIA_ACTIONS.save.labelKey),
      glyph: <Glyph name="downloadSimple" size={GLYPH_SIZE.lg} />,
      busy: save.busy,
      onPress: folded ? undefined : save.run,
    },
    keep: {
      action: 'keep',
      label: keep.label,
      glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.lockSimple} size={GLYPH_SIZE.lg} />,
      onPress: folded ? undefined : keep.run,
    },
    postIt: {
      action: 'compose',
      label: translate(language, MEDIA_ACTIONS.postIt.labelKey),
      glyph: <GlyphSvg glyph={THREAD_MENU_GLYPHS.notePencil} size={GLYPH_SIZE.lg} />,
      busy: compose.busy,
      onPress: folded ? undefined : compose.run,
    },
  });

  return (
    <ViewerActionRail
      label={translate(language, 'media.viewer.react')}
      actions={actions}
      hidden={hidden}
      {...(tray.value !== null
        ? {
            anchored: {
              action: 'react',
              node: (
                <ViewerReactionTray
                  label={translate(language, 'media.viewer.react')}
                  reactions={reactions}
                  mine={mine}
                  labelOf={(emoji) => translate(language, 'media.viewer.react_with', { emoji })}
                  onPick={react}
                  leaving={tray.leaving}
                />
              ),
            },
          }
        : {})}
    />
  );
}

export default function ViewerMediaActions({
  slot,
  page,
  language,
  onClose,
  announce,
  hidden = false,
  folded = false,
  onOverlayChange,
  videoMenu,
  onMineChange,
}: {
  readonly slot: 'menu' | 'rail';
  readonly page: MediaViewerPage;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  /** La région vivante UNIQUE de la visionneuse — chaque issue s'y dit. */
  readonly announce: (key: NoticeKey) => void;
  readonly hidden?: boolean;
  /** Plateau court : le rail replie Créer, Imager et Enregistrer derrière le menu de la barre haute. */
  readonly folded?: boolean;
  /** Une ouverture (traînée d'émojis, menu « … ») : l'hôte garde son chrome à l'écran tant qu'elle vit. */
  readonly onOverlayChange?: (open: boolean) => void;
  /** Présent (même `null`, le temps que la page vidéo le remette) ⇒ le menu est le « ⋯ » UNIQUE de la colonne d'une vidéo : ses entrées d'abord, puis ce que le rail a replié. */
  readonly videoMenu?: ViewerVideoMenuModel | null;
  /** Les réactions du lecteur viennent de changer, en avance sur le serveur. */
  readonly onMineChange?: (mine: readonly string[]) => void;
}) {
  return slot === 'menu' ? (
    <FoldedMenu page={page} language={language} onClose={onClose} announce={announce} onOverlayChange={onOverlayChange} videoMenu={videoMenu} />
  ) : (
    <ActionRail page={page} language={language} onClose={onClose} announce={announce} hidden={hidden} folded={folded} onOverlayChange={onOverlayChange} onMineChange={onMineChange} />
  );
}
