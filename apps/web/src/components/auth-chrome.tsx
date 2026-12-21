import { BrandMark } from './brand-mark';
import { useInterfaceLanguage } from './public-header';
import type { CSSProperties, ReactNode } from 'react';

import { BRAND_CREDIT, BRAND_CREDIT_LINK, BRAND_SIGNATURE_MASK_PATH, brandCreditHint, brandVersionLine } from '@/lib/brand';
import { layerMotion } from '@/lib/view/dialog-exit';

/**
 * LE CHROME PARTAGÉ DES ÉCRANS D'AUTHENTIFICATION (#5816, E1) — extrait de
 * `routes/login.tsx` SANS changement de rendu (`auth-screens.test.tsx`
 * existant reste vert) : trois écrans neufs (`welcome`, `magic-link`,
 * `forgot-password`) en ont besoin dès ce lot, un quatrième
 * (`/reset-password`, hors tranche) les consommera à son tour.
 */

/** Le halo d'ambiance — statique (§ 9 Q10 : aucune pulsation, `prefers-reduced-motion`
 * coupe déjà toute animation). `LoginView.swift:91-95`. */
export function AuthAmbient() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
      style={{ background: 'radial-gradient(60% 40% at 50% 20%, color-mix(in srgb, var(--color-ios-brand) 18%, transparent), transparent)' }}
    />
  );
}

/** Les trois traits + « Meeshy », `gradient` DIT quelle rampe teindre le
 * titre — la violette de `LoginView.swift:109` (connexion), ou `brand`
 * (indigo500 → indigo700 diagonal, `WelcomeView.swift:42-46`, l'accueil). */
