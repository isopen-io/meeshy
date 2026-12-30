import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useStore } from 'zustand/react';

import { AuthSubmitButton } from '@/components/auth-chrome';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { AuthColumn } from '@/components/auth-column';
import { AuthHeader } from '@/components/auth-header';
import { AuthSiteFooter } from '@/components/auth-site-footer';
import { useInterfaceLanguage } from '@/components/public-header';
import { CountrySheet } from '@/components/country-sheet';
import { DerivedIdentity } from '@/components/derived-identity';
import { EmailTakenActions } from '@/components/email-taken-actions';
import { Field } from '@/components/field';
import { Glyph } from '@/components/glyph';
import { KeepSignedIn } from '@/components/keep-signed-in';
import { LanguageSheet } from '@/components/language-sheet';
import { MagicLinkPanel, defaultMagicLinkDeps, type MagicLinkPanelDeps } from '@/components/magic-link-panel';
import type { PhoneTransferDeps } from '@/components/phone-transfer-dialog';
import { RungReveal } from '@/components/rung-reveal';
import { SIGNUP_IDENTITY_EDITOR_ID, SignupChips } from '@/components/signup-chips';
import {
  INDIGO_LINK,
  INDIGO_TINT,
  SignupPasswordBlock,
  SignupReferralBlock,
  defaultReferralDeps,
  useSignupReferral,
  type SignupReferralDeps,
} from '@/components/signup-extras';
import { SignupInviterHero } from '@/components/signup-inviter-hero';
import { SignupPhoneGlass, phoneRefusalMessage } from '@/components/signup-phone-glass';
import { getLanguageInfo } from '@meeshy/shared/utils/languages';

