import { useMemo, useRef } from 'react';

import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoAlone } from '@/components/info-hint';
import { LottieLayer } from '@/components/lottie-layer';
import { translateStickerPacks } from '@/lib/i18n-sticker-packs-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { draftFilmOf, filmRefusalKey, filmSeconds } from '@/lib/sticker-packs/draft';
import type { DraftFilm, DraftItem } from '@/lib/sticker-packs/draft';

/**
 * **LE FILM D'UN STICKER, DANS L'ÉDITEUR DE PACK** (#22860) — le créateur joint le JSON de son animation à
 * l'image qu'il a déposée, qui en devient l'affiche. Le film est jugé à l'instant, dans son navigateur, par la
 * loi même de la passerelle : ce qu'elle refuserait se lit ici, sur le sticker en cause, avec l'endroit du
 * film qui fâche. Un Instant ne porte pas de film : la rangée ne lui propose pas d'en joindre, et ne reste que
 * pour retirer celui qu'il porterait encore. Il en va de même là où le dépôt de films est fermé (`open`) : un
 * contrôle qui mènerait à un refus n'est pas offert.
 */

/**
 * L'accent de l'éditeur. Dans une conversation, c'est le sien ; ouvert depuis les réglages, aucune conversation
 * ne le pose, et il retombe sur la couleur de marque : un bouton n'est jamais écrit en blanc sur du vide.
 */
export const PACK_EDITOR_ACCENT = 'var(--accent, var(--color-ios-brand))';

const filmSourceKey = (item: DraftItem, film: DraftFilm): string => `draft:${item.id}:${film.file.name}:${film.file.size}:${film.file.lastModified}`;

const secondsLabel = (language: InterfaceLanguage, seconds: number): string => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(seconds);

/** L'affiche du sticker, et son film joué par-dessus dès que la loi l'admet. */
export function DraftFilmPoster({ item, url }: { readonly item: DraftItem; readonly url: string }) {
  const film = item.film !== null && item.film.refusals.length === 0 ? item.film : null;
  const file = film?.file;
  const load = useMemo(() => (file === undefined ? null : async () => new Uint8Array(await file.arrayBuffer())), [file]);
  return (
    <span className="relative block h-24 w-24 shrink-0 overflow-hidden rounded-xl" style={{ backgroundColor: 'var(--color-ios-fill)' }}>
      <img src={url} alt="" className="h-full w-full object-contain" />
      {film !== null && load !== null ? <LottieLayer sourceKey={filmSourceKey(item, film)} load={load} /> : null}
    </span>
  );
}

export function DraftFilmRow({
  item,
  language,
  open,
  onFilm,
}: {
  readonly item: DraftItem;
  readonly language: InterfaceLanguage;
  /** Le dépôt de films est-il ouvert ? Fermé, la rangée ne propose pas d'en joindre. */
  readonly open: boolean;
  readonly onFilm: (film: DraftFilm | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const film = item.film;
  const offered = open && !item.instant;
  if (film === null && !offered) return null;
  const pick = translateStickerPacks(language, film === null ? 'stickerPacks.submit.film.add' : 'stickerPacks.submit.film.replace');
  return (
    <div data-draft-film className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {offered ? (
          <button
            type="button"
            data-draft-film-add
            onClick={() => input.current?.click()}
            className="min-h-11 rounded-full px-4 text-caption"
            style={{ backgroundColor: `color-mix(in srgb, ${PACK_EDITOR_ACCENT} 14%, transparent)`, color: 'var(--color-ios-ink)' }}
          >
            {pick}
          </button>
        ) : null}
        {offered ? (
          <InfoAlone
            hint={{
              label: translateStickerPacks(language, 'stickerPacks.submit.film.hint.question'),
              text: translateStickerPacks(language, 'stickerPacks.submit.film.hint'),
              glyph: SETTINGS_GLYPHS.info,
            }}
          />
        ) : null}
        {film === null ? null : (
          <button type="button" data-draft-film-remove className="min-h-11 rounded-full px-3 text-caption" style={{ color: 'var(--ios-error)' }} onClick={() => onFilm(null)}>
            {translateStickerPacks(language, 'stickerPacks.submit.film.remove')}
          </button>
        )}
      </div>
      <input
        ref={input}
        data-draft-film-file
        type="file"
        accept="application/json,.json"
        hidden
        aria-label={pick}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file !== undefined) void draftFilmOf(file).then(onFilm);
        }}
      />
      <div aria-live="polite" className="flex flex-col gap-0.5 text-caption">
        {film !== null && film.refusals.length === 0 ? (
          <span data-draft-film-ready style={{ color: 'var(--color-ios-ink-2)' }}>
            {film.timing === null
              ? film.file.name
              : translateStickerPacks(language, 'stickerPacks.submit.film.ready', { seconds: secondsLabel(language, filmSeconds(film.timing)) })}
          </span>
        ) : null}
        {film !== null && film.refusals.length > 0 ? (
          <ul data-draft-film-refusals className="flex flex-col gap-0.5" style={{ color: 'var(--ios-error)' }}>
            {film.refusals.map((refusal, index) => (
              <li key={`${refusal.reason}:${refusal.path}:${index}`}>
                {translateStickerPacks(language, filmRefusalKey(refusal))}
                {refusal.path === '' ? '' : ` · ${translateStickerPacks(language, 'stickerPacks.submit.film.where', { path: refusal.path })}`}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
