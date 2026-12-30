import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent as ReactClipboardEvent, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';

import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import type { StickerDefinition, StickerOrigin } from '@meeshy/shared/types/sticker-definition';
import { stickerPackText } from '@meeshy/shared/types/sticker-pack';
import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';

import { GlyphSvg } from './glyph';
import { COMPOSER_GLYPHS } from './glyphs-composer';
import { SETTINGS_GLYPHS } from './glyphs-settings';
import { InfoHintButton, InfoHintText, useInfoHint } from './info-hint';
import { MeeshyButton } from './kit/meeshy-button';
import { MeeshyProgressRing } from './kit/meeshy-progress-ring';
import { Sheet } from './sheet';
import { FavoriteStar } from './sticker-favorite-star';
import type { PickedGif } from './composer-gif-panel';
import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { gifSource, type GifSource } from '@/lib/api/gif-source';
import { attachmentSrc } from '@/lib/api/media-url';
import { DEFAULT_INSTALLED_PACKS, INSTALLED_PACKS_QUERY_KEY, PACKS_STALE_TIME, loadInstalledPacks } from '@/lib/api/sticker-packs';
import {
  STICKERS_QUERY_KEY,
  STICKERS_STALE_TIME,
  deleteSticker,
  loadMyStickers,
  markStickerUsed,
  withStickerFirst,
} from '@/lib/api/stickers';
import { translate } from '@/lib/i18n-catalog';
import { translateStickerPacks } from '@/lib/i18n-sticker-packs-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { isMeeBuiltinPack } from '@/lib/mee/types';
import { appelNatifMethode, coqueCourante } from '@/lib/native-shell';
import { hasCatalogueFavorite, isFavorite, pinnedPackItems, readFavorites, toggleFavorite, writeFavorites } from '@/lib/stickers/favorites';
import type { StickerFavorite } from '@/lib/stickers/favorites';
import type { CatalogueFileDeps } from '@/lib/stickers/catalogue-file';
import { copiedStickerPick, type CopiedStickerPick } from '@/lib/stickers/copied-sticker';
import { stickerFileOf, stickerRefusalKey } from '@/lib/stickers/library-file';
import { imageFilesOf, readClipboardImages } from '@/lib/stickers/prepare';
import { useAwaitedStickerTemplates } from '@/lib/stickers/use-sticker-duos';
import { useStickerCreations } from '@/lib/stickers/use-sticker-creations';

/**
 * **« MES STICKERS »** (#7938) — la palette de la tuile « Sticker » du tiroir,
 * miroir de `composer.attach.sticker` (`UniversalComposerBar+Attachments.swift:295`).
 *
 * Trois façons d'en CRÉER, sans quitter la feuille :
 * - « Depuis une image » — un fichier de l'appareil (photo, capture, GIF) ;
 * - « Coller » — le presse-papier asynchrone, là où le navigateur le sert, et
 *   celui du système dans la coque Android (`MeeshyClipboard`, #8640) ;
 * - un collage (Ctrl+V / ⌘V) ou un dépôt sur la feuille — une image copiée
 *   depuis une page, un autre logiciel, une autre conversation.
 *
 * L'image est réduite ICI quand ça économise du réseau (`prepareStickerSource`),
 * puis la passerelle la normalise et la déduplique : recoller la même image
 * remonte le sticker existant en tête au lieu d'en créer un double.
 *
 * Toucher un sticker relit son image, le remonte en tête (le cache est écrit
 * au geste, le réseau confirme) et rend les deux à l'hôte, qui l'envoie. Une
 * image qui ne se relit pas est DITE ici, et rien ne part.
 */
