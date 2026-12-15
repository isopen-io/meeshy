import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { useStore } from 'zustand/react';

import { AuthBrandFooter, AuthRefusal, AuthSubmitButton, AuthTitle } from '@/components/auth-chrome';
import { AgeBlocked, AuthColumn, isAgeBelowMinimum } from '@/components/auth-column';
import { Field } from '@/components/field';
import { MagicLinkPanel, defaultMagicLinkDeps, magicLinkRefusalText, type MagicLinkPanelDeps, type MagicLinkSent } from '@/components/magic-link-panel';
import { auth, isVerificationRequired } from '@/lib/api/auth';
import { apiConfig } from '@/lib/api/config';
import { sessionStore } from '@/lib/api/session';
import { useOnline } from '@/lib/net/online';
import { holdPendingVerification } from '@/lib/pending-verification';
import { isEmailValid } from '@/lib/signup-form';
import { useSearch } from '@/lib/router';
import { landingAfterSession, safeNextPath } from '@/lib/session-guard';
import { placeLoginFailure } from '@/lib/view/auth-feedback';
import { resolveMagicLinkRequest } from '@/lib/view/magic-link';
import { useShortViewport } from '@/lib/view/short-viewport';
import { Link, href, navigate } from '@/routes/route-table';
import { PasswordInput } from '@/components/password-input';
import { DeviceAccountList } from '@/components/device-account-list';
import type { AccountSwitcher, AccountVault, DeviceAccount } from '@/lib/api/accounts';
import { accountSwitcher, accountVault } from '@/lib/api/device-accounts';
import { translate } from '@/lib/i18n-catalog';
import { useInterfaceLanguage } from '@/components/public-header';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { AuthHeader } from '@/components/auth-header';
import { AuthSiteFooter } from '@/components/auth-site-footer';

/**
 * L'ÉCRAN DE CONNEXION (#5555) — anatomie de `LoginView.swift`.
 *
 * UN ÉCRAN, UN BOUTON (#23997, D-251) : un identifiant (« E-mail, téléphone ou
 * pseudo »), un mot de passe FACULTATIF, « Continuer ».
 *
 *  - mot de passe rempli ⇒ la connexion par mot de passe (second facteur et
 *    adresse inconnue ⇒ `/auth/verify-email`, inchangés) ;
 *  - mot de passe vide, identifiant qui est une adresse e-mail ⇒ un code et un
 *    lien partent, et le code se saisit SUR PLACE (`MagicLinkPanel`, l'état
 *    d'attente que `/auth/magic-link` partage) ;
 *  - mot de passe vide, pseudo ou numéro ⇒ une erreur de champ, courte.
 *
 * Il n'y a plus de porte à choisir : D-69 ouvrait `/login` sur le lien par
 * e-mail et rangeait le mot de passe derrière `?methode=password`. Ce
 * paramètre, et son ancienne écriture `?methode=motdepasse`, restent ACCEPTÉS —
 * des liens déjà partis les portent — et ne changent plus rien : aucune lecture
 * n'en dépend, donc aucune valeur n'en est refusée.
 *
 * La liste des comptes de l'appareil (#8286) précède le formulaire — elle
 * ouvre un compte GARDÉ sans mot de passe, et préremplit l'identifiant des
 * autres. Le second facteur se lit sur le MAGASIN DE SESSION partagé
 * (`session.status === 'pending2fa'`), jamais un état local dupliqué : c'est la
 * MÊME source que `SessionGate` (`main.tsx`).
 */

/**
 * `next` — OÙ REVENIR UNE FOIS CONNECTÉ (#5561). Une invitation `/chat/:link`
 * y envoie un visiteur sans session ; la connexion le lui rend. La valeur est
 * clampée à chaque usage (`safeNextPath`), jamais crue.
 */
const NEXT_PARAM = 'next';

/**
 * `email` — L'ADRESSE DÉJÀ TAPÉE (#8216). L'inscription y bascule avec
 * l'adresse qu'on venait de saisir : la retaper est un geste de trop, et une
 * occasion de se tromper d'adresse puis de créer un second compte. Elle
 * préremplit la saisie, jamais n'envoie rien.
 */
