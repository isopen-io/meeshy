import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { AdminGlyph } from '@/components/admin/admin-glyph';
import { AdminFicheSection } from '@/components/admin/fiche';
import { Glyph } from '@/components/glyph';
import type { AdminDeps } from '@/lib/api/admin';
import { adminUserMediaQueryKey, loadAdminUserMedia } from '@/lib/api/admin-user-media';
import type { AdminUserDetail } from '@/lib/api/admin-user-detail';
import { apiDeps } from '@/lib/api/deps';
import { attachmentSrc } from '@/lib/api/media-url';
import { gallerySlidesOf, stepSlide, type GallerySlide } from '@/lib/admin/user-gallery';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

import { AdminSkeleton } from '@/components/admin/states';

/**
 * **LE CARROUSEL D'IMAGES D'UN MEMBRE** (#7845) — sa photo, sa bannière et
 * les images qu'il a publiées ou envoyées, sur l'onglet Profil.
 *
 * Il lit la PREMIÈRE page de `GET /admin/users/:userId/media`, sous la même
 * clé que l'onglet Médias : ouvrir l'un après l'autre ne refait pas la
 * requête. Une image protégée reste une diapositive sans image, qui dit
 * qu'elle existe et ne se montre pas.
 *
 * Clavier : les flèches gauche/droite changent d'image (l'administration est toujours LTR),
 * les vignettes sont des boutons, et la position se lit « 2 / 7 ».
 */
const INK2 = 'var(--color-ios-ink-2)';

const libelleDe = (diapo: GallerySlide, language: AdminLanguage): string => {
  if (diapo.kind !== 'media') return translateAdmin(language, diapo.kind === 'avatar' ? 'admin.gallery.avatar' : 'admin.gallery.banner');
  const source = translateAdmin(language, diapo.media.source === 'message' ? 'admin.media.fromMessage' : 'admin.media.fromPost');
  return diapo.media.originalName === '' ? source : `${diapo.media.originalName} · ${source}`;
};

