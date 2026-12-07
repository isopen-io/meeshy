
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { entityBannerAvatarOverlap, entityBannerBox } from '@/lib/view/entity-banner';
import { Glyph, GlyphSvg } from '@/components/glyph';
import {   SECTION_CARD_STYLE } from '@/components/grouped-section';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { MeeshyStateBlock, type MeeshyStateBlockKind } from '@/components/kit/meeshy-state-block';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { navigate } from '@/lib/router';
import { shortRelativeTime } from '@/lib/relative-time';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { failureMayRetry, type ProfileFailure } from '@/lib/profile/failure';
import type { ProfilePostsFilter, ProfilePostsFilterTap } from '@/lib/profile/posts-filter';
import { Link } from '@/routes/route-table';

import { BRAND, BRAND_FILL, BRAND_INK, FOCUS, INK, INK_2 } from './user-profile-style';

/**
 * **LES ÉTATS DU PROFIL PUBLIC** (#7152) — extrait de `user-profile-sections.tsx`, qui
 * atteignait 748 lignes. L'extraction s'est faite par RESPONSABILITÉ, jamais
 * par tranche, et elle PRÉCÈDE l'ajout : ajouter à un fichier déjà en route
 * vers le plafond est ce que le budget du dépôt interdit.
 *
 * Ce qui se peint QUAND IL N'Y A RIEN À PEINDRE vit ensemble.
 */

/** Sur un cache (#18882), le bandeau dit ce qu'on voit — la dernière version connue — et son âge ;
 * sans cache, il dit qu'on attend le réseau. */
export function ProfileOfflineBanner({ language, updatedAt, now = Date.now() }: { readonly language: InterfaceLanguage; readonly updatedAt?: number | undefined; readonly now?: number }) {
  const body =
    updatedAt === undefined || updatedAt <= 0
      ? translate(language, 'userProfile.offline.body')
      : translate(language, 'userProfile.offline.stale', { time: shortRelativeTime(new Date(updatedAt), new Date(now), language) });
  return (
    <div role="status" data-profile-offline className="flex items-start gap-3 rounded-card px-3.5 py-3" style={SECTION_CARD_STYLE}>
      <span aria-hidden="true" className="pt-0.5" style={{ color: 'var(--color-warning)' }}>
        <Glyph name="warningCircle" size={18} />
      </span>
      <span className="grid gap-0.5">
        <span className="text-body font-semibold" style={{ color: INK }}>
          {translate(language, 'profile.offline.title')}
        </span>
        <span className="text-caption" style={{ color: INK_2 }}>
          {body}
        </span>
      </span>
    </div>
  );
}

/** Le squelette du CACHE FROID — bannière, avatar, deux lignes d'identité,
 * trois tuiles, deux cartes. Jamais un écran blanc, et jamais peint sur un
 * cache non vide (Cache-First : l'écran ne le monte pas quand il a la donnée). */
export function ProfileSkeleton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-profile-skeleton aria-busy="true" aria-label={translate(language, 'userProfile.loading')} className="grid gap-6">
      <div className="grid justify-items-center">
        <span className="block w-full rounded-card" style={{ ...SECTION_CARD_STYLE, ...entityBannerBox('card') }} />
        <span className="block rounded-chip" style={{ marginTop: -entityBannerAvatarOverlap(90), width: 98, height: 98, backgroundColor: 'var(--color-ios-card)' }} />
        <span className="mt-3 block h-4 w-32 rounded-chip" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)' }} />
        <span className="mt-2 block h-3 w-24 rounded-chip" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)' }} />
      </div>
      <ProfileBodySkeletonParts />
    </div>
  );
}

function ProfileBodySkeletonParts() {
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2].map((slot) => (
          <span key={slot} className="block rounded-card" style={{ ...SECTION_CARD_STYLE, height: 64 }} />
        ))}
      </div>
      {[0, 1].map((slot) => (
        <span key={slot} className="block rounded-card" style={{ ...SECTION_CARD_STYLE, height: 140 }} />
      ))}
    </>
  );
}

/**
 * **LE CORPS SEUL** (#10092) — sous une identité AMORCÉE par ce qu'on savait de
 * la personne touchée : le nom et l'avatar sont déjà là, seuls la relation et
 * les compteurs attendent la réponse.
 */