const EMAIL_PARAM = 'email';

/** `?motif=age` — l'accueil vient de recevoir le 422 d'une date sous 13 ans
 * (#9928) : la connexion s'ouvre sur l'écran qui le dit. */
export const ageBlockedFromSearch = (search: URLSearchParams): boolean => search.get('motif') === 'age';

/**
 * LE SERVEUR MONTRÉ À LA CONNEXION (#8287) — miroir du sélecteur iOS réservé au
 * simulateur : en DÉVELOPPEMENT local seulement, jamais dans un build de
 * production. La base relative du dev part par le proxy : c'est sa cible qu'on nomme.
 */
export function loginServerLabel({
  dev,
  base,
  proxyTarget,
}: {
  readonly dev: boolean | undefined;
  readonly base: string;
  readonly proxyTarget: string;
}): string | null {
  if (dev !== true) return null;
  return base === '' ? proxyTarget : base.replace(/\/api\/v1\/?$/, '');
}

/** Ce que l'adresse dit à l'écran — et rien d'autre : `?methode=` n'y est pas lu. */
export function loginPropsFromSearch(search: URLSearchParams): {
  readonly next: string | null;
  readonly email: string | null;
  readonly ageBlocked: boolean;
} {
  return { next: search.get(NEXT_PARAM), email: search.get(EMAIL_PARAM), ageBlocked: ageBlockedFromSearch(search) };
}

/** Le violet de marque du titre — `purple700 → purple600 → purple500`
 * (`LoginView.swift:109`), dérivé de Swift (D-4). C'est la SEULE surface de
 * l'application qui emploie cette rampe : la marque partout ailleurs est
 * indigo (`--color-ios-brand`). */
const TITLE_GRADIENT = 'linear-gradient(90deg, var(--ios-purple-700), var(--ios-purple-600), var(--ios-purple-500))';
const FOCUS_TINT = 'var(--ios-purple-600)';

/** L'ENCRE DES ACTIONS EN TEXTE — un pas de rampe par schéma, comme
 * `signup.tsx` : `indigo500` nu tombe sous 4,5:1 pour du petit texte dans les
 * DEUX schémas. */
const INDIGO_LINK = 'text-[color:var(--ios-indigo-400)] light:text-[color:var(--ios-indigo-600)]';

/** Le retour de la connexion (#16452) — la landing sur le web ; dans la coque,
 * où `/` renvoie à la liste puis… à la connexion, l'accueil à deux portes. */
const LOGIN_BACK = __SHELL__ ? 'welcome' : 'home';

/**
 * L'ÉCRAN, tel que le routeur le monte : il LIT l'adresse, et délègue tout le
 * reste à `LoginForm`. `useSearch()` exige le contexte du routeur ; un témoin
 * monte `LoginForm` sans lui, et `loginPropsFromSearch` tient, seule et pure,
 * ce que l'adresse choisit.
 */
/**
 * POURQUOI LA SESSION PRÉCÉDENTE S'EST FERMÉE (#9613) — chargée à la demande :
 * la connexion d'un lecteur qui n'a rien à apprendre n'en paie que l'appel.
 */
const SessionEndNotice = lazy(() => import('@/components/session-end-notice'));

function LoginTitle({ language, level: Level }: { readonly language: InterfaceLanguage; readonly level: 'h1' | 'h2' }) {
  return (
    <Level data-login-title className="text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
      {translate(language, 'login.title')}
    </Level>
  );
}

export default function LoginScreen({ magicLinkDeps }: { readonly magicLinkDeps?: MagicLinkPanelDeps } = {}) {
  const [search] = useSearch();
  return (
    <LoginForm
      {...loginPropsFromSearch(search)}
      {...(magicLinkDeps === undefined ? {} : { magicLinkDeps })}
      serverLabel={import.meta.env.DEV ? loginServerLabel({ dev: true, base: apiConfig.base, proxyTarget: __API_PROXY_TARGET__ }) : null}
    />
  );
}