export function AdminUserGallery({
  membre,
  language,
  deps = apiDeps,
}: {
  readonly membre: AdminUserDetail;
  readonly language: AdminLanguage;
  readonly deps?: AdminDeps;
}) {
  const [index, setIndex] = useState(0);
  const medias = useQuery({
    queryKey: adminUserMediaQueryKey(membre.id, 0),
    queryFn: async ({ signal }) => {
      const resultat = await loadAdminUserMedia({ ...deps, userId: membre.id, offset: 0, signal });
      if (!resultat.ok) throw new Error(resultat.error);
      return resultat.data;
    },
    retry: false,
  });

  const diapos = gallerySlidesOf({ avatar: membre.avatar, banner: membre.banner, medias: medias.data?.medias ?? [] });
  /* « Médias », pas « Images » (#8289) : la photo et la bannière ont désormais
     leur section éditable en tête de fiche ; ce carrousel est la revue de ce
     que le membre a PUBLIÉ ou envoyé, photo et bannière comprises. */
  const titre = translateAdmin(language, 'admin.tab.media');

  if (medias.isPending && diapos.length === 0) {
    return (
      <AdminFicheSection id="gallery" title={titre}>
        <AdminSkeleton rows={2} />
      </AdminFicheSection>
    );
  }

  if (diapos.length === 0) {
    return (
      <AdminFicheSection id="gallery" title={titre}>
        <p className="text-caption" style={{ color: INK2 }} data-admin-gallery-empty="">
          {translateAdmin(language, 'admin.gallery.empty')}
        </p>
      </AdminFicheSection>
    );
  }

  const actuel = Math.min(index, diapos.length - 1);
  const diapo = diapos[actuel] ?? diapos[0];
  if (diapo === undefined) return null;
  const aller = (pas: number) => setIndex(stepSlide(actuel, pas, diapos.length));

  return (
    <AdminFicheSection id="gallery" title={titre}>
      <div
        role="region"
        aria-roledescription="carousel"
        aria-label={titre}
        data-admin-gallery=""
        tabIndex={0}
        className="grid gap-3 focus-visible:outline-2"
        style={{ outlineColor: 'var(--color-ios-brand)' }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') aller(1);
          if (event.key === 'ArrowLeft') aller(-1);
        }}
      >
        <figure
          className="relative m-0 grid aspect-video max-h-80 w-full place-items-center overflow-hidden rounded-card"
          style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 12%, transparent)' }}
          aria-roledescription="slide"
          aria-label={translateAdmin(language, 'admin.gallery.position', { n: String(actuel + 1), total: String(diapos.length) })}
          data-admin-gallery-slide={diapo.id}
        >
          {diapo.url === null ? (
            <span className="text-caption" style={{ color: 'var(--color-danger)' }}>
              {translateAdmin(language, 'admin.media.protected')}
            </span>
          ) : (
            <img src={attachmentSrc(diapo.url)} alt={libelleDe(diapo, language)} decoding="async" className="block size-full object-contain" />
          )}
          {diapos.length > 1 ? (
            <>
              <BoutonPas libelle={translateAdmin(language, 'admin.gallery.previous')} cote="start" onClick={() => aller(-1)} />
              <BoutonPas libelle={translateAdmin(language, 'admin.gallery.next')} cote="end" onClick={() => aller(1)} />
            </>
          ) : null}
          <figcaption
            className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 px-3 py-2 text-caption"
            style={{ backgroundColor: 'color-mix(in srgb, var(--color-media-backdrop) 45%, transparent)', color: 'var(--color-on-media)' }}
          >
            <span className="truncate">{libelleDe(diapo, language)}</span>
            <span className="shrink-0 tabular-nums" aria-live="polite">
              {actuel + 1} / {diapos.length}
            </span>
          </figcaption>
        </figure>

        {diapos.length > 1 ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {diapos.map((vignette, rang) => (
              <button
                key={vignette.id}
                type="button"
                aria-label={libelleDe(vignette, language)}
                aria-current={rang === actuel ? 'true' : undefined}
                data-admin-gallery-thumb={vignette.id}
                onClick={() => setIndex(rang)}
                className="btn-press grid size-14 shrink-0 place-items-center overflow-hidden rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
                /* La vignette ouverte est marquée par un ANNEAU (ombre), pas par `outline` : le contour
                   de focus du clavier reste celui du `:focus-visible` global, jamais effacé en ligne. */
                style={{
                  boxShadow: rang === actuel ? '0 0 0 2px var(--color-ios-brand)' : 'none',
                  outlineColor: 'var(--color-ios-brand)',
                  backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 12%, transparent)',
                }}
              >
                {vignette.url === null ? (
                  <span aria-hidden="true" style={{ color: INK2 }}>
                    <AdminGlyph name="lock" size={20} />
                  </span>
                ) : (
                  <img src={attachmentSrc(vignette.url)} alt="" loading="lazy" decoding="async" className="block size-full object-cover" />
                )}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </AdminFicheSection>
  );
}

function BoutonPas({ libelle, cote, onClick }: { readonly libelle: string; readonly cote: 'start' | 'end'; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={libelle}
      data-admin-gallery-step={cote === 'start' ? 'previous' : 'next'}
      onClick={onClick}
      className={`btn-press absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 ${cote === 'start' ? 'start-2' : 'end-2'}`}
      style={{ backgroundColor: 'color-mix(in srgb, var(--color-media-backdrop) 45%, transparent)', color: 'var(--color-on-media)', outlineColor: 'var(--color-ios-brand)' }}
    >
      <span className="grid place-items-center">
        <span className="grid place-items-center" style={cote === 'end' ? { transform: 'scaleX(-1)' } : {}}>
          <Glyph name="caretLeft" size={18} />
        </span>
      </span>
    </button>
  );
}