const MeeStickerPanel = lazy(() => import('./composer-mee-stickers').then((m) => ({ default: m.MeeStickerPanel })));
const PackStickerPanel = lazy(() => import('./composer-pack-stickers').then((m) => ({ default: m.PackStickerPanel })));
const CatalogueStickerPanel = lazy(() => import('./composer-catalogue-stickers').then((m) => ({ default: m.CatalogueStickerPanel })));
const StickerShop = lazy(() => import('./composer-sticker-shop').then((m) => ({ default: m.StickerShop })));
const GifPanel = lazy(() => import('./composer-gif-panel').then((m) => ({ default: m.GifPanel })));

/**
 * Les onglets de la feuille (directive porteur 2026-10-02, #9068, #9069,
 * #9070, #9141) : « Favoris » rassemble ce qu'on a épinglé ; puis UN onglet
 * par pack INSTALLÉ — Mee, Meo, Mee & Meo et ceux des tiers, dans l'ordre où
 * le serveur les sert ; « Personnalisés » porte la bibliothèque ; « Boutique »
 * installe, retire et propose des packs. Un pack retiré disparaît des onglets,
 * jamais de la conversation : ses stickers déjà envoyés restent lisibles.
 *
 * ÉPINGLER : l'appui long d'iOS, ici l'évènement `contextmenu` — le navigateur
 * le lève au clic droit, à l'appui long tactile (coque Android comprise) et à
 * la touche Menu ou Maj+F10 du clavier. Le geste bascule : épingle, ou retire.
 * Tout sticker s'épingle (#22968) — « Mes stickers », Mee et Meo, catalogue,
 * packs des tiers — et « Favoris » le rejoue comme son propre onglet.
 *
 * Les libellés des packs (`stickerPacks.*`) arrivent AVEC la feuille
 * (`composer.tsx`), jamais au démarrage.
 *
 * Un onglet de pack porte le SLUG du pack ; `favorites`, `mine` et `shop` sont
 * des slugs réservés (`isReservedStickerPackSlug`) — aucun pack ne les prend.
 */
type StickerTab = 'favorites' | 'mine' | 'shop' | typeof CATALOGUE_TAB | typeof GIF_TAB | (string & {});

/**
 * Le catalogue complet (#22809) — son onglet porte un deux-points, qu'aucun
 * slug de pack ne peut contenir (`PACK_SLUG_PATTERN`) : aucune collision
 * possible avec un pack de tiers. Il s'ouvre en premier quand un message est
 * en cours d'écriture, parce que c'est lui qui propose les stickers du texte.
 */
const CATALOGUE_TAB = 'meeshy:catalogue';
/**
 * La puce « GIF » (#23058, décision du porteur du 2026-12-09) : le GIF n'a ni
 * tuile ni feuille à lui, il vit ici, après « Personnalisés » et avant la
 * boutique, comme sur iOS. Elle n'existe que si l'hôte sait envoyer un GIF
 * (`onPickGif`, loi 4) et si la passerelle sert KLIPY au web (#26642) ; son id porte un deux-points, comme le catalogue.
 */
const GIF_TAB = 'meeshy:gif';
const NO_TEMPLATES: readonly string[] = [];

const tabsOf = (packs: readonly StickerPackDetail[], gifs: boolean): readonly StickerTab[] => [
  'favorites',
  CATALOGUE_TAB,
  ...packs.map((pack) => pack.slug),
  'mine',
  ...(gifs ? [GIF_TAB] : []),
  'shop',
];

/** Sans verdict encore, pas de puce : elle paraît une fois servie, jamais l'inverse. */
function useGifsOffered(gifs: GifSource, wanted: boolean): boolean {
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    void gifs.offered().then((served) => live && setOffered(served));
    return () => {
      live = false;
    };
  }, [gifs, wanted]);
  return wanted && offered;
}

/** Ce que la feuille rend à l'hôte : l'image à joindre et le descripteur du champ `sticker`. */
export type PickedSticker = { readonly file: File; readonly sticker: MessageSticker };

const MEE_FALLBACK = <p className="py-6 text-center text-caption" style={{ color: 'var(--color-ios-ink-3)' }}>…</p>;