import { auth, isNumberMissing, isPhoneConflict, isVerificationRequired, type PhoneOwnerInfo, type RegisterBody, type RegisterResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { keepChoice as deviceKeepChoice, type KeepChoice } from '@/lib/api/keep-choice';
import { type Country } from '@/lib/countries';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { sessionStore } from '@/lib/api/session';
import { useOnline } from '@/lib/net/online';
import { holdPendingVerification } from '@/lib/pending-verification';
import {
  canSubmit,
  effectiveDisplayName,
  effectiveUsername,
  composeRegisterBody,
  emptySignupForm,
  isEmailValid,
  isPasswordValid,
  isPhoneValid,
  normalizedPhoneDigits,
  PASSWORD_MIN,
  isDisplayNameValid,
  phoneRefusal,
  usernameFieldRefusal,
  displayNameFieldRefusal,
  type SignupFormState,
} from '@/lib/signup-form';
import {
  INITIAL_SIGNUP_PROGRESS,
  identityEditorOpen,
  nextSignupProgress,
  phoneRefusalShown,
  signupPhase,
  signupReady,
  type SignupProgress,
} from '@/lib/view/signup-phases';
import { NAME_MIN_LENGTH } from '@/lib/identity-bounds';
import { placeSignupFailure, usernameRefusalMessage, type SignupFeedback, type SignupField } from '@/lib/view/auth-feedback';
import { forgetReferralCode } from '@/lib/view/referral-memory';
import { landingAfterSession, safeNextPath, sessionNextPath } from '@/lib/session-guard';
import { appInstitutionalHref } from '@/lib/institutional-href';
import { Link, href, navigate } from '@/routes/route-table';

export type { SignupReferralDeps } from '@/components/signup-extras';

/**
 * L'ÉCRAN D'INSCRIPTION (#5555), EN PHASES VIVANTES (#8288), ÉPURÉ (#23998,
 * D-252) — directive porteur 2026-12-15 : « le chemin le plus court avec le
 * plus d'information », « éviter trop d'information ».
 *
 * 1. le téléphone en verre liquide qui ondule à la frappe, et son pays —
 *    REQUIS (#9343) : rien ne le passe, son refus se dit sous le champ ;
 * 2. l'adresse, qui paraît à un numéro plausible ; « adresse déjà prise »
 *    (#8216) se dit et se résout SOUS elle ;
 * 3. deux puces, `@pseudo` et la langue de lecture (`signup-chips.tsx`) : ce
 *    que le compte sera, modifiable d'un toucher — la première ouvre le nom
 *    affiché, le pseudo et le mot de passe facultatif, et s'ouvre d'elle-même
 *    quand un de ces champs porte un refus ;
 * 4. UN bouton, « Créer mon compte » : il crée le compte, ouvre la session et mène
 *    à l'application.
 *
 * AUCUNE note permanente sous un champ : seul un REFUS s'y dit. La preuve de
 * l'adresse n'est plus une étape de cet écran — l'onboarding la propose
 * (`EmailCard`) et le compte s'utilise pendant son délai de grâce (#8238) ;
 * un compte créé SANS session va saisir son code sur `/auth/verify-email`.
 *
 * La loi des phases est `lib/view/signup-phases.ts` ; ici, sa mémoire et ses
 * observations.
 */

/** Le consentement légal : les deux documents sont des liens DANS la phrase, nommés une seule fois (épure #17666). */
function LegalConsent({ language }: { readonly language: InterfaceLanguage }) {
  const parts = translate(language, 'signup.legal', { terms: '{terms}', privacy: '{privacy}' }).split(/(\{terms\}|\{privacy\})/u);
  return (
    <>
      {parts.map((part, index) =>
        part === '{terms}' || part === '{privacy}' ? (
          <a
            key={index}
            href={appInstitutionalHref(part === '{terms}' ? 'terms' : 'privacy')}
            className={`font-bold underline ${INDIGO_LINK}`}
          >
            {translate(language, part === '{terms}' ? 'signup.legal.terms' : 'signup.legal.privacy')}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

const EMPTY_FEEDBACK: SignupFeedback = {
  fieldErrors: {},
  bannerError: null,
  showSignIn: false,
  usernameSuggestions: [],
  emailOwner: null,
};

/** `SignupField` énumère ce que la PASSERELLE peut refuser ; le focus couvre
 * aussi le code de parrainage, qu'elle ne refuse jamais. */
type FocusedField = SignupField | 'referral' | null;

/**
 * OÙ MÈNE UN COMPTE QUI VIENT D'ÊTRE CRÉÉ (#5561, #8288).
 *
 * Avec un `next` sûr — l'invitation d'où l'on s'est inscrit —, l'invitation :
 * c'est la raison pour laquelle ce compte existe. Sans lui, l'ONBOARDING
 * (notifications, contacts, photo, preuve de l'adresse) : un compte sans code
 * s'utilise pendant son délai de grâce (#8238) — l'écran du code n'est pas
 * une étape de l'inscription.
 */
export function landingAfterRegistration(input: { readonly next: string | null }): string {
  return sessionNextPath(input.next) ?? href('onboarding');
}

/** `next` lu sur l'ADRESSE plutôt que par `useSearch()` : l'écran est monté
 * tel quel par ses témoins, hors du routeur. */
function nextFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('next');
}

function identityBlockerId(form: SignupFormState): string | null {
  if (!isDisplayNameValid(form.displayName) || !isDisplayNameValid(effectiveDisplayName(form))) return 'signup-display-name';
  if (usernameFieldRefusal(form) !== null) return 'signup-username';
  if (!isPasswordValid(form.password)) return 'signup-password';
  return null;
}

/** `POST /auth/register` — injectable pour les témoins, `auth.register` sinon. */
/**
 * LA REPRISE D'UN NUMÉRO RATTACHÉ (#6650) — sa modale et ses textes viennent au conflit, jamais avec l'inscription.
 * La preuve vaut pour CE numéro : changé ensuite, l'inscription part sans elle.
 */
type TransferScreen = typeof import('@/components/phone-transfer-dialog');
type NumberProof = { readonly token: string; readonly phoneNumber: string | undefined; readonly phoneCountryCode: string | undefined };

const INVALID_TRANSFER_TOKEN = 'INVALID_TRANSFER_TOKEN';

export type SignupRegister = (body: RegisterBody) => Promise<ApiResult<RegisterResponseData>>;

export default function SignupScreen({
  referralDeps = defaultReferralDeps,
  register = auth.register,
  magicLinkDeps,
  keepChoice = deviceKeepChoice,
  phoneTransferDeps,
}: {
  readonly referralDeps?: SignupReferralDeps;
  readonly register?: SignupRegister;
  /** La demande du lien de connexion d'une adresse déjà utilisée (#8216). */
  readonly magicLinkDeps?: MagicLinkPanelDeps;
  /** Pose « Rester connecté » sur la session du compte créé (#24012). */
  readonly keepChoice?: KeepChoice;
  readonly phoneTransferDeps?: PhoneTransferDeps;
} = {}) {
  const session = useStore(sessionStore, (s) => s.session);
  const online = useOnline();
  const locale = typeof navigator === 'object' && typeof navigator.language === 'string' ? navigator.language : 'fr-FR';

  const [form, setForm] = useState<SignupFormState>(() => emptySignupForm(locale));
  const [focused, setFocused] = useState<FocusedField>(null);
  const [feedback, setFeedback] = useState<SignupFeedback>(EMPTY_FEEDBACK);
  /** L'adresse que la passerelle a refusée comme DÉJÀ UTILISÉE (#8216). */
  const [takenEmail, setTakenEmail] = useState<string | null>(null);
  /** Non nul : le lien de connexion part vers cette adresse (#8216). */
  const [signInLinkEmail, setSignInLinkEmail] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{ readonly owner: PhoneOwnerInfo; readonly expired: boolean; readonly screen: TransferScreen } | null>(null);
  const lastTransfer = useRef<{ readonly owner: PhoneOwnerInfo; readonly screen: TransferScreen } | null>(null);
  const numberProof = useRef<NumberProof | null>(null);
  /* COMPTE NÉ SANS LE NUMÉRO REPRIS (#26845) — l'arrivée attend que ce soit lu. */
  const [NotMoved, setNotMoved] = useState<TransferScreen | null>(null);
  const [isSubmitting, setSubmitting] = useState(false);
  /** La zone que la puce `@pseudo` replie a été DEMANDÉE (#23998). */
  const [isIdentityRequested, setIdentityRequested] = useState(false);
  /** « Rester connecté » (#24012, D-253) — cochée par défaut. */
  const [keepSignedIn, setKeepSignedIn] = useState(true);
  const [isShowingCountrySheet, setShowingCountrySheet] = useState(false);
  const [isShowingLanguageSheet, setShowingLanguageSheet] = useState(false);
  const referral = useSignupReferral(referralDeps);
  const interfaceLanguage = useInterfaceLanguage();

  /** Le champ du numéro a été QUITTÉ avec une saisie, ou un envoi tenté :
   * son refus se dit désormais sous lui (#9343, `phoneRefusalShown`). */
  const [isPhoneChecked, setPhoneChecked] = useState(false);
  const phoneInput = useRef<HTMLInputElement>(null);
  const [phoneFocusRequest, setPhoneFocusRequest] = useState(0);
  useEffect(() => {
    if (phoneFocusRequest > 0) phoneInput.current?.focus();
  }, [phoneFocusRequest]);
  const [isEmailChecked, setEmailChecked] = useState(false);
  const [isIdentityChecked, setIdentityChecked] = useState(false);
  const [blockerFocus, setBlockerFocus] = useState<{ readonly id: string; readonly request: number } | null>(null);
  useEffect(() => {
    if (blockerFocus !== null) document.getElementById(blockerFocus.id)?.focus();
  }, [blockerFocus]);

  /** Un compte créé par cet écran AUTHENTIFIE déjà (#4264) : sans ce drapeau,
   * l'effet ci-dessous mènerait à `list` avant l'onboarding. */
  const [justRegistered, setJustRegistered] = useState(false);
  const [next] = useState(nextFromLocation);
  const safeNext = safeNextPath(next);

  /** CE QUI EST PARU — dérivé pendant le rendu, monotone (`signup-phases.ts`). */
  const [progress, setProgress] = useState<SignupProgress>(INITIAL_SIGNUP_PROGRESS);
  const nextProgress = nextSignupProgress(progress, {
    phoneGiven: isPhoneValid(form.phoneDigits),
    emailValid: isEmailValid(form.email),
  });
  if (nextProgress !== progress) setProgress(nextProgress);
  useEffect(() => {
    if (session.status === 'authenticated' && !justRegistered) navigate(landingAfterSession(next, href('list')), true);
  }, [session.status, justRegistered, next]);

  function patch(fields: Partial<SignupFormState>) {
    setForm((current) => ({ ...current, ...fields }));
  }

  const formReady = canSubmit(form) && online;
  const ready = signupReady({ progress, formReady });
  const phase = signupPhase(progress);

  function handlePrimary(event?: FormEvent) {
    event?.preventDefault();
    if (isSubmitting) return;
    if (!ready) {
      refuseFirstBlocker();
      return;
    }
    void createAccount();
  }

  function focusBlocker(id: string) {
    setBlockerFocus((current) => ({ id, request: (current?.request ?? 0) + 1 }));
  }

  function refuseFirstBlocker() {
    if (refuseWithoutPhone()) return;
    if (!isEmailValid(form.email)) {
      setEmailChecked(true);
      focusBlocker('signup-email');
      return;
    }
    setIdentityChecked(true);
    setIdentityRequested(true);
    const identityBlocker = identityBlockerId(form);
    if (identityBlocker !== null) focusBlocker(identityBlocker);
  }

  /** Les deux gestes qui créent un compte passent par ICI : aucun ne part
   * sans numéro plausible (#9343) — « Ce n'est pas moi » compris, qui ne
   * consulte pas le bouton principal. Le refus se dit, la main va au champ. */
  function refuseWithoutPhone(): boolean {
    if (isPhoneValid(form.phoneDigits)) return false;
    setPhoneChecked(true);
    setPhoneFocusRequest((n) => n + 1);
    return true;
  }

  /**
   * CRÉE LE COMPTE — la MÊME inscription pour « Créer mon compte » et pour « Ce
   * n'est pas moi » (#8214, `claimEmail`). Une réponse AVEC session entre
   * aussitôt ; une réponse SANS session (revendication, passerelle
   * antérieure) va saisir son code sur `/auth/verify-email`, la machine du
   * code — le jeton d'attente retenu en mémoire vive (#8083), jamais le mot
   * de passe : il est déjà enregistré sur le compte (#8055).
   */
  async function openTransfer(owner: PhoneOwnerInfo, expired: boolean) {
    try {
      const screen = await import('@/components/phone-transfer-dialog');
      await screen.preparePhoneTransfer(interfaceLanguage);
      lastTransfer.current = { owner, screen };
      setTransfer({ owner, expired, screen });
    } catch {
      /* Sans réseau pour la chercher, le refus reste dit sous le numéro. */
    }
  }

  async function createAccount({ claimEmail = false }: { readonly claimEmail?: boolean } = {}) {
    if (refuseWithoutPhone()) return;
    const body = composeRegisterBody(form, { referralCode: referral.code });
    const held = numberProof.current;
    const proof = held !== null && held.phoneNumber === body.phoneNumber && held.phoneCountryCode === body.phoneCountryCode ? held : null;
    if (claimEmail && proof !== null && lastTransfer.current !== null) {
      setFeedback({ ...feedback, bannerError: lastTransfer.current.screen.claimWithTransferRefusal(interfaceLanguage) });
      return;
    }
    setSubmitting(true);
    setFeedback(EMPTY_FEEDBACK);
    /* La session que `auth.register` établit REND le magasin « connecté »
       AVANT la suite de cet `await` : l'effet de redirection doit déjà
       savoir que c'est cet écran qui l'a ouverte, sinon il mène à la liste
       au lieu de l'onboarding (#8288). */
    setJustRegistered(true);

    const result = await register({
      ...body,
      ...(claimEmail ? { claimEmail: true as const } : {}),
      ...(proof === null ? {} : { phoneTransferToken: proof.token }),
    });
    setSubmitting(false);

    if (!result.ok || isPhoneConflict(result.data)) setJustRegistered(false);
    if (!result.ok && result.code === INVALID_TRANSFER_TOKEN && lastTransfer.current !== null) {
      numberProof.current = null;
      setFeedback(placeSignupFailure({ kind: 'phone-conflict' }, interfaceLanguage));
      void openTransfer(lastTransfer.current.owner, true);
      return;
    }
    if (!result.ok) {
      const placed = placeSignupFailure(result, interfaceLanguage);
      setFeedback(placed);
      setTakenEmail(placed.showSignIn ? form.email : null);
      return;
    }
    if (isPhoneConflict(result.data)) {
      setFeedback(placeSignupFailure({ kind: 'phone-conflict' }, interfaceLanguage));
      void openTransfer(result.data.phoneOwnerInfo, false);
      return;
    }
    numberProof.current = null;
    /* LE PARRAINAGE EST NOUÉ PAR LA CRÉATION DU COMPTE (#8058) : le code a
       servi, il est OUBLIÉ — sinon il se rattacherait à une inscription
       suivante sur ce navigateur. */
    forgetReferralCode();
    setTakenEmail(null);
    if (isVerificationRequired(result.data)) {
      const { email, accountCreated, pendingSessionToken } = result.data;
      holdPendingVerification({ email, accountCreated, keepsSession: keepSignedIn, ...(pendingSessionToken !== undefined ? { pendingSessionToken } : {}) });
      navigate(href('verifyEmail', undefined, { email, ...(safeNext !== null ? { next: safeNext } : {}) }));
      return;
    }
    keepChoice(keepSignedIn);
    if (proof !== null && lastTransfer.current !== null && isNumberMissing(result.data)) {
      setNotMoved(lastTransfer.current.screen);
      return;
    }
    navigate(landingAfterRegistration({ next }), true);
  }

  const isEmailTaken = feedback.showSignIn && takenEmail === form.email;
  const emailError = isEmailTaken
    ? translate(interfaceLanguage, 'signup.emailTaken.message')
    : feedback.showSignIn
      ? undefined
      : (feedback.fieldErrors.email ??
        (isEmailChecked && !isEmailValid(form.email) ? translate(interfaceLanguage, 'magicLink.email.invalid') : undefined));
  const typedEmail = isEmailValid(form.email) ? form.email.trim() : undefined;
  const loginSearch = { next: safeNext ?? undefined, email: typedEmail };
  const phoneRefusalNow = phoneRefusal(form.phoneDigits);
  const phoneError =
    feedback.fieldErrors.phoneNumber ??
    (phoneRefusalNow !== null && phoneRefusalShown({ refusal: phoneRefusalNow, checked: isPhoneChecked, progress })
      ? phoneRefusalMessage(interfaceLanguage, phoneRefusalNow)
      : undefined);
  const usernameRefusal = usernameFieldRefusal(form);
  const usernameError =
    feedback.fieldErrors.username ?? (usernameRefusal !== null ? usernameRefusalMessage(interfaceLanguage, usernameRefusal) : undefined);
  const displayNameError =
    feedback.fieldErrors.displayName ??
    (displayNameFieldRefusal(form) !== null ? translate(interfaceLanguage, 'signup.username.tooShort', { min: String(NAME_MIN_LENGTH) }) : undefined);
  const passwordError =
    feedback.fieldErrors.password ??
    (isIdentityChecked && !isPasswordValid(form.password)
      ? translate(interfaceLanguage, 'signup.username.tooShort', { min: String(PASSWORD_MIN) })
      : undefined);
  const language = getLanguageInfo(form.systemLanguage);
  /** Un refus REPLIÉ serait un bouton éteint sans raison lisible : la zone
   * s'ouvre d'elle-même tant qu'un de ses champs en porte un. */
  const isEditingIdentity = identityEditorOpen({
    requested: isIdentityRequested,
    refused:
      usernameError !== undefined ||
      displayNameError !== undefined ||
      passwordError !== undefined ||
      feedback.usernameSuggestions.length > 0,
  });
  const identityEditor = useLayerPresence(isEditingIdentity || null);

  if (signInLinkEmail !== null) {
    return (
      <AuthColumn className="min-h-0">
        <AuthHeader back="login" backSearch={loginSearch} />
        <MagicLinkPanel
          deps={{ ...(magicLinkDeps ?? defaultMagicLinkDeps), keepChoice }}
          rememberDevice={keepSignedIn}
          next={next}
          initialEmail={signInLinkEmail}
          sendOnMount
          onCancel={() => setSignInLinkEmail(null)}
        />
      </AuthColumn>
    );
  }

  return (
    <AuthColumn className="min-h-0">
      <AuthHeader back="login" backSearch={loginSearch} />

      <div className="min-h-0 flex-1 overflow-y-auto px-6" data-signup-phase={phase}>
        <SignupInviterHero language={interfaceLanguage} hero={referral.hero} />
        <form id="signup-form" onSubmit={handlePrimary} noValidate>
          <div className="grid gap-2 pt-4 pb-8">
            <h1 className="text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
              {translate(interfaceLanguage, 'signup.title')}
            </h1>
          </div>

          <div className="grid gap-6 pb-6">
            {/* PHASE 1 — LE TÉLÉPHONE D'ABORD (#8288), REQUIS (#9343). */}
            <SignupPhoneGlass
              language={interfaceLanguage}
              locale={locale}
              country={form.country}
              phoneDigits={form.phoneDigits}
              onPhoneDigits={(phoneDigits) => patch({ phoneDigits })}
              onOpenCountry={() => setShowingCountrySheet(true)}
              focused={focused === 'phoneNumber'}
              onFocus={() => setFocused('phoneNumber')}
              onBlur={() => {
                setFocused(null);
                if (normalizedPhoneDigits(form.phoneDigits) !== '') setPhoneChecked(true);
              }}
              error={phoneError}
              inputRef={phoneInput}
            />

            {/* PHASE 2 — L'ADRESSE PARAÎT. `aria-invalid` suit le REFUS. */}
            <RungReveal shown={progress.emailShown}>
              <Field
                id="signup-email"
                label={translate(interfaceLanguage, 'signup.email.label')}
                tint={INDIGO_TINT}
                focused={focused === 'email'}
                error={emailError}
              >
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={form.email}
                    onInput={(e) => patch({ email: e.currentTarget.value })}
                    onFocus={() => setFocused('email')}
                    onBlur={() => setFocused(null)}
                    placeholder={translate(interfaceLanguage, 'signup.email.placeholder')}
                    className="w-full bg-transparent py-3 text-input outline-none"
                    style={{ color: 'var(--color-ios-ink)' }}
                    aria-describedby={describedBy}
                    aria-invalid={emailError !== undefined}
                  />
                )}
              </Field>
              {isEmailTaken && typedEmail !== undefined ? (
                <div className="grid gap-3 pt-3">
                  <EmailTakenActions
                    email={typedEmail}
                    owner={feedback.emailOwner}
                    language={interfaceLanguage}
                    linkClassName={INDIGO_LINK}
                    isClaiming={isSubmitting}
                    onSendLink={() => setSignInLinkEmail(typedEmail)}
                    onClaim={() => void createAccount({ claimEmail: true })}
                  />
                </div>
              ) : null}
            </RungReveal>

            {/* PHASE 3 — DEUX PUCES (#23998) : ce que le compte sera, et la
                zone qui ne se déplie que pour le changer. */}
            <RungReveal shown={progress.identityShown}>
                <SignupChips
                  language={interfaceLanguage}
                  username={effectiveUsername(form)}
                  isEditingIdentity={isEditingIdentity}
                  onToggleIdentity={() => setIdentityRequested((requested) => !requested)}
                  readingLanguage={{ code: language.code, name: language.nativeName ?? language.name, flag: language.flag }}
                  onChooseLanguage={() => setShowingLanguageSheet(true)}
                />

                {identityEditor.value !== null ? (
                  <div id={SIGNUP_IDENTITY_EDITOR_ID} className="grid gap-4 signup-spring" data-signup-identity-editor {...layerMotion(identityEditor.leaving, INFORM_FADE)}>
                    <DerivedIdentity
                      language={interfaceLanguage}
                      framed={false}
                      username={form.username ?? effectiveUsername(form)}
                      displayName={form.displayName ?? effectiveDisplayName(form)}
                      usernamePlaceholder={effectiveUsername({ ...form, username: null })}
                      displayNamePlaceholder={effectiveDisplayName({ ...form, displayName: null })}
                      onUsernameChange={(username) => patch({ username })}
                      onDisplayNameChange={(displayName) => patch({ displayName })}
                      tint={INDIGO_TINT}
                      focusedField={focused === 'username' || focused === 'displayName' ? focused : null}
                      onFocus={(field) => setFocused(field)}
                      onBlur={() => setFocused(null)}
                      usernameError={usernameError}
                      displayNameError={displayNameError}
                      suggestions={feedback.usernameSuggestions}
                    />
                    <SignupPasswordBlock
                      language={interfaceLanguage}
                      password={form.password}
                      onPassword={(password) => patch({ password })}
                      focused={focused === 'password'}
                      onFocus={() => setFocused('password')}
                      onBlur={() => setFocused(null)}
                      error={passwordError}
                    />
                  </div>
                ) : null}

                <SignupReferralBlock
                  language={interfaceLanguage}
                  referral={referral}
                  focused={focused === 'referral'}
                  onFocus={() => setFocused('referral')}
                  onBlur={() => setFocused(null)}
                />
            </RungReveal>
          </div>
        </form>

        <div className="grid gap-6 pb-8">
          {!online ? (
            <p
              role="status"
              data-signup-offline
              className="rounded-field px-4 py-2 text-center text-caption"
              {...layerMotion(false, { '--layer-shift': '0 -6px', backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink-2)' } as CSSProperties)}
            >
              {translate(interfaceLanguage, 'signup.offline')}
            </p>
          ) : null}

          {feedback.bannerError !== null ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-field-ios p-3"
              {...layerMotion(false, { '--layer-shift': '0 -6px', backgroundColor: 'color-mix(in srgb, var(--ios-error) 12%, transparent)' } as CSSProperties)}
            >
              <Glyph name="warningCircle" size={18} style={{ color: 'var(--ios-error)', flexShrink: 0 }} />
              <p className="text-caption" style={{ color: 'var(--ios-error)' }}>
                {feedback.bannerError}
              </p>
            </div>
          ) : null}

          <RungReveal shown={progress.identityShown}>
            <KeepSignedIn language={interfaceLanguage} checked={keepSignedIn} onChange={setKeepSignedIn} />
          </RungReveal>

          {/* « CRÉER MON COMPTE » — le SEUL bouton (#23998) : présent dès
              l'ouverture, actif dès les puces. */}
          <AuthSubmitButton
            form="signup-form"
            marker={{ 'data-signup-primary': 'signup' }}
            disabled={!ready}
            isSubmitting={isSubmitting}
            label={translate(interfaceLanguage, 'signup.submit')}
            busyLabel={translate(interfaceLanguage, 'signup.submit.busy')}
            background="linear-gradient(90deg, var(--ios-indigo-500), var(--ios-indigo-700))"
            {...(online ? { onInactivePress: refuseFirstBlocker } : {})}
            {...(phoneError === undefined ? {} : { describedBy: 'signup-phone-error' })}
          />

          <p data-signup-legal className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
            <LegalConsent language={interfaceLanguage} />
          </p>

          {/* UNE SORTIE, pas un champ (#6405) : dite dès la première seconde. */}
          <Link
            to="login"
            search={loginSearch}
            replace
            data-signup-login
            className={`btn-press inline-flex items-center justify-self-center text-title font-semibold ${INDIGO_LINK}`}
            style={{ minHeight: 44 }}
          >
            {translate(interfaceLanguage, 'signup.haveAccount')}
          </Link>
        </div>
        <AuthSiteFooter omit={['terms', 'privacy']} />
      </div>

      {transfer !== null ? (
        <transfer.screen.PhoneTransferDialog
          language={interfaceLanguage}
          owner={transfer.owner}
          expired={transfer.expired}
          online={online}
          request={{
            phoneNumber: normalizedPhoneDigits(form.phoneDigits),
            phoneCountryCode: form.country.id,
            pendingUsername: effectiveUsername(form),
            pendingEmail: form.email.trim().toLowerCase(),
          }}
          deps={phoneTransferDeps}
          onProven={(token) => {
            numberProof.current = { token, phoneNumber: normalizedPhoneDigits(form.phoneDigits), phoneCountryCode: form.country.id };
            setTransfer(null);
            void createAccount();
          }}
          onClose={() => {
            setTransfer(null);
            setPhoneFocusRequest((n) => n + 1);
          }}
        />
      ) : null}

      {NotMoved !== null ? (
        <NotMoved.PhoneNotMovedDialog language={interfaceLanguage} onAdd={() => navigate(href('profile'), true)} onContinue={() => navigate(landingAfterRegistration({ next }), true)} />
      ) : null}

      {isShowingCountrySheet ? (
        <CountrySheet
          selected={form.country.id}
          onSelect={(country: Country) => {
            patch({ country });
            setShowingCountrySheet(false);
          }}
          onClose={() => setShowingCountrySheet(false)}
        />
      ) : null}

      {isShowingLanguageSheet ? (
        <LanguageSheet
          onSelect={(code) => {
            patch({ systemLanguage: code });
            setShowingLanguageSheet(false);
          }}
          onClose={() => setShowingLanguageSheet(false)}
        />
      ) : null}
    </AuthColumn>
  );
}
