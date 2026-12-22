import { useEffect, useMemo, useState } from 'react';

import { STICKER_MOODS, stickerCatalogueAssetPath, type StickerCatalogueEntry, type StickerMood } from '@meeshy/shared/types/sticker-catalogue';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { searchStickers, suggestStickers, type StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import { translateStickerPacks } from '@/lib/i18n-sticker-packs-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { meeStickerOfTemplate } from '@/lib/mee/catalog';
import { renderMeeSticker } from '@/lib/mee/render';
import {
  CATALOGUE_PACKS,
  DEFAULT_CATALOGUE_PACK,
  catalogueEntryOfTemplate,
  catalogueLanguageOf,
  catalogueMessageSticker,
  catalogueTemplateIdOf,
  richerStickerIndex,
  stickerCatalogue,
  type StickerCatalogueLoad,
} from '@/lib/stickers/catalogue';
import { stickerFileOfTemplate, type CatalogueFileDeps } from '@/lib/stickers/catalogue-file';
import { favoriteOfTemplate, isFavorite, type StickerFavorite } from '@/lib/stickers/favorites';

import { FavoriteStar } from './sticker-favorite-star';

/**
 * **L'ONGLET « MEESHY » — LE CATALOGUE COMPLET** (#22809). Plus de deux mille
 * stickers de toutes les séries du projet, trouvés par leur SENS :
 * - le message en cours d'écriture propose ses stickers (« Pour votre
 *   message »), par mot, dernier mot et humeur, dans la langue du lecteur ;
 * - le champ cherche dans les sept langues, chaque mot tapé étant un préfixe
 *   (la langue du lecteur sert tout de suite, les autres rejoignent l'index
 *   dès qu'elles sont lues, #22968) ;
 * - les puces rangent par série puis par humeur.
 *
 * Toucher un sticker dessine son image fixe (le repli des clients qui ne le
 * connaissent pas encore) et rend à l'hôte le descripteur `cat.<id>` — ou
 * `mee.<id>` pour un Mee, que tous les clients redessinent déjà.
 *
 * L'appui long (ou clic droit) l'épingle aux favoris (#22968) ; en mode
 * `favorites`, le panneau ne montre que les stickers du catalogue épinglés,
 * dans l'ordre des favoris — sans champ ni puces.
 */

export type CataloguePicked = { readonly file: File; readonly sticker: MessageSticker };

export type CataloguePanelMode = 'browse' | 'favorites';

const PAGE = 48;
const NO_FAVORITES: readonly StickerFavorite[] = [];
const NONE_COMPLETING: readonly string[] = [];
const ALL = 'all' as const;

type Filter = { readonly pack: string; readonly mood: StickerMood | typeof ALL };

const MOOD_CHIPS: readonly Filter['mood'][] = [ALL, ...STICKER_MOODS];

const CHIP_PRESS = 'shrink-0 rounded-chip px-3 text-caption font-semibold active:opacity-80';
const chipStyle = (selected: boolean) => ({
  minHeight: 36,
  color: selected ? 'var(--color-ios-on-brand)' : 'var(--color-ios-ink)',
  backgroundColor: selected ? 'var(--accent)' : 'var(--color-ios-card)',
});

export function CatalogueStickerPanel({
  language,
  draft = '',
  onPick,
  loadIndex = stickerCatalogue,
  fileDeps,
  completing = NONE_COMPLETING,
  mode = 'browse',
  favorites = NO_FAVORITES,
  onToggleFavorite,
}: {
  /** `favorites` : les seuls stickers du catalogue épinglés (l'onglet « Favoris » de la feuille). */
  readonly mode?: CataloguePanelMode;
  /** Les favoris de la feuille : une case épinglée porte son étoile. */
  readonly favorites?: readonly StickerFavorite[];
  /** L'appui long (ou clic droit) épingle ou retire ; absent, rien ne s'épingle. */
  readonly onToggleFavorite?: (entry: StickerFavorite) => void;
  readonly language: InterfaceLanguage;
  /** Le texte en cours dans le composeur : il appelle ses stickers. */
  readonly draft?: string;
  /** Les stickers qui complètent une moitié laissée ouverte dans le fil (#22853) : proposés AVANT tout le reste. */
  readonly completing?: readonly string[];
  readonly onPick: (picked: CataloguePicked) => void;
  readonly loadIndex?: StickerCatalogueLoad;
  readonly fileDeps?: CatalogueFileDeps;
}) {
  const [index, setIndex] = useState<StickerSearchIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>({ pack: DEFAULT_CATALOGUE_PACK, mood: ALL });
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const t = (key: Parameters<typeof translateStickerPacks>[1]) => translateStickerPacks(language, key as never);

  useEffect(() => {
    let live = true;
    setFailed(false);
    const keep = (loaded: StickerSearchIndex) => live && setIndex((current) => richerStickerIndex(current, loaded));
    /* Les favoris ne cherchent rien : la première vague leur suffit. */
    loadIndex(language, mode === 'browse' ? keep : undefined).then(keep, () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [language, loadIndex, attempt, mode]);

  const doc = index?.docs.find((candidate) => candidate.lang === catalogueLanguageOf(language)) ?? index?.docs[0];
  const titleOf = (entry: StickerCatalogueEntry): string => doc?.titles[entry.id] ?? entry.t;

  const halves = useMemo(
    (): readonly StickerCatalogueEntry[] =>
      index === null ? [] : completing.flatMap((templateId) => {
        const entry = catalogueEntryOfTemplate(index, templateId);
        return entry === undefined ? [] : [entry];
      }),
    [index, completing],
  );
  const suggested = useMemo(() => (index === null || draft.trim() === '' ? [] : suggestStickers(index, draft, { limit: 8 })), [index, draft]);
  const listed = useMemo((): readonly StickerCatalogueEntry[] => {
    if (index === null) return [];
    if (query.trim() !== '') return searchStickers(index, query, { limit: 240 }).map((match) => match.entry);
    return index.entries.filter((entry) => (filter.pack === ALL || entry.f === filter.pack) && (filter.mood === ALL || entry.m === filter.mood));
  }, [index, query, filter]);

  const pick = async (entry: StickerCatalogueEntry) => {
    if (busy) return;
    setBusy(true);
    setUnavailable(false);
    const sticker = catalogueMessageSticker(entry);
    const file = await stickerFileOfTemplate(sticker, { ...fileDeps, languages: [language] });
    setBusy(false);
    if (file === null) {
      setUnavailable(true);
      return;
    }
    onPick({ file, sticker });
  };

  /* LA PUCE CHOISIE RESTE EN VUE (#25387) : touchée au bord de sa rangée, elle y entre entière. */
  const choose = (next: Partial<Filter>, chip: HTMLElement) => {
    setFilter((current) => ({ ...current, ...next }));
    setShown(PAGE);
    chip.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  };

  if (failed) {
    return (
      <div data-catalogue-error className="flex flex-col items-center gap-2 py-6">
        <p className="text-body" style={{ color: 'var(--color-ios-ink-2)' }} role="status">
          {t('stickerPacks.catalogue.error')}
        </p>
        <button type="button" className="min-h-11 px-4 text-body active:opacity-80" style={{ color: 'var(--accent)' }} onClick={() => setAttempt((n) => n + 1)}>
          {t('stickerPacks.catalogue.retry')}
        </button>
      </div>
    );
  }
  if (index === null) {
    return (
      <p data-catalogue-loading className="py-6 text-center text-caption" role="status" style={{ color: 'var(--color-ios-ink-3)' }}>
        {t('stickerPacks.catalogue.loading')}
      </p>
    );
  }

  const grid = (entries: readonly StickerCatalogueEntry[], uid: string) => (
    <ul className="grid grid-cols-4 gap-2">
      {entries.map((entry) => {
        const favorite = favoriteOfTemplate(catalogueTemplateIdOf(entry));
        return (
          <CatalogueCell
            key={`${uid}-${entry.id}`}
            language={language}
            entry={entry}
            title={titleOf(entry)}
            moodLabel={doc?.moods[entry.m]?.label ?? entry.m}
            uid={uid}
            busy={busy}
            onPick={() => void pick(entry)}
            favorite={onToggleFavorite !== undefined && isFavorite(favorites, favorite)}
            {...(onToggleFavorite === undefined ? {} : { onToggleFavorite: () => onToggleFavorite(favorite) })}
          />
        );
      })}
    </ul>
  );

  const status = (
    <p className="text-caption" role="status" aria-live="polite" style={{ color: unavailable ? 'var(--ios-error)' : 'var(--color-ios-ink-3)' }}>
      {unavailable ? t('stickerPacks.catalogue.unavailable') : ''}
    </p>
  );

  if (mode === 'favorites') {
    const pinned = favorites.flatMap((entry) => {
      const found = entry.kind === 'template' ? catalogueEntryOfTemplate(index, entry.value) : undefined;
      return found === undefined ? [] : [found];
    });
    return (
      <div data-catalogue-favorites className="flex flex-col gap-2">
        {status}
        {grid(pinned, 'favorite')}
      </div>
    );
  }

  return (
    <div data-catalogue-panel className="flex flex-col gap-3">
      <input
        type="search"
        data-catalogue-search
        value={query}
        maxLength={80}
        aria-label={t('stickerPacks.catalogue.search')}
        placeholder={t('stickerPacks.catalogue.search')}
        onInput={(event) => {
          setQuery(event.currentTarget.value);
          setShown(PAGE);
        }}
        className="min-h-11 rounded-xl px-3 text-body"
        style={{ backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)' }}
      />
      {status}

      {halves.length > 0 && query.trim() === '' ? (
        <section data-catalogue-completing className="flex flex-col gap-2">
          <h3 className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {t('stickerPacks.catalogue.complete')}
          </h3>
          {grid(halves, 'complete')}
        </section>
      ) : null}

      {suggested.length > 0 && query.trim() === '' ? (
        <section data-catalogue-suggested className="flex flex-col gap-2">
          <h3 className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {t('stickerPacks.catalogue.suggested')}
          </h3>
          {grid(
            suggested.map((match) => match.entry),
            'suggest',
          )}
        </section>
      ) : null}

      {query.trim() === '' ? (
        <>
          <div role="group" aria-label={t('stickerPacks.catalogue.packs')} className="flex gap-2 overflow-x-auto">
            {[ALL, ...CATALOGUE_PACKS.map((pack) => pack.slug)].map((slug) => {
              const stage = CATALOGUE_PACKS.find((pack) => pack.slug === slug)?.stage;
              const name = slug === ALL ? t('stickerPacks.catalogue.all') : (doc?.packs[slug]?.name ?? slug);
              const label = stage === 'apercu' ? `${name} · ${t('stickerPacks.catalogue.stage.apercu')}` : stage === 'archive' ? `${name} · ${t('stickerPacks.catalogue.stage.archive')}` : name;
              return (
                <button key={slug} type="button" data-catalogue-pack={slug} aria-pressed={filter.pack === slug} className={CHIP_PRESS} style={chipStyle(filter.pack === slug)} onClick={(event) => choose({ pack: slug }, event.currentTarget)}>
                  {label}
                </button>
              );
            })}
          </div>
          <div role="group" aria-label={t('stickerPacks.catalogue.moods')} className="flex gap-2 overflow-x-auto">
            {MOOD_CHIPS.map((mood) => (
              <button
                key={mood}
                type="button"
                data-catalogue-mood={mood}
                aria-pressed={filter.mood === mood}
                className={CHIP_PRESS}
                style={chipStyle(filter.mood === mood)}
                onClick={(event) => choose({ mood }, event.currentTarget)}
              >
                {mood === ALL ? t('stickerPacks.catalogue.allMoods') : (doc?.moods[mood]?.label ?? mood)}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {listed.length === 0 ? (
        <p data-catalogue-empty className="py-6 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
          {t('stickerPacks.catalogue.noResult')}
        </p>
      ) : (
        grid(listed.slice(0, shown), 'list')
      )}
      {listed.length > shown ? (
        <button type="button" data-catalogue-more className="min-h-11 rounded-full px-4 text-body active:opacity-80" style={{ color: 'var(--accent)' }} onClick={() => setShown((n) => n + PAGE)}>
          {t('stickerPacks.catalogue.more')}
        </button>
      ) : null}
    </div>
  );
}

function CatalogueCell({
  language,
  entry,
  title,
  moodLabel,
  uid,
  busy,
  onPick,
  favorite,
  onToggleFavorite,
}: {
  readonly language: string;
  readonly entry: StickerCatalogueEntry;
  readonly title: string;
  readonly moodLabel: string;
  readonly uid: string;
  readonly busy: boolean;
  readonly onPick: () => void;
  readonly favorite: boolean;
  readonly onToggleFavorite?: () => void;
}) {
  const asset = stickerCatalogueAssetPath(entry, [language]);
  const mee = asset === null ? meeStickerOfTemplate(catalogueMessageSticker(entry).templateId) : undefined;
  return (
    <li className="relative" style={{ contentVisibility: 'auto', containIntrinsicSize: '80px 80px' }}>
      <button
        type="button"
        data-catalogue-sticker={entry.id}
        data-mood={entry.m}
        data-favorite={favorite ? 'true' : undefined}
        aria-label={`${title} · ${moodLabel}`}
        title={`${title} · ${moodLabel}`}
        disabled={busy}
        onClick={onPick}
        onContextMenu={
          onToggleFavorite === undefined
            ? undefined
            : (event) => {
                event.preventDefault();
                onToggleFavorite();
              }
        }
        className="block aspect-square w-full rounded-xl p-1 active:scale-95"
        style={{ backgroundColor: 'var(--color-ios-card)' }}
      >
        {asset !== null ? (
          <img src={asset} alt="" width={80} height={80} loading="lazy" decoding="async" className="h-full w-full object-contain" />
        ) : mee !== undefined ? (
          <span aria-hidden className="block h-full w-full" dangerouslySetInnerHTML={{ __html: renderMeeSticker(mee, { uid: `cat-${uid}-${mee.id}`, slots: {} }) }} />
        ) : (
          <span aria-hidden className="text-title">
            {entry.e ?? ''}
          </span>
        )}
      </button>
      {favorite ? <FavoriteStar /> : null}
    </li>
  );
}