export function AuthTitle({
  gradient,
  inline = false,
  heading: Name = 'h1',
}: {
  gradient: 'login' | 'brand';
  readonly inline?: boolean;
  /** `p` là où la page porte son propre titre de premier niveau : la marque
   * n'est alors pas le titre. */
  readonly heading?: 'h1' | 'p';
}) {
  const background =
    gradient === 'login'
      ? 'linear-gradient(90deg, var(--ios-purple-700), var(--ios-purple-600), var(--ios-purple-500))'
      : 'linear-gradient(135deg, var(--ios-indigo-500), var(--ios-indigo-700))';
  const mark = (
    <span style={{ color: 'var(--color-ios-ink)' }}>
      <BrandMark size={inline ? 52 : 100} lineWidth={inline ? 5 : 10} />
    </span>
  );
  const name = (
    <Name
      className="text-large-title font-bold"
      style={{ background, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}
    >
      Meeshy
    </Name>
  );
  if (!inline) {
    return (
      <>
        {mark}
        {name}
      </>
    );
  }
  return (
    <div data-auth-brand className="flex shrink-0 items-center justify-center gap-3 whitespace-nowrap" translate="no">
      {mark}
      {name}
    </div>
  );
}

/**
 * LE PIED DE MARQUE — mêmes constantes que `institutional/brand-signature.tsx`
 * (`brandVersionLine`, `BRAND_CREDIT`, `BRAND_SIGNATURE_MASK_PATH`, § `lib/brand.ts`,
 * et la version par `__APP_VERSION__`, le littéral que `vite.config.ts` LIT
 * dans `package.json` — jamais une chaîne recopiée), mais un rendu LOCAL
 * plutôt qu'une reprise de `BrandSignature`. Plus rien ne l'impose : les deux
 * fichiers compilent désormais leur JSX vers le même runtime. Les VALEURS
 * restent la source unique ; le RENDU dupliqué est une dette (#7633).
 *
 * ⚠ NE PAS ÉCRIRE LE NOM D'UNE PRAGMA DE RUNTIME JSX ICI, MÊME ENTRE GUILLEMETS (revue de
 * #5555, défaut 9). Le transpileur de bun cherche la directive dans TOUT
 * commentaire du fichier, pas seulement en tête : la mentionner dans cette
 * explication la rendait ACTIVE, avec pour valeur le reste de la ligne
 * (`preact`,`). `bun run build` passait — le module n'était jamais résolu
 * qu'au rendu — et `bun test` échouait sur `Cannot find module 'preact`,\n
 * /jsx-dev-runtime'` dès qu'un témoin montait l'écran. Un commentaire qui
 * DÉCRIT une directive ne doit jamais pouvoir EN ÊTRE une.
 */
export function AuthBrandFooter() {
  const language = useInterfaceLanguage();
  /* La respiration au-dessus du pied (24 px) cède sous 724 px de haut, et
     disparaît à 700 : sur un téléphone, c'est elle qui faisait défiler la
     connexion par mot de passe (#8418). */
  return (
    <div className="mt-[clamp(0px,calc(100dvh-700px),24px)] flex flex-col items-center gap-1 text-center text-sm">
      <p style={{ color: 'var(--color-ios-ink-2)' }}>{brandVersionLine(__APP_VERSION__)}</p>
      {/* Le crédit est un LIEN (#10096) : 44 px de cible par `min-h`, rendus au
          flux par une marge négative de 12 px de chaque côté — la ligne occupe
          toujours ses 20 px (`text-sm`), rien du pied ne bouge. `relative`
          le pose au-dessus du glyphe, qu'il chevauche de quelques pixels. */}
      <a
        {...BRAND_CREDIT_LINK}
        className="relative -my-[12px] flex min-h-[44px] items-center px-3 font-medium"
        style={{ color: 'var(--color-ios-ink-3)' }}
      >
        {BRAND_CREDIT}
        <span className="sr-only">{brandCreditHint(language)}</span>
      </a>
      <span
        aria-hidden="true"
        style={{
          display: 'inline-block',
          width: 28,
          height: 28,
          marginTop: 2,
          opacity: 0.9,
          backgroundColor: 'var(--ios-error)',
          maskImage: `url(${BRAND_SIGNATURE_MASK_PATH})`,
          WebkitMaskImage: `url(${BRAND_SIGNATURE_MASK_PATH})`,
          maskRepeat: 'no-repeat',
          WebkitMaskRepeat: 'no-repeat',
          maskPosition: 'center',
          WebkitMaskPosition: 'center',
          maskSize: 'contain',
          WebkitMaskSize: 'contain',
        }}
      />
    </div>
  );
}

/** Le bouton d'envoi PARTAGÉ des formulaires d'authentification — hauteur 52,
 * `background` par défaut le dégradé `error → indigo400` de la connexion
 * (`LoginView.swift:524-552`) ; le lien magique passe `indigo600 → indigo400`
 * (`MagicLinkView.swift:156-162`), le mot de passe oublié `brandPrimary`
 * (`MeeshyForgotPasswordView.swift:309`). `disabled` pendant l'envoi OU tant
 * qu'un champ requis manque. */
export function AuthSubmitButton({
  disabled,
  isSubmitting,
  label,
  busyLabel,
  background = 'linear-gradient(90deg, var(--ios-error), var(--ios-indigo-400))',
  form,
  onInactivePress,
  describedBy,
  marker,
}: {
  disabled: boolean;
  isSubmitting: boolean;
  label: string;
  /** Ce que dit le bouton PENDANT l'envoi. Il entre en paramètre parce que les
   * formulaires n'envoient pas tous la même chose : « Connexion… » pour la
   * connexion, « Envoi… » pour le lien magique et le mot de passe oublié —
   * un libellé d'envoi en dur annonçait « Connexion… » sous un bouton
   * « Valider ». */
  busyLabel: string;
  background?: string;
  readonly form?: string;
  /** Inactif à l'œil, jamais sourd au doigt (#9362) : fourni, le bouton
   * inactif reste touchable (`aria-disabled`) et dit pourquoi il attend. */
  readonly onInactivePress?: () => void;
  readonly describedBy?: string;
  readonly marker?: Readonly<Record<`data-${string}`, string>>;
}) {
  const softDisabled = disabled && !isSubmitting && onInactivePress !== undefined;
  return (
    <button
      type="submit"
      {...(form === undefined ? {} : { form })}
      {...marker}
      disabled={isSubmitting || (disabled && onInactivePress === undefined)}
      aria-disabled={softDisabled ? 'true' : undefined}
      aria-describedby={describedBy}
      aria-busy={isSubmitting}
      onClick={(event) => {
        if (!softDisabled) return;
        event.preventDefault();
        onInactivePress?.();
      }}
      className="btn-press grid w-full place-items-center rounded-field font-bold text-ios-on-brand transition-opacity"
      style={{
        minHeight: 52,
        background,
        opacity: disabled || isSubmitting ? 0.6 : 1,
      }}
    >
      {isSubmitting ? (
        <span className="flex items-center gap-2">
          <svg data-auth-busy viewBox="0 0 16 16" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="animate-spin motion-reduce:animate-none">
            <path d="M8 2a6 6 0 1 0 6 6" />
          </svg>
          {busyLabel}
        </span>
      ) : (
        label
      )}
    </button>
  );
}

/** Un refus d'accès entre en fondu en glissant depuis le haut, comme `.transition(.opacity.combined(with: .move(edge: .top)))`
 * de `LoginView.swift` et `MagicLinkView.swift` (#18322). */
export function AuthRefusal({
  children,
  className = 'text-center text-caption',
  id,
  marker,
}: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly id?: string;
  readonly marker?: Readonly<Record<`data-${string}`, string>>;
}) {
  return (
    <p
      role="alert"
      {...(id === undefined ? {} : { id })}
      {...marker}
      className={className}
      {...layerMotion(false, { '--layer-shift': '0 -6px', color: 'var(--ios-error)' } as CSSProperties)}
    >
      {children}
    </p>
  );
}