export function ProfileBodySkeleton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-profile-body-skeleton aria-busy="true" aria-label={translate(language, 'userProfile.loading')} className="grid gap-6">
      <ProfileBodySkeletonParts />
    </div>
  );
}

/**
 * **LE VIDE D'UN FILTRE N'EST PAS LE VIDE D'UN COMPTE** — miroir de
 * `filteredEmptyState` (`ProfileUserPostsList.swift:498-510`), et c'est la
 * moitié que le premier jet n'avait pas : « Aucune publication · Rien de public
 * à lire » servi à qui vient de toucher « Réels » est FAUX — la tuile voisine
 * annonce le contraire au même instant. Le texte dit donc ce qui manque
 * VRAIMENT, et il rend son geste : le bouton « Tout afficher ».
 */
const FILTERED_EMPTY = {
  posts: 'userProfile.posts.emptyPosts',
  reels: 'userProfile.posts.emptyReels',
} as const satisfies Readonly<Record<ProfilePostsFilterTap, InterfaceCatalogKey>>;

export function ProfilePostsEmpty({
  language,
  filter,
  onClear,
  own = false,
}: {
  readonly language: InterfaceLanguage;
  readonly filter: ProfilePostsFilter;
  readonly onClear: () => void;
  readonly own?: boolean;
}) {
  const filtered = filter !== 'all';
  return (
    <div
      data-profile-posts-empty={filter}
      className="grid justify-items-center gap-2 rounded-card px-6 py-8 text-center"
      style={SECTION_CARD_STYLE}
    >
      <span aria-hidden="true" style={{ color: INK_2 }}>
        <GlyphSvg glyph={filter === 'reels' ? FEED_GLYPHS.monitorPlay : PROFILE_GLYPHS.quotes} size={22} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, filter === 'all' ? 'userProfile.posts.empty' : FILTERED_EMPTY[filter])}
      </p>
      {filtered ? (
        <button
          type="button"
          data-profile-posts-clear
          onClick={onClear}
          className={`btn-press grid place-items-center rounded-chip px-5 text-body font-semibold ${FOCUS} ${BRAND_INK}`}
          style={{ minHeight: 44, outlineColor: BRAND }}
        >
          {translate(language, 'userProfile.stat.filterClear')}
        </button>
      ) : null}
      {own && !filtered ? (
        <Link
          to="postCompose"
          data-profile-posts-publish=""
          className={`btn-press flex items-center justify-center gap-2 rounded-chip px-5 text-body font-semibold ${FOCUS}`}
          style={{ minHeight: 44, backgroundColor: BRAND_FILL, color: 'var(--color-ios-on-brand)', outlineColor: BRAND }}
        >
          <span aria-hidden="true">
            <Glyph name="plus" size={16} />
          </span>
          {translate(language, 'story.studio.title.post')}
        </Link>
      ) : null}
    </div>
  );
}

/** UNE PANNE PARTIELLE NE BLANCHIT PAS L'ÉCRAN : le profil et les statistiques
 * restent peints, seul ce bloc porte son erreur et son « Réessayer ». */
export function ProfilePostsError({ language, onRetry, retrying = false }: { readonly language: InterfaceLanguage; readonly onRetry: () => void; readonly retrying?: boolean }) {
  return (
    <div role="alert" className="grid justify-items-center gap-3 rounded-card px-6 py-6 text-center" style={SECTION_CARD_STYLE}>
      <span style={{ color: 'var(--color-error)' }}>
        <Glyph name="warningCircle" size={24} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'userProfile.posts.error')}
      </p>
      <MeeshyButton
        title={translate(language, 'profile.retry')}
        kind="text"
        onPress={onRetry}
        isPending={retrying}
        disabled={retrying}
        pendingLabel={translate(language, 'userProfile.posts.loading')}
        data={{ 'data-profile-posts-retry': '' }}
      />
    </div>
  );
}