/** La teinte des actions de la bibliothèque : celle de la tuile Stickers du composeur. */
const STICKER_TINT = 'var(--ios-tile-sticker)';

export function ComposerStickerSheet({
  draft = '',
  onPick,
  onPickGif,
  gifs = gifSource,
  onClose,
  fileDeps,
}: {
  /** TÉMOIN : la relecture et le dessin d'un sticker du catalogue (#22809). */
  readonly fileDeps?: CatalogueFileDeps;
  /** Le texte en cours dans le composeur (#22809) : le catalogue en propose les stickers. */
  readonly draft?: string;
  /** Le sticker CHOISI et son image — l'hôte l'envoie tel quel. */
  readonly onPick: (picked: PickedSticker) => void;
  /** Le GIF CHOISI dans la puce « GIF » (#23058) — ABSENT ⇒ PAS DE PUCE (loi 4). */
  readonly onPickGif?: (picked: PickedGif) => void;
  /** TÉMOIN : d'où viennent les GIF ; un service non servi au web retire la puce (#26642). */
  readonly gifs?: GifSource;
  readonly onClose: () => void;
}) {
  const language = currentInterfaceLanguage();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [managing, setManaging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const awaited = useAwaitedStickerTemplates();
  const [chosenTab, setTab] = useState<StickerTab>(() => (draft.trim() === '' && awaited === null ? 'mine' : CATALOGUE_TAB));
  const [favorites, setFavorites] = useState<readonly StickerFavorite[]>(() => readFavorites());
  const [favoriteNotice, setFavoriteNotice] = useState('');
  const pasteHintState = useInfoHint();
  const pasteHint = { text: translate(language, 'composer.sticker.pasteHint'), label: translate(language, 'composer.sticker.pasteHint.question'), glyph: SETTINGS_GLYPHS.info };

  const toggle = (entry: StickerFavorite) => {
    const next = toggleFavorite(favorites, entry);
    writeFavorites(next);
    setFavorites(next);
    setFavoriteNotice(translate(language, isFavorite(next, entry) ? 'composer.sticker.favorites.pinned' : 'composer.sticker.favorites.unpinned'));
  };

  const library = useQuery({
    queryKey: STICKERS_QUERY_KEY,
    queryFn: async ({ signal }) => unwrap(await loadMyStickers({ ...apiDeps, signal })),
    staleTime: STICKERS_STALE_TIME,
  });
  const stickers = library.data ?? [];

  const installed = useQuery({
    queryKey: INSTALLED_PACKS_QUERY_KEY,
    queryFn: async ({ signal }) => unwrap(await loadInstalledPacks({ ...apiDeps, signal })),
    staleTime: PACKS_STALE_TIME,
    placeholderData: DEFAULT_INSTALLED_PACKS,
  });
  const packs = installed.data ?? DEFAULT_INSTALLED_PACKS;
  const gifsOffered = useGifsOffered(gifs, onPickGif !== undefined);
  const tabs = tabsOf(packs, gifsOffered);
  const tab = tabs.includes(chosenTab) ? chosenTab : 'mine';
  const pack = packs.find((candidate) => candidate.slug === tab);
  /* Les packs des tiers qui ont un sticker épinglé ; ceux de Mee et Meo passent par leurs favoris `mee`. */
  const pinnedPacks = packs.filter((candidate) => !isMeeBuiltinPack(candidate.slug) && pinnedPackItems(candidate, favorites).length > 0);

  /* UNE CATÉGORIE CHOISIE SE MONTRE DEPUIS SON DÉBUT (#25387) — jamais à la hauteur où l'on avait laissé la précédente. */
  useEffect(() => {
    if (scroller.current !== null) scroller.current.scrollTop = 0;
  }, [tab]);

  const writeLibrary = (update: (list: readonly StickerDefinition[]) => readonly StickerDefinition[]) =>
    queryClient.setQueryData<readonly StickerDefinition[]>(STICKERS_QUERY_KEY, (list) => update(list ?? []));

  const { creations, add } = useStickerCreations({
    onCreated: (created) => void writeLibrary((list) => withStickerFirst(list, created)),
    onRefused: (code) => setNotice((current) => current ?? translate(language, stickerRefusalKey(code))),
  });
  const create = async (sources: readonly Blob[], origin: StickerOrigin) => {
    if (sources.length === 0) return;
    setNotice(null);
    await add(sources, origin);
  };

  /** Un sticker COPIÉ (#22809) — le lien `meeshy-sticker:` refait l'image et repart avec son gabarit (`copiedStickerPick`). */
  const sendCopied = async (pending: Promise<CopiedStickerPick | null>): Promise<void> => {
    setBusy(true);
    const picked = await pending;
    setBusy(false);
    if (picked === null) {
      setNotice(translateStickerPacks(language, 'stickerPacks.catalogue.linkUnavailable'));
      return;
    }
    onPick(picked);
  };

  const pasteFromClipboard = async () => {
    const copiedText = typeof navigator.clipboard?.readText === 'function' ? await navigator.clipboard.readText().catch(() => '') : '';
    const copied = copiedStickerPick(copiedText, { fileDeps, language });
    if (copied !== null) {
      await sendCopied(copied);
      return;
    }
    const images = await readClipboardImages(navigator.clipboard, appelNatifMethode(coqueCourante(), 'MeeshyClipboard', 'readImage'));
    if (images.length === 0) {
      setNotice(translate(language, 'composer.sticker.nothingToPaste'));
      return;
    }
    await create(images, 'paste');
  };

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const copied = copiedStickerPick(event.clipboardData.getData('text/plain'), { fileDeps, language });
    if (copied !== null) {
      event.preventDefault();
      void sendCopied(copied);
      return;
    }
    const images = imageFilesOf(event.clipboardData);
    if (images.length === 0) return;
    event.preventDefault();
    void create(images, 'paste');
  };

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    const images = imageFilesOf(event.dataTransfer);
    if (images.length === 0) return;
    event.preventDefault();
    void create(images, 'upload');
  };

  const pick = async (sticker: StickerDefinition) => {
    if (busy) return;
    setBusy(true);
    const file = await stickerFileOf(sticker);
    setBusy(false);
    if (file === null) {
      setNotice(translate(language, 'composer.sticker.unavailable'));
      return;
    }
    writeLibrary((list) => withStickerFirst(list, sticker));
    void markStickerUsed(apiDeps, sticker.id);
    onPick({ file, sticker: { stickerId: sticker.id } });
  };

  const remove = (sticker: StickerDefinition) => {
    const before = queryClient.getQueryData<readonly StickerDefinition[]>(STICKERS_QUERY_KEY);
    writeLibrary((list) => list.filter((s) => s.id !== sticker.id));
    void deleteSticker(apiDeps, sticker.id).then((result) => {
      if (result.ok) return;
      queryClient.setQueryData(STICKERS_QUERY_KEY, before);
      setNotice(translate(language, 'composer.sticker.error.failed'));
    });
  };

  return (
    <Sheet title={translate(language, 'composer.sticker.title')} bodyAs="div" onClose={onClose}>
      <StickerTabBar tabs={tabs} tab={tab} packs={packs} onSelect={setTab} language={language} />
      <p className="sr-only" role="status" aria-live="polite">
        {favoriteNotice}
      </p>
      {/* ON DÉFILE DANS LA VUE (#25387) : la feuille rend un corps `div` sans défilement, c'est ce conteneur qui défile,
          sous la rangée des puces qui reste en place. */}
      <div ref={scroller} data-sticker-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        {tab === CATALOGUE_TAB ? (
          <div className="px-4 pb-4">
            <Suspense fallback={MEE_FALLBACK}>
              <CatalogueStickerPanel
                language={language}
                draft={draft}
                onPick={onPick}
                completing={awaited?.templateIds ?? NO_TEMPLATES}
                favorites={favorites}
                onToggleFavorite={toggle}
                {...(fileDeps === undefined ? {} : { fileDeps })}
              />
            </Suspense>
          </div>
        ) : tab === 'favorites' ? (
          <div data-sticker-favorites className="flex flex-col gap-3 px-4 pb-4">
            {favoriteLibrary(favorites, stickers).length === 0 && !favorites.some((entry) => entry.kind === 'mee') && !hasCatalogueFavorite(favorites) && pinnedPacks.length === 0 ? (
              <p data-sticker-favorites-empty className="py-6 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
                {translate(language, 'composer.sticker.favorites.empty')}
              </p>
            ) : (
              <>
                <ul className="grid grid-cols-4 gap-2">
                  {favoriteLibrary(favorites, stickers).map((sticker) => (
                    <LibraryCell
                      key={sticker.id}
                      sticker={sticker}
                      managing={false}
                      favorite
                      language={language}
                      onPick={() => void pick(sticker)}
                      onToggleFavorite={() => toggle({ kind: 'library', value: sticker.id })}
                    />
                  ))}
                </ul>
                <Suspense fallback={MEE_FALLBACK}>
                  <MeeStickerPanel mode="favorites" language={language} onPick={onPick} favorites={favorites} onToggleFavorite={toggle} />
                  {hasCatalogueFavorite(favorites) ? (
                    <CatalogueStickerPanel
                      mode="favorites"
                      language={language}
                      onPick={onPick}
                      favorites={favorites}
                      onToggleFavorite={toggle}
                      {...(fileDeps === undefined ? {} : { fileDeps })}
                    />
                  ) : null}
                  {pinnedPacks.map((candidate) => (
                    <PackStickerPanel key={candidate.slug} mode="favorites" pack={candidate} language={language} onPick={onPick} favorites={favorites} onToggleFavorite={toggle} />
                  ))}
                </Suspense>
              </>
            )}
          </div>
        ) : pack !== undefined ? (
          <div className="px-4 pb-4">
            <Suspense fallback={MEE_FALLBACK}>
              {isMeeBuiltinPack(pack.slug) ? (
                <MeeStickerPanel key={pack.slug} mode={pack.slug} language={language} onPick={onPick} favorites={favorites} onToggleFavorite={toggle} />
              ) : (
                <PackStickerPanel key={pack.slug} pack={pack} language={language} onPick={onPick} favorites={favorites} onToggleFavorite={toggle} />
              )}
            </Suspense>
          </div>
        ) : tab === GIF_TAB && onPickGif !== undefined ? (
          <Suspense fallback={MEE_FALLBACK}>
            <GifPanel onPick={onPickGif} load={gifs.page} reportShare={gifs.reportShare} />
          </Suspense>
        ) : tab === 'shop' ? (
          <div className="px-4 pb-4">
            {/* UNE SEULE BOUTIQUE (#26352) : le catalogue Meeshy complet se lit ici, aucun lien ne renvoie vers une seconde. */}
            <Suspense fallback={MEE_FALLBACK}>
              <StickerShop language={language} />
            </Suspense>
          </div>
        ) : (
          <div
            data-sticker-library
            tabIndex={-1}
            onPaste={onPaste}
            onDragOver={(event) => event.preventDefault()}
            onDrop={onDrop}
            className="flex flex-col gap-3 px-4 pb-4"
          >
            <div className="flex flex-wrap gap-2">
              <MeeshyButton
                title={translate(language, 'composer.sticker.fromImage')}
                glyph={<GlyphSvg glyph={COMPOSER_GLYPHS.imageSquare} size={16} />}
                kind="tinted"
                size={44}
                tint={STICKER_TINT}
                disabled={busy}
                onPress={() => fileInput.current?.click()}
                data={{ 'data-sticker-create': '' }}
              />
              <MeeshyButton
                title={translate(language, 'composer.sticker.paste')}
                glyph={<GlyphSvg glyph={COMPOSER_GLYPHS.clipboardText} size={16} />}
                kind="tinted"
                size={44}
                tint={STICKER_TINT}
                disabled={busy}
                onPress={() => void pasteFromClipboard()}
                data={{ 'data-sticker-paste': '' }}
              />
              <InfoHintButton hint={pasteHint} state={pasteHintState} />
              {stickers.length > 0 ? (
                <MeeshyButton
                  title={translate(language, managing ? 'composer.sticker.done' : 'composer.sticker.manage')}
                  kind="tinted"
                  size={44}
                  tint={STICKER_TINT}
                  toggled={managing}
                  onPress={() => setManaging((on) => !on)}
                  data={{ 'data-sticker-manage': '' }}
                />
              ) : null}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                aria-label={translate(language, 'composer.sticker.fromImage')}
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = '';
                  void create(files, 'upload');
                }}
              />
            </div>

            <p className="text-caption" style={{ color: notice === null ? 'var(--color-ios-ink-3)' : 'var(--ios-error)' }} role="status" aria-live="polite">
              {notice ?? (busy || creations.length > 0 ? translate(language, 'composer.sticker.creating') : '')}
            </p>
            <InfoHintText hint={pasteHint} state={pasteHintState} />

            {library.isSuccess && stickers.length === 0 && creations.length === 0 ? (
              <p data-sticker-empty className="py-6 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
                {translate(language, 'composer.sticker.empty')}
              </p>
            ) : (
              <ul className="grid grid-cols-4 gap-2" aria-busy={library.isPending || creations.length > 0}>
                {creations.map((creation) => (
                  <CreatingCell key={`creating-${creation.id}`} url={creation.url} progress={creation.progress} />
                ))}
                {stickers.map((sticker) => (
                  <LibraryCell
                    key={sticker.id}
                    sticker={sticker}
                    managing={managing}
                    favorite={isFavorite(favorites, { kind: 'library', value: sticker.id })}
                    language={language}
                    onPick={() => (managing ? remove(sticker) : void pick(sticker))}
                    onToggleFavorite={() => toggle({ kind: 'library', value: sticker.id })}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** Un pack porte son nom dans la langue de l'interface (`stickerPackText`, #10189) ; les onglets fixes se traduisent. */
const tabLabel = (tab: StickerTab, packs: readonly StickerPackDetail[], language: ReturnType<typeof currentInterfaceLanguage>): string => {
  if (tab === 'favorites') return translate(language, 'composer.sticker.tab.favorites');
  if (tab === 'mine') return translate(language, 'composer.sticker.tab.custom');
  if (tab === 'shop') return translateStickerPacks(language, 'stickerPacks.tab.shop');
  if (tab === CATALOGUE_TAB) return translateStickerPacks(language, 'stickerPacks.catalogue.tab');
  if (tab === GIF_TAB) return translate(language, 'composer.gif.title');
  const pack = packs.find((candidate) => candidate.slug === tab);
  return pack === undefined ? tab : stickerPackText(pack, language).name;
};

/** Les stickers de « Mes stickers » épinglés, dans l'ordre des favoris ; un sticker effacé est ignoré, jamais purgé. */
const favoriteLibrary = (favorites: readonly StickerFavorite[], stickers: readonly StickerDefinition[]): readonly StickerDefinition[] =>
  favorites.flatMap((entry) => {
    const found = entry.kind === 'library' ? stickers.find((sticker) => sticker.id === entry.value) : undefined;
    return found === undefined ? [] : [found];
  });

/** La case d'une image qui devient un sticker (#26812) — l'image choisie sous un cercle, à la place que prendra son sticker. */
function CreatingCell({ url, progress }: { readonly url: string; readonly progress: number | null }) {
  const [unreadable, setUnreadable] = useState(false);
  return (
    <li data-sticker-creating="" className="relative grid aspect-square place-items-center rounded-xl p-1" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      {unreadable ? null : <img src={url} alt="" decoding="async" className="h-full w-full object-contain" onError={() => setUnreadable(true)} />}
      <span className="absolute inset-0 grid place-items-center">
        <MeeshyProgressRing progress={progress} label={null} diameter={40} tone="deep" scrim />
      </span>
    </li>
  );
}

/** Une case de « Mes stickers » — toucher la choisit (ou la retire en gestion), l'appui long l'épingle. */
function LibraryCell({
  sticker,
  managing,
  favorite,
  language,
  onPick,
  onToggleFavorite,
}: {
  readonly sticker: StickerDefinition;
  readonly managing: boolean;
  readonly favorite: boolean;
  readonly language: ReturnType<typeof currentInterfaceLanguage>;
  readonly onPick: () => void;
  readonly onToggleFavorite: () => void;
}) {
  return (
    <li className="relative">
      <button
        type="button"
        data-sticker={sticker.id}
        data-favorite={favorite ? 'true' : undefined}
        aria-label={managing ? translate(language, 'composer.sticker.remove') : (sticker.name ?? translate(language, 'composer.sticker.item'))}
        className="block aspect-square w-full rounded-xl p-1"
        style={{ backgroundColor: 'var(--color-ios-card)' }}
        onClick={onPick}
        onContextMenu={(event) => {
          event.preventDefault();
          onToggleFavorite();
        }}
      >
        <img
          src={attachmentSrc(sticker.fileUrl)}
          alt=""
          width={sticker.width}
          height={sticker.height}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain"
        />
      </button>
      {favorite && !managing ? <FavoriteStar /> : null}
      {managing ? (
        <span
          aria-hidden
          className="pointer-events-none absolute right-0 top-0 grid h-6 w-6 place-items-center rounded-full"
          style={{ backgroundColor: 'var(--color-error)', color: 'var(--color-ios-on-brand)' }}
        >
          <GlyphSvg glyph={COMPOSER_GLYPHS.x} size={14} />
        </span>
      ) : null}
    </li>
  );
}

/** Les onglets — une liste d'onglets au clavier (flèches, Début, Fin), un seul arrêt de tabulation, cibles de 44 px. */
function StickerTabBar({
  tabs,
  tab,
  packs,
  onSelect,
  language,
}: {
  readonly tabs: readonly StickerTab[];
  readonly tab: StickerTab;
  readonly packs: readonly StickerPackDetail[];
  readonly onSelect: (tab: StickerTab) => void;
  readonly language: ReturnType<typeof currentInterfaceLanguage>;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = tabs.indexOf(tab);
  /* LA PUCE CHOISIE RESTE EN VUE (#25387) — au toucher, au clavier et à l'ouverture, même au bout de la rangée. */
  useEffect(() => {
    refs.current[selectedIndex]?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [selectedIndex, tabs.length]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const current = tabs.indexOf(tab);
    const rtl = document.documentElement.dir === 'rtl';
    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, Home: -current, End: tabs.length - 1 - current }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (current + step + tabs.length) % tabs.length;
    const target = tabs[next];
    if (target === undefined) return;
    onSelect(target);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={translate(language, 'composer.sticker.tabs')} onKeyDown={onKeyDown} className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-3">
      {tabs.map((candidate, index) => {
        const selected = candidate === tab;
        return (
          <button
            key={candidate}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            data-sticker-tab={candidate}
            onClick={() => onSelect(candidate)}
            className="shrink-0 rounded-chip px-4 text-body font-semibold"
            style={{
              minHeight: 44,
              color: selected ? 'var(--color-ios-on-brand)' : 'var(--color-ios-ink)',
              backgroundColor: selected ? 'var(--accent)' : 'var(--color-ios-card)',
            }}
          >
            {tabLabel(candidate, packs, language)}
          </button>
        );
      })}
    </div>
  );
}