export function LoginForm({
  next = null,
  email = null,
  ageBlocked: ageBlockedAtArrival = false,
  magicLinkDeps = defaultMagicLinkDeps,
  passwordLogin = auth.login,
  accounts = { vault: accountVault, switcher: accountSwitcher },
  serverLabel = null,
}: {
  /** La valeur BRUTE de `?next=` — clampée ici, là où elle sert. */
  readonly next?: string | null;
  /** L'adresse à PRÉREMPLIR (#8216) — la valeur brute de `?email=`. */
  readonly email?: string | null;
  /** Ouvrir sur l'écran des moins de 13 ans (`?motif=age`, #9928). */
  readonly ageBlocked?: boolean;
  /** La demande de code et sa saisie — injectables pour les témoins. */
  readonly magicLinkDeps?: MagicLinkPanelDeps;
  /** La connexion par mot de passe — injectable pour les témoins. */
  readonly passwordLogin?: typeof auth.login;
  /** Le coffre des comptes et la bascule (#8286) — injectables pour les témoins. */
  readonly accounts?: { readonly vault: AccountVault; readonly switcher: AccountSwitcher };
  /** Le serveur visé, montré en développement seulement (#8287) — `null` : rien. */
  readonly serverLabel?: string | null;
}) {
  const session = useStore(sessionStore, (s) => s.session);
  const online = useOnline();

  const [username, setUsername] = useState(email ?? '');
  const [password, setPassword] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [focused, setFocused] = useState<'username' | 'password' | 'code' | null>(null);
  const [isSubmitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Pseudo ou numéro sans mot de passe : dit SOUS le champ qu'il concerne. */
  const [passwordError, setPasswordError] = useState<string | null>(null);
  /** « Mot de passe oublié ? » ne paraît qu'après un refus de mot de passe. */
  const [passwordRefused, setPasswordRefused] = useState(false);
  /** Le code est parti : sa saisie remplace le formulaire, sur place. */
  const [codeSent, setCodeSent] = useState<{ readonly email: string; readonly sent: MagicLinkSent } | null>(null);
  /* MOINS DE 13 ANS (#9928) : un 403 `AGE_BELOW_MINIMUM` n'est pas un échec à réessayer. */
  const [ageBlocked, setAgeBlocked] = useState(ageBlockedAtArrival);

  const language = useInterfaceLanguage();
  const shortViewport = useShortViewport();
  const [deviceAccounts, setDeviceAccounts] = useState<readonly DeviceAccount[]>(() => accounts.vault.list());
  /** Proposée au compte SUPPLÉMENTAIRE seulement : le premier est gardé sans
   * question. Lue au montage — la liste ne change pas sous la saisie. */
  const [offersKeepSignedIn] = useState(() => accounts.switcher.offersKeepSignedIn());
  const [keepSignedIn, setKeepSignedIn] = useState(true);

  const requires2FA = session.status === 'pending2fa';
  const showsBrand = !shortViewport && codeSent === null;
  /** LE PREMIER COMPTE DE L'APPAREIL EST GARDÉ SANS QUESTION (#23997, miroir
   * de `KeepSignedInPolicy` sur Android) : sans case à cocher, la session est
   * demandée gardée ; avec, c'est la case qui parle. */
  const rememberDevice = offersKeepSignedIn ? keepSignedIn : true;
  /** Ce que le lien vers l'inscription transmet — il ne doit pas perdre
   * l'invitation, ni propager un `next` hostile. `undefined` : `href()` omet
   * alors le paramètre. */
  const nextSearch = { [NEXT_PARAM]: safeNextPath(next) ?? undefined };

  /**
   * L'AUTHENTIFICATION PARLE TOUJOURS À LA PASSERELLE RÉELLE (`auth.ts` importe
   * `httpTransport`, jamais les fixtures) — indépendamment de `apiConfig.source`,
   * qui ne gouverne QUE les données de liste/fil. Une connexion réussie doit
   * donc mener vers `/` ICI, sans attendre `SessionGate` (`main.tsx`), dont la
   * garde `redirect-home` ne mord qu'en source `'gateway'` (T7 : les fixtures
   * restent `allow` partout, délibérément, pour ne pas casser le POC).
   */
  useEffect(() => {
    if (session.status !== 'authenticated') return;
    accounts.switcher.admit(session.user, offersKeepSignedIn ? keepSignedIn : undefined);
    navigate(landingAfterSession(next, href('list')), true);
  }, [session.status, next]);

  function chooseAccount(account: DeviceAccount) {
    if (accounts.switcher.switchTo(account.user.id) === 'switched') return;
    setUsername(account.user.username);
    setPassword('');
    setErrorMessage(null);
    setPasswordError(null);
    setPasswordRefused(false);
  }

  function forgetAccount(account: DeviceAccount) {
    accounts.vault.forget(account.user.id);
    setDeviceAccounts(accounts.vault.list());
  }

  function typePassword(value: string) {
    setPassword(value);
    setPasswordError(null);
  }

  /** MOT DE PASSE VIDE, ADRESSE E-MAIL : le code et le lien partent, par la
   * même demande que `/auth/magic-link`. Un refus se dit sur ce formulaire. */
  async function requestCode(address: string) {
    const returnUrl = safeNextPath(next);
    const result = await magicLinkDeps.request({ email: address, rememberDevice, ...(returnUrl !== null ? { returnUrl } : {}) });
    const outcome = resolveMagicLinkRequest(result);
    if (outcome.kind !== 'sent') {
      setErrorMessage(magicLinkRefusalText(outcome, language));
      return;
    }
    setCodeSent({
      email: address,
      sent: {
        deadline: { startedAt: magicLinkDeps.now(), expiresInSeconds: outcome.expiresInSeconds },
        pendingSessionToken: result.ok ? (result.data?.pendingSessionToken ?? null) : null,
      },
    });
  }

  async function handleLoginSubmit(event: FormEvent) {
    event.preventDefault();
    const identifier = username.trim();
    if (identifier === '' || isSubmitting) return;
    setErrorMessage(null);
    setPasswordError(null);
    if (password === '' && !isEmailValid(identifier)) {
      setPasswordError(translate(language, 'login.password.requiredOrEmail'));
      return;
    }
    setSubmitting(true);
    if (password === '') {
      await requestCode(identifier);
      setSubmitting(false);
      return;
    }
    const result = await passwordLogin({ username, password, rememberDevice });
    setSubmitting(false);
    if (!result.ok && isAgeBelowMinimum(result)) {
      setPassword('');
      setAgeBlocked(true);
      return;
    }
    if (!result.ok) {
      setErrorMessage(placeLoginFailure(result, language).message);
      setPasswordRefused(result.code === 'INVALID_CREDENTIALS' || result.status === 401);
      return;
    }
    /* UN E-MAIL INCONNU DEVIENT UN COMPTE (#8034, contrat #8033) : la
       passerelle l'a créé SANS mot de passe ni session, et envoyé un code et
       un lien. On va AUSSITÔT à la saisie du code ; le mot de passe tapé est
       retenu en mémoire vive (jamais l'adresse, jamais le stockage) pour
       voyager avec ce code — seule preuve que celui qui l'a tapé possède
       l'adresse. */
    if (isVerificationRequired(result.data)) {
      const { email, accountCreated, pendingSessionToken } = result.data;
      holdPendingVerification({ email, password, accountCreated, ...(pendingSessionToken !== undefined ? { pendingSessionToken } : {}) });
      navigate(href('verifyEmail', undefined, { email: result.data.email, ...nextSearch }));
    }
    // Un succès (avec ou sans 2FA) écrit le magasin — `session.status` change
    // et `SessionGate` (`main.tsx`) prend la suite (redirection vers `/`).
  }

  async function handleTwoFactorSubmit(event: FormEvent) {
    event.preventDefault();
    if (twoFactorCode.length < 6 || isSubmitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    const result = await auth.completeTwoFactor(twoFactorCode);
    setSubmitting(false);
    if (!result.ok && isAgeBelowMinimum(result)) {
      sessionStore.getState().clearSession();
      setTwoFactorCode('');
      setPassword('');
      setAgeBlocked(true);
      return;
    }
    if (!result.ok) setErrorMessage(placeLoginFailure(result, language).message);
  }

  function cancelTwoFactor() {
    sessionStore.getState().clearSession();
    setTwoFactorCode('');
    setErrorMessage(null);
  }

  if (ageBlocked) {
    return (
      <AuthColumn>
        <AuthHeader back={LOGIN_BACK} />
        <div className="flex flex-1 flex-col justify-center gap-6 px-8">
          <AgeBlocked language={language} onConfirm={() => setAgeBlocked(false)} />
        </div>
      </AuthColumn>
    );
  }

  return (
    /* LES ESPACES PLIENT, PAS L'ÉCRAN (#8418). iOS range la même colonne
       entre des `Spacer()` (`LoginView.swift:128-201`) qui cèdent la place
       avant le contenu — ici `justify-evenly` partage le blanc restant, et
       `gap-2` / `py-2` sont le plancher quand il n'en reste plus. Témoin :
       `scripts/check-phone-frame.mjs`, 375×667. */
    <AuthColumn className="items-center px-6 py-2">
      {/* L'EN-TÊTE PUBLIC (#10007) — la langue, posée EN HAUT. */}
      <AuthHeader back={LOGIN_BACK} />
      <div className="flex w-full flex-1 flex-col items-center justify-evenly gap-2">
        {/* LE BLASON CÈDE AUX CHAMPS SUR UN TÉLÉPHONE COURT (#10007), et à la
            saisie du code, qui porte déjà son enveloppe et son compte à
            rebours. Le second facteur le garde toujours : c'est un écran
            d'arrêt, où savoir de QUI vient la demande de code n'est pas un
            ornement. */}
        {requires2FA || showsBrand ? <AuthTitle gradient="login" /> : null}

        {/* L'ÉCRAN SE NOMME (épure #17584, règle 7) : « Connexion » — le titre
            de premier niveau là où le blason se tait, de second niveau sous lui.
            C'est le seul texte du repos, avec les libellés. */}
        {requires2FA ? null : <LoginTitle language={language} level={showsBrand ? 'h2' : 'h1'} />}

        {requires2FA ? null : (
          <Suspense fallback={null}>
            <SessionEndNotice language={language} />
          </Suspense>
        )}

        {!online ? (
          <p className="w-full rounded-field px-4 py-2 text-center text-caption" style={{ backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink-2)' }}>
            {translate(language, 'login.offline')}
          </p>
        ) : null}

        {!requires2FA && deviceAccounts.length > 0 ? (
          <DeviceAccountList
            language={language}
            accounts={deviceAccounts}
            activeId={null}
            isPreserved={accounts.vault.hasPreservedSession}
            onChoose={chooseAccount}
            onForget={forgetAccount}
          />
        ) : null}

        {requires2FA ? (
          <form onSubmit={handleTwoFactorSubmit} className="grid w-full gap-4" noValidate>
            <div className="grid gap-1 text-center">
              <h2 className="text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
                {translate(language, 'login.twoFactor.title')}
              </h2>
              <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                {translate(language, 'login.twoFactor.lead')}
              </p>
            </div>

            <Field id="login-2fa-code" icon="key" tint={FOCUS_TINT} focused={focused === 'code'}>
              {({ id }) => (
                <input
                  id={id}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label={translate(language, 'login.twoFactor.code')}
                  value={twoFactorCode}
                  onInput={(e) => setTwoFactorCode(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
                  onFocus={() => setFocused('code')}
                  onBlur={() => setFocused(null)}
                  placeholder={translate(language, 'login.twoFactor.code')}
                  className="w-full bg-transparent py-3 text-input outline-none"
                  style={{ color: 'var(--color-ios-ink)' }}
                />
              )}
            </Field>

            {errorMessage !== null ? <AuthRefusal>{errorMessage}</AuthRefusal> : null}

            <AuthSubmitButton
              disabled={twoFactorCode.length < 6 || !online}
              isSubmitting={isSubmitting}
              label={translate(language, 'login.twoFactor.submit')}
              busyLabel={translate(language, 'login.twoFactor.busy')}
            />

            <button
              type="button"
              onClick={cancelTwoFactor}
              className="py-2 text-center text-title font-semibold"
              style={{ color: 'var(--color-ios-ink-2)', minHeight: 44 }}
            >
              {translate(language, 'login.twoFactor.cancel')}
            </button>
          </form>
        ) : codeSent !== null ? (
          /* LE CODE SE SAISIT SUR PLACE — l'état d'attente de `MagicLinkPanel`,
             la machine que l'écran plein `/auth/magic-link` monte aussi : compte
             à rebours, renvoi, saisie du code. « Annuler » rend le formulaire. */
          <MagicLinkPanel
            deps={magicLinkDeps}
            next={next}
            initialEmail={codeSent.email}
            sent={codeSent.sent}
            rememberDevice={rememberDevice}
            onCancel={() => setCodeSent(null)}
          />
        ) : (
          <form onSubmit={handleLoginSubmit} className="grid w-full gap-4" noValidate>
            <Field
              id="login-username"
              label={translate(language, 'login.username.label')}
              icon="user"
              tint={FOCUS_TINT}
              focused={focused === 'username'}
            >
              {({ id }) => (
                <input
                  id={id}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  onInput={(e) => setUsername(e.currentTarget.value)}
                  onFocus={() => setFocused('username')}
                  onBlur={() => setFocused(null)}
                  className="w-full bg-transparent py-3 text-input outline-none"
                  style={{ color: 'var(--color-ios-ink)' }}
                />
              )}
            </Field>

            <Field
              id="login-password"
              label={translate(language, 'login.password.label')}
              icon="lock"
              tint={FOCUS_TINT}
              focused={focused === 'password'}
              error={passwordError ?? undefined}
            >
              {({ id, describedBy }) => (
                <PasswordInput
                  id={id}
                  autoComplete="current-password"
                  value={password}
                  onValue={typePassword}
                  describedBy={describedBy}
                  invalid={passwordError !== null}
                  onFocus={() => setFocused('password')}
                  onBlur={() => setFocused(null)}
                />
              )}
            </Field>

            {errorMessage !== null ? <AuthRefusal>{errorMessage}</AuthRefusal> : null}

            {offersKeepSignedIn ? (
              <label data-keep-signed-in className="flex items-center gap-3 text-body" style={{ minHeight: 44, color: 'var(--color-ios-ink)' }}>
                <input
                  type="checkbox"
                  checked={keepSignedIn}
                  onChange={(e) => setKeepSignedIn(e.currentTarget.checked)}
                  className="size-5 shrink-0"
                  style={{ accentColor: 'var(--color-ios-brand)' }}
                />
                {translate(language, 'accounts.keep_signed_in')}
              </label>
            ) : null}

            <AuthSubmitButton
              disabled={username.trim() === '' || !online}
              isSubmitting={isSubmitting}
              label={translate(language, 'login.submit')}
              busyLabel={translate(language, 'login.submit.busy')}
            />

            {/* « MOT DE PASSE OUBLIÉ ? » NE PARAÎT QU'APRÈS UN REFUS (#23997) :
                au repos, personne n'a encore oublié quoi que ce soit. Une ancre,
                pas un bouton qui navigue : un vrai `href`. */}
            {passwordRefused ? (
              <Link
                to="forgotPassword"
                search={{ [EMAIL_PARAM]: isEmailValid(username) ? username.trim() : undefined }}
                className="inline-flex items-center justify-self-center font-medium text-title"
                style={{ minHeight: 44, color: 'var(--color-ios-ink-2)' }}
                aria-label={translate(language, 'login.forgotPassword.label')}
              >
                {translate(language, 'login.forgotPassword')}
              </Link>
            ) : null}
          </form>
        )}

        <p className="text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translate(language, 'login.noAccount')}{' '}
          <Link to="signup" search={nextSearch} className="font-semibold" style={{ background: TITLE_GRADIENT, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
            {translate(language, 'login.createAccount')}
          </Link>
        </p>

        {serverLabel === null ? null : (
          <p data-login-server className="font-mono text-caption" style={{ color: 'var(--color-ios-ink-3)' }}>
            {translate(language, 'login.server_origin', { origin: serverLabel })}
          </p>
        )}

        <AuthBrandFooter />
      </div>
      <AuthSiteFooter />
    </AuthColumn>
  );
}
