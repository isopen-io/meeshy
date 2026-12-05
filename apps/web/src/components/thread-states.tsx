import { Glyph } from '@/components/glyph';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useGuestFocus } from '@/lib/view/guest-focus';
import { Link } from '@/routes/route-table';

/**
 * LES TROIS ÉTATS DU FIL, AVANT SON RENDU RÉEL (#5650, F5/§5 étape 10) —
 * EXTRAITS de `routes/thread.tsx` (budget de taille, `CLAUDE.md` § Code
 * Style : le fichier était déjà à 908 lignes) plutôt qu'ajoutés sur place.
 * Chacun porte son PROPRE en-tête minimal (retour seul) : `ThreadRefused` et
 * `ThreadError` ne connaissent JAMAIS la conversation visée — D-6, aucun
 * titre, aucun compte de membres, même sur un refus 403 (« vous n'en êtes
 * pas membre » ne doit pas laisser deviner qu'elle EXISTE davantage qu'un
 * id qui n'existe pas du tout, F8).
 *
 * EN APERÇU (#8821, `preview`) — la feuille tirée de la bannière n'a pas
 * d'écran d'où revenir : aucun chevron, aucune porte « Retour aux
 * conversations » (la feuille a sa croix), et l'état remplit la feuille au lieu
 * du viewport.
 *
 * L'INVITÉ SANS COMPTE (#10100) n'a pas de liste non plus : ni chevron, ni
 * « Retour aux conversations » — deux portes vers la connexion.
 */

type PreviewProp = { readonly preview?: boolean | undefined };

const rootClass = (preview: boolean | undefined) =>
  `thread-root flex ${preview === true ? 'h-full' : 'h-app'} flex-col overflow-hidden pt-safe`;

/**
 * `content-center` ET NON `place-items-center` SEUL (#5650, revue-correction)
 * — `grid flex-1 place-items-center` centre chaque enfant DANS SA RANGÉE, et
 * les rangées implicites se répartissent sur toute la hauteur : à l'écran,
 * l'icône était collée en haut, le titre au tiers, le bouton en bas — quatre
 * éléments éparpillés au lieu d'un bloc. `align-content: center` TASSE les
 * rangées au centre ; `gap-3` redevient l'espacement réel entre elles.
 */
function MinimalHeader({ preview }: PreviewProp) {
  const focus = useGuestFocus();
  return (
    <header className="glass z-10 shrink-0">
      <div className="thread-column flex items-center gap-2 px-4 py-2" style={preview === true ? { minHeight: 60 } : undefined}>
        {/* `--color-ios-ink`, jamais `--color-ios-brand` (#6367) : le chevron
            posé sur cette bande de verre, pire cas (flou désactivé, D-51),
            mesure 2,78:1 en clair / 2,53:1 en sombre avec l'indigo nu —
            sous la barre AA non-texte (3:1). `--color-ios-ink` y tient
            (même ton, même densité que `thread-header.tsx`, mesuré par
            `scripts/lib/glass-contrast.test.ts`). */}
        {preview === true || focus ? null : (
          <Link
            to="list"
            className="grid size-11 shrink-0 place-items-center rounded-chip"
            style={{ color: 'var(--color-ios-ink)' }}
            aria-label={translate(currentInterfaceLanguage(), 'common.back')}
          >
            <Glyph name="caretLeft" size={22} className="rtl:-scale-x-100" />
          </Link>
        )}
      </div>
    </header>
  );
}

/** `status === 'refused'` (D-6) — 403/404 confondus : « elle n'existe pas,
 * ou vous n'en êtes pas membre », jamais l'un ou l'autre distingué. */
export function ThreadRefused({ preview }: PreviewProp = {}) {
  const focus = useGuestFocus();
  return (
    <div className={rootClass(preview)}>
      <MinimalHeader preview={preview} />
      <div className="grid flex-1 content-center justify-items-center gap-3 px-8 text-center">
        <span style={{ color: 'var(--color-ios-ink-3)' }}>
          <Glyph name="lock" size={28} />
        </span>
        <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(currentInterfaceLanguage(), 'thread.state.refused.title')}
        </p>
        <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translate(currentInterfaceLanguage(), 'thread.state.refused.body')}
        </p>
        {preview === true || focus ? null : (
          <Link
            to="list"
            className="grid place-items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand"
            style={{ backgroundColor: 'var(--color-ios-brand)', minHeight: 44 }}
          >
            {translate(currentInterfaceLanguage(), 'thread.state.backToList')}
          </Link>
        )}
      </div>
    </div>
  );
}

/** `status === 'error'` — la même carrosserie que `ThreadRefused`, un
 * échec RÉSEAU plutôt qu'un refus : « Réessayer » plutôt qu'un retour seul. */
export function ThreadError({ onRetry, preview }: { readonly onRetry: () => void } & PreviewProp) {
  return (
    <div className={rootClass(preview)}>
      <MinimalHeader preview={preview} />
      <div role="alert" className="grid flex-1 content-center justify-items-center gap-3 px-8 text-center">
        <span style={{ color: 'var(--color-error)' }}>
          <Glyph name="warningCircle" size={28} />
        </span>
        <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(currentInterfaceLanguage(), 'thread.state.error.title')}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="grid place-items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand"
          style={{ backgroundColor: 'var(--color-ios-brand)', minHeight: 44 }}
        >
          {translate(currentInterfaceLanguage(), 'common.retry')}
        </button>
      </div>
    </div>
  );
}

const SKELETON_ROW_HEIGHT = 88;
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const SKELETON_WIDTHS = [0.55, 0.72, 0.4, 0.65, 0.48, 0.78] as const;

export function ThreadSkeleton({ preview }: PreviewProp = {}) {
  return (
    <div className={rootClass(preview)}>
      <MinimalHeader preview={preview} />
      <div className="thread-column flex flex-1 flex-col gap-2 overflow-hidden px-3.5 pt-2" aria-busy="true" aria-label={translate(currentInterfaceLanguage(), 'thread.state.loading')}>
        {SKELETON_ROWS.map((i) => {
          const outgoing = i % 2 === 1;
          return (
            <div key={i} className={`flex items-end gap-2${outgoing ? ' justify-end' : ''}`} style={{ height: SKELETON_ROW_HEIGHT, flexShrink: 0 }}>
              {outgoing ? null : <MeeshySkeleton shape={{ kind: 'circle', diameter: 28 }} className="shrink-0" />}
              <MeeshySkeleton shape={{ kind: 'line', widthRatio: SKELETON_WIDTHS[i % SKELETON_WIDTHS.length], height: 40 }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
