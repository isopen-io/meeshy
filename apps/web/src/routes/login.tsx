import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useStore } from 'zustand/react';

import { AuthBrandFooter, AuthRefusal, AuthSubmitButton } from '@/components/auth-chrome';
import { AgeBlocked, AuthColumn, isAgeBelowMinimum } from '@/components/auth-column';
import { Field } from '@/components/field';
import { KeepSignedIn } from '@/components/keep-signed-in';
import { MagicLinkPanel, defaultMagicLinkDeps, magicLinkRefusalText, type MagicLinkPanelDeps, type MagicLinkSent } from '@/components/magic-link-panel';
import { auth, isVerificationRequired } from '@/lib/api/auth';
import { apiConfig } from '@/lib/api/config';
import { createKeepChoice } from '@/lib/api/keep-choice';
import { sessionStore } from '@/lib/api/session';
import { useOnline } from '@/lib/net/online';
import { holdPendingVerification } from '@/lib/pending-verification';
import { canContinueLogin, resolveLoginDoor } from '@/lib/login-door';
import { showFeedbackPill, type NotifyPill } from '@/lib/feedback/feedback-pill';
import { isEmailValid } from '@/lib/signup-form';
import { useSearch } from '@/lib/router';
import { landingAfterSession, safeNextPath } from '@/lib/session-guard';
import { isCredentialRefusal, placeLoginFailure } from '@/lib/view/auth-feedback';
import { resolveMagicLinkRequest } from '@/lib/view/magic-link';
import { INFORM_FADE, layerMotion } from '@/lib/view/layer-presence';
import { useShortViewport } from '@/lib/view/short-viewport';
import { Glyph } from '@/components/glyph';
import { Link, href, navigate } from '@/routes/route-table';
import { PasswordInput } from '@/components/password-input';
import { DeviceAccountFace, DeviceAccountList } from '@/components/device-account-list';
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
 * pseudo »), un mot de passe FACULTATIF, « Me connecter ».
 *
 *  - mot de passe rempli ⇒ la connexion par mot de passe (second facteur et
 *    adresse inconnue ⇒ `/auth/verify-email`, inchangés) ;
 *  - mot de passe vide, identifiant qui est une adresse e-mail ⇒ un code et un
 *    lien partent, et le code se saisit SUR PLACE (`MagicLinkPanel`, l'état
 *    d'attente que `/auth/magic-link` partage) ;
 *  - mot de passe commencé, ou pseudo / numéro sans mot de passe ⇒ « Me
 *    connecter » attend, inactif ; le toucher dit ce qui manque.
 *
 * LE BOUTON DIT LA PORTE QU'IL OUVRE (#25911, `lib/login-door.ts`) : un e-mail
 * seul annonce « Envoyer un lien de connexion par e-mail ».
 *
 * Il n'y a plus de porte à choisir : D-69 ouvrait `/login` sur le lien par
 * e-mail et rangeait le mot de passe derrière `?methode=password`. Ce
 * paramètre, et son ancienne écriture `?methode=motdepasse`, restent ACCEPTÉS —
 * des liens déjà partis les portent — et ne changent plus rien : aucune lecture
 * n'en dépend, donc aucune valeur n'en est refusée.
 *
 * « Rester connecté » (#24012, D-253) est UNE ligne, cochée, sous les champs.
 *
 * La liste des comptes de l'appareil (#8286) REMPLACE le formulaire, comme
 * le sélecteur de `LoginView` (#25365) : elle ouvre un compte GARDÉ sans mot
 * de passe, préremplit l'identifiant des autres, et « Autre compte » ouvre le
 * formulaire, que « Comptes sauvegardés » referme. Retirer un compte passe
 * par le ⋯ de sa ligne. Le second facteur se lit sur le MAGASIN DE SESSION partagé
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

/** L'écran s'aère quand la hauteur le permet (#24012) : 24 px entre les
 * champs dès 760 px de haut, 12 px sur un téléphone court — les espaces
 * plient, pas l'écran (#8418). */
const FORM_GAP = 'clamp(12px, calc(100dvh - 736px), 24px)';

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
  notify = showFeedbackPill,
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
  readonly notify?: NotifyPill;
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
  const otherAccountRef = useRef<HTMLButtonElement | null>(null);
  const [usernameAwaitsFocus, setUsernameAwaitsFocus] = useState(false);
  useEffect(() => {
    if (!usernameAwaitsFocus) return;
    setUsernameAwaitsFocus(false);
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected) document.getElementById('login-username')?.focus();
  }, [usernameAwaitsFocus]);
  const [isSubmitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Pseudo ou numéro sans mot de passe : dit SOUS le champ qu'il concerne. */
  const [passwordError, setPasswordError] = useState<string | null>(null);
  /** « Mot de passe oublié ? » ne paraît qu'après un refus de mot de passe. */
  const [passwordRefused, setPasswordRefused] = useState(false);
  /** Le champ refusé reste marqué jusqu'à la frappe suivante : la pastille, elle, est repartie. */
  const [passwordMarked, setPasswordMarked] = useState(false);
  /** Un compte SANS mot de passe (#25979) : rien n'est faux, le lien est offert. */
  const [passwordNotSet, setPasswordNotSet] = useState(false);
  /** Le code est parti : sa saisie remplace le formulaire, sur place. */
  const [codeSent, setCodeSent] = useState<{ readonly email: string; readonly sent: MagicLinkSent } | null>(null);
  /* MOINS DE 13 ANS (#9928) : un 403 `AGE_BELOW_MINIMUM` n'est pas un échec à réessayer. */
  const [ageBlocked, setAgeBlocked] = useState(ageBlockedAtArrival);

  const language = useInterfaceLanguage();
  const shortViewport = useShortViewport();
  const [deviceAccounts, setDeviceAccounts] = useState<readonly DeviceAccount[]>(() => accounts.vault.list());
  const [showsForm, setShowsForm] = useState(() => email !== null || accounts.vault.list().length === 0);
  const [formReturned, setFormReturned] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<DeviceAccount | null>(null);
  /** « RESTER CONNECTÉ » (#24012, D-253) : cochée par défaut, au premier
   * compte du navigateur comme à un compte supplémentaire ; elle voyage en
   * `rememberDevice` avec le mot de passe comme avec la demande de code. */
  const [rememberDevice, setRememberDevice] = useState(true);
  const applyKeepChoice = createKeepChoice({ store: sessionStore, switcher: accounts.switcher });

  const requires2FA = session.status === 'pending2fa';
  const formOpen = showsForm || deviceAccounts.length === 0;
  const showsPicker = !requires2FA && codeSent === null && !formOpen;
  const showsBrand = !shortViewport && codeSent === null;
  /** Le blason « (logo) Meeshy », sur UNE ligne (#24012) : quand il paraît,
   * l'en-tête tait sa marque — elle ne se dit pas deux fois. */
  const showsBlazon = requires2FA || showsBrand;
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
    applyKeepChoice(rememberDevice);
    navigate(landingAfterSession(next, href('list')), true);
  }, [session.status, next]);

  function chooseAccount(account: DeviceAccount) {
    if (accounts.switcher.switchTo(account.user.id) === 'switched') return;
    setUsername(account.user.username);
    setPassword('');
    setErrorMessage(null);
    setPasswordError(null);
    setPasswordRefused(false);
    setPasswordNotSet(false);
    setPasswordMarked(false);
    openForm(true);
    setSelectedAccount(account);
  }

  function openForm(open: boolean) {
    setShowsForm(open);
    setFormReturned(true);
    setSelectedAccount(null);
  }

  function forgetAccount(account: DeviceAccount) {
    accounts.vault.forget(account.user.id);
    const remaining = accounts.vault.list();
    setDeviceAccounts(remaining);
    if (remaining.length > 0) return;
    setFormReturned(true);
    setUsernameAwaitsFocus(true);
  }

  function typePassword(value: string) {
    setPassword(value);
    setPasswordError(null);
    setPasswordMarked(false);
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

  /** LE LIEN, EN UN GESTE (#25979) : l'adresse tapée reçoit le code et le lien,
   * la demande et la saisie sont celles du mot de passe vide. */
  async function sendLinkInstead(address: string) {
    if (isSubmitting) return;
    setErrorMessage(null);
    setPasswordNotSet(false);
    setSubmitting(true);
    await requestCode(address);
    setSubmitting(false);
  }

  function sayWhatIsMissing() {
    setPasswordError(translate(language, 'login.password.requiredOrEmail'));
  }

  async function handleLoginSubmit(event: FormEvent) {
    event.preventDefault();
    const identifier = username.trim();
    if (identifier === '' || isSubmitting) return;
    setErrorMessage(null);
    setPasswordError(null);
    setPasswordNotSet(false);
    const door = resolveLoginDoor(identifier, password);
    if (door === 'needsPasswordOrEmail') {
      sayWhatIsMissing();
      return;
    }
    setSubmitting(true);
    if (door === 'emailCode') {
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
      const { message } = placeLoginFailure(result, language);
      const refused = isCredentialRefusal(result);
      setPasswordNotSet(result.code === 'PASSWORD_NOT_SET');
      setPasswordRefused(refused);
      setPasswordMarked(refused);
      if (refused) notify({ tone: 'notice', text: message });
      else setErrorMessage(message);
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
      holdPendingVerification({ email, password, accountCreated, keepsSession: rememberDevice, ...(pendingSessionToken !== undefined ? { pendingSessionToken } : {}) });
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
    if (result.ok) return;
    const { message } = placeLoginFailure(result, language);
    if (isCredentialRefusal(result)) notify({ tone: 'notice', text: message });
    else setErrorMessage(message);
  }

  function cancelTwoFactor() {
    sessionStore.getState().clearSession();
    setTwoFactorCode('');
    setErrorMessage(null);
    setFormReturned(true);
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
      <AuthHeader back={LOGIN_BACK} blazon={showsBlazon ? (requires2FA ? 'brand' : 'stores') : 'none'} brandHeading />
      <div className="flex w-full flex-1 flex-col items-center justify-evenly gap-2">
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
          <p
            role="status"
            data-login-offline
            className="w-full rounded-field px-4 py-2 text-center text-caption"
            {...layerMotion(false, { '--layer-shift': '0 -6px', backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink-2)' } as CSSProperties)}
          >
            {translate(language, 'login.offline')}
          </p>
        ) : null}

        {requires2FA ? (
          <form onSubmit={handleTwoFactorSubmit} className="grid w-full gap-4" noValidate {...layerMotion(false, INFORM_FADE)}>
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
              className="btn-press py-2 text-center text-title font-semibold"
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
            deps={{ ...magicLinkDeps, keepChoice: applyKeepChoice }}
            next={next}
            initialEmail={codeSent.email}
            sent={codeSent.sent}
            rememberDevice={rememberDevice}
            onCancel={() => {
              setCodeSent(null);
              setFormReturned(true);
            }}
          />
        ) : showsPicker ? (
          <div className="grid w-full grid-cols-1 gap-3" {...(formReturned ? layerMotion(false, INFORM_FADE) : {})}>
            <DeviceAccountList
              language={language}
              accounts={deviceAccounts}
              activeId={null}
              isPreserved={accounts.vault.hasPreservedSession}
              onChoose={chooseAccount}
              onForget={forgetAccount}
              forgetPlacement="menu"
              focusFallback={() => otherAccountRef.current}
            />
            <button
              ref={otherAccountRef}
              type="button"
              data-login-other-account
              onClick={() => openForm(true)}
              className="btn-press justify-self-center px-4 text-title font-semibold"
              style={{ minHeight: 44, color: 'var(--color-ios-ink-2)' }}
            >
              {translate(language, 'login.otherAccount')}
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleLoginSubmit}
            className="grid w-full"
            noValidate
            {...(formReturned ? layerMotion(false, { ...INFORM_FADE, gap: FORM_GAP } as CSSProperties) : { style: { gap: FORM_GAP } })}
          >
            {selectedAccount !== null ? (
              <SelectedAccountRow language={language} account={selectedAccount} onBack={() => openForm(false)} />
            ) : deviceAccounts.length > 0 ? (
              <button
                type="button"
                onClick={() => openForm(false)}
                className="btn-press flex items-center gap-1 justify-self-start pe-3 text-body font-semibold"
                style={{ minHeight: 44, color: 'var(--color-ios-ink-2)' }}
              >
                <Glyph name="caretLeft" size={18} className="rtl:-scale-x-100" />
                {translate(language, 'login.savedAccounts')}
              </button>
            ) : null}
            {selectedAccount !== null ? null : (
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
            )}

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
                  invalid={passwordError !== null || passwordMarked}
                  autoFocus={selectedAccount !== null}
                  onFocus={() => setFocused('password')}
                  onBlur={() => setFocused(null)}
                />
              )}
            </Field>

            <KeepSignedIn language={language} checked={rememberDevice} onChange={setRememberDevice} />

            {errorMessage !== null ? <AuthRefusal>{errorMessage}</AuthRefusal> : null}

            <AuthSubmitButton
              disabled={!canContinueLogin(username, password) || !online}
              isSubmitting={isSubmitting}
              label={translate(language, resolveLoginDoor(username, password) === 'emailCode' ? 'login.sendEmailLink' : 'login.continue')}
              {...(online && username.trim() !== '' ? { onInactivePress: sayWhatIsMissing } : {})}
              busyLabel={translate(language, 'login.submit.busy')}
            />

            {passwordNotSet ? (
              isEmailValid(username) ? (
                <button
                  type="button"
                  data-login-send-link
                  onClick={() => void sendLinkInstead(username.trim())}
                  className="btn-press inline-flex items-center justify-self-center font-medium text-title"
                  {...layerMotion(false, { '--layer-shift': '0 -6px', minHeight: 44, color: 'var(--color-ios-ink-2)' } as CSSProperties)}
                >
                  {translate(language, 'login.sendEmailLink')}
                </button>
              ) : (
                <Link
                  to="magicLink"
                  data-login-send-link
                  className="btn-press inline-flex items-center justify-self-center font-medium text-title"
                  {...layerMotion(false, { '--layer-shift': '0 -6px', minHeight: 44, color: 'var(--color-ios-ink-2)' } as CSSProperties)}
                >
                  {translate(language, 'login.sendEmailLink')}
                </Link>
              )
            ) : null}

            {/* « MOT DE PASSE OUBLIÉ ? » NE PARAÎT QU'APRÈS UN REFUS (#23997) :
                au repos, personne n'a encore oublié quoi que ce soit. Une ancre,
                pas un bouton qui navigue : un vrai `href`. */}
            {passwordRefused ? (
              <Link
                to="forgotPassword"
                search={{ [EMAIL_PARAM]: isEmailValid(username) ? username.trim() : undefined }}
                className="btn-press inline-flex items-center justify-self-center font-medium text-title"
                aria-label={translate(language, 'login.forgotPassword.label')}
                {...layerMotion(false, { '--layer-shift': '0 -6px', minHeight: 44, color: 'var(--color-ios-ink-2)' } as CSSProperties)}
              >
                {translate(language, 'login.forgotPassword')}
              </Link>
            ) : null}
          </form>
        )}

        {codeSent !== null ? null : (
          <Link
            to="signup"
            search={nextSearch}
            data-login-signup
            className="btn-press flex w-full items-center justify-center text-title font-semibold"
            style={{ minHeight: 44 }}
          >
            <span style={{ background: TITLE_GRADIENT, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
              {translate(language, 'login.createAccount')}
            </span>
          </Link>
        )}

        {serverLabel === null || codeSent !== null ? null : (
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

function SelectedAccountRow({ language, account, onBack }: { readonly language: InterfaceLanguage; readonly account: DeviceAccount; readonly onBack: () => void }) {
  return (
    <div data-login-selected-account className="flex items-center gap-3">
      <button
        type="button"
        onClick={onBack}
        aria-label={translate(language, 'login.savedAccounts')}
        className="btn-press grid shrink-0 place-items-center rounded-full focus-visible:outline-2"
        style={{ width: 44, height: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="caretLeft" size={18} className="rtl:-scale-x-100" />
      </button>
      <DeviceAccountFace account={account} />
      <input type="text" autoComplete="username" hidden readOnly value={account.user.username} />
    </div>
  );
}