/**
 * **« CHARGER PLUS » VIT ICI, avec l'encre qui le rend lisible** — il portait
 * `--color-ios-brand` (4,47 clair / 4,45 sombre, sous AA dans les deux) dans
 * l'écran, hors de portée de la loi d'encre écrite dans ce fichier. Une
 * teinte de marque qui se peint à DEUX endroits finit toujours par diverger de
 * sa mesure : il n'en reste qu'un.
 *
 * Il s'affiche sous TOUS les filtres (`hasNext` seul) : le filtre est client,
 * la tuile annonce un compte serveur, et le retirer murait la suite.
 *
 * **HORS LIGNE IL SE DÉSARME, comme les trois gestes relationnels au-dessus**
 * (revue #7083, défaut majeur 4). Mesuré au navigateur : coupure réseau, les
 * trois gestes `[data-profile-action]` désactivés, le bandeau hors ligne
 * peint — et ce bouton-ci resté `ACTIF`. Le tap ne changeait alors ni la
 * liste, ni le libellé, ni l'état : TanStack met la page en PAUSE
 * (`networkMode` par défaut), donc l'écran ne passe JAMAIS par `isError`, le
 * seul chemin qui aurait peint « Réessayer ». L'utilisateur touchait un
 * contrôle et l'application se taisait — la loi 4 prise à revers.
 *
 * Le bandeau hors ligne de l'écran dit déjà POURQUOI ; un bouton qui se
 * désarme avec ses voisins, sur la même cause, est la lecture la plus simple
 * (dimension 6 : même écran, même loi pour chaque geste). Le libellé reste
 * « Charger plus » : son inertie est portée par `disabled`, pas par un mot de
 * plus à traduire en sept langues.
 */
export function ProfilePostsMore({
  language,
  loading,
  online,
  onMore,
}: {
  readonly language: InterfaceLanguage;
  readonly loading: boolean;
  readonly online: boolean;
  readonly onMore: () => void;
}) {
  return (
    <button
      type="button"
      data-profile-posts-more
      onClick={onMore}
      disabled={loading || !online}
      className={`btn-press mx-auto grid place-items-center rounded-chip px-5 text-body font-semibold disabled:opacity-45 ${FOCUS} ${BRAND_INK}`}
      style={{ minHeight: 44, outlineColor: BRAND }}
    >
      {translate(language, loading ? 'userProfile.posts.loading' : 'userProfile.posts.loadMore')}
    </button>
  );
}

/** Le rendu d'un échec, par sa NATURE — la loi vit dans `lib/profile/failure.ts`,
 * pure, parce que « 403 et 404 rendent le même texte » ne se mesure qu'en
 * comparant deux chaînes. Le dessin est le bloc d'état du kit (K38, #18882) :
 * un refus mène à « Chercher quelqu'un » (rejouer un refus ne mène nulle part),
 * une erreur et un débit à « Réessayer », le hors-ligne sans cache à rien. */
const FAILURE_NOTICE = {
  refused: { kind: 'denied', title: 'userProfile.refused.title', body: 'userProfile.refused.body' },
  throttled: { kind: 'error', title: 'userProfile.throttled.title', body: 'userProfile.throttled.body' },
  offline: { kind: 'offline', title: 'profile.offline.title', body: 'userProfile.offline.body' },
  error: { kind: 'error', title: 'userProfile.error.title', body: 'userProfile.error.body' },
} as const satisfies Readonly<Record<ProfileFailure, { readonly kind: MeeshyStateBlockKind; readonly title: InterfaceCatalogKey; readonly body: InterfaceCatalogKey }>>;

const goSearch = (): void => navigate('/discover');

export function ProfileFailureNotice({
  language,
  failure,
  onRetry,
  onSearch = goSearch,
  retrying = false,
}: {
  readonly language: InterfaceLanguage;
  readonly failure: ProfileFailure;
  readonly onRetry: () => void;
  readonly onSearch?: () => void;
  readonly retrying?: boolean;
}) {
  const notice = FAILURE_NOTICE[failure];
  const primary = failureMayRetry(failure)
    ? { title: translate(language, 'profile.retry'), perform: onRetry, isPending: retrying }
    : failure === 'refused'
      ? { title: translate(language, 'userProfile.refused.search'), perform: onSearch }
      : undefined;
  return (
    <div data-profile-failure={failure} className="grid flex-1 content-center px-4">
      <MeeshyStateBlock kind={notice.kind} title={translate(language, notice.title)} message={translate(language, notice.body)} art="glyph" primary={primary} pendingLabel={translate(language, 'userProfile.loading')} />
    </div>
  );
}
