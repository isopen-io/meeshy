import { usernameMaxLength, usernameMinLength } from '@meeshy/shared/types/api-schemas/auth';
import type { UsernameRefusal } from '@meeshy/shared/utils/username-rule';

import { translate } from '../i18n-catalog';
import type { InterfaceLanguage } from '../interface-language';

import { decodeEmailOwner, type EmailOwner } from '../api/email-owner';
import type { ApiFailure, ApiResult } from '../api/http';
import { provenSessionOf } from '../api/proven-session';
import type { VerifyEmailData } from '../api/verify-email';

/**
 * LE PLACEMENT D'UN REFUS DE CONNEXION / D'INSCRIPTION (#5555, E5) — pur,
 * miroir de `SignupViewModel.applyRejection` / `field(forServerName:)` /
 * `field(forCode:)` (`apps/ios/Meeshy/Features/Auth/Signup/SignupViewModel.swift`).
 *
 * Les textes utilisateur sont RANGÉS ici, jamais dans l'écran, qui ne fait que
 * les poser au bon endroit. La CONNEXION (101w) puis l'INSCRIPTION (102w)
 * servent désormais leur prose depuis le catalogue i18n (`login.error.*`,
 * `signup.error.*`), suivant la langue d'interface comme le reste de l'écran ;
 * Le lien magique (103w) puis le mot de passe oublié (104w) servent à leur tour
 * leur prose depuis le catalogue ; les flux encore non migrés (vérification,
 * réinitialisation) gardent leurs littéraux français, à traiter un écran par
 * lot. Un refus qu'aucun champ ne porte ne rend JAMAIS `failure.error` brut au
 * bandeau (#5325) : ce champ porte, sur la passerelle réelle, soit un nom de
 * classe humanisé (« User Locked Error »), soit une chaîne machine
 * (`RATE_LIMIT_EXCEEDED`), jamais une phrase destinée à un lecteur.
 */

export type SignupField = 'username' | 'displayName' | 'email' | 'phoneNumber' | 'password';

export type SignupFeedback = {
  readonly fieldErrors: Partial<Record<SignupField, string>>;
  readonly bannerError: string | null;
  /** Vrai quand le serveur a répondu `EMAIL_TAKEN` : l'écran offre alors,
   * sous le champ, « Recevoir un lien de connexion » à cette adresse et
   * « Mot de passe oublié ? » (#8216, miroir `emailAlreadyRegistered`). */
  readonly showSignIn: boolean;
  /**
   * Les pseudos LIBRES à proposer quand celui qu'on envoyait est pris (#6479).
   *
   * Vide partout ailleurs. Ce refus est la contrepartie assumée d'ENVOYER le
   * pseudo : la passerelle ne renomme plus personne dans son dos, donc elle
   * refuse — et servir trois valeurs libres est ce qui empêche ce refus d'être
   * un mur.
   */
  readonly usernameSuggestions: readonly string[];
  /** Le détenteur MASQUÉ de l'adresse d'un `EMAIL_TAKEN` (#8214) — l'écran
   * demande alors « Est-ce vous ? ». `null` partout ailleurs, et sur une
   * passerelle qui ne le sert pas encore. */
  readonly emailOwner: EmailOwner | null;
};

/** Le conflit de numéro (`register.ts:301-331`) — AUCUN champ HTTP ne le
 * porte, c'est la BRANCHE de succès `phoneOwnershipConflict` qui le signale ;
 * l'écran le distingue donc AVANT d'appeler ce module. */
export type PhoneConflict = { readonly kind: 'phone-conflict' };

const EMAIL_TAKEN_CODE = 'EMAIL_TAKEN';
const VALIDATION_ERROR_CODE = 'VALIDATION_ERROR';

/**
 * LA RÈGLE DU PSEUDO, dite au lecteur (#8082) — sous le champ pendant la
 * saisie, et à la place du texte d'Ajv quand la passerelle refuse le pseudo.
 * Les bornes sont LUES sur le schéma partagé, jamais recopiées.
 */
export function usernameRefusalMessage(language: InterfaceLanguage, refusal: UsernameRefusal): string {
  switch (refusal) {
    case 'too-long':
      return translate(language, 'signup.username.tooLong', { max: String(usernameMaxLength) });
    case 'too-short':
      return translate(language, 'signup.username.tooShort', { min: String(usernameMinLength) });
    case 'invalid-characters':
      return translate(language, 'signup.username.invalidCharacters');
  }
}

const USERNAME_TAKEN_CODE = 'USERNAME_TAKEN';
const PHONE_INVALID_CODE = 'PHONE_INVALID';

/** Le repli générique des trois flux neufs (#5816) — `MagicLinkView.swift`'s
 * `auth.magiclink.error.generic` : « Une erreur est survenue. Veuillez
 * réessayer. », le code/statut adjoint entre parenthèses (#5325). */
const AUTH_GENERIC_FAILURE_MESSAGE = 'Une erreur est survenue. Veuillez réessayer.';

/**
 * Le champ SERVEUR → la saisie qui le porte à l'écran — miroir EXACT de
 * `SignupViewModel.field(forServerName:)`. `username`/`firstName`/`lastName`
 * atterrissent tous sous le NOM AFFICHÉ : depuis #5218 le client ne les
 * envoie plus, la passerelle les DÉRIVE de `displayName`.
 */
function fieldForServerName(name: string): SignupField | null {
  switch (name) {
    /**
     * `username` a sa PROPRE saisie depuis #6479 — il ne se replie plus sur le
     * nom affiché. L'écran montre le pseudo qu'il va créer et l'ENVOIE ; un
     * refus qui le vise doit donc se poser SOUS lui, sinon le message accuse
     * un champ que l'utilisateur n'a pas touché.
     */
    case 'username':
      return 'username';
    case 'displayName':
    case 'firstName':
    case 'lastName':
      return 'displayName';
    case 'email':
      return 'email';
    case 'phoneNumber':
    case 'phoneCountryCode':
      return 'phoneNumber';
    case 'password':
      return 'password';
    default:
      return null;
  }
}

/** Le champ qu'un CODE vise, quand la charge ne nomme pas de champ — miroir
 * `SignupViewModel.field(forCode:)`. */
function fieldForCode(code: string | undefined): SignupField | null {
  switch (code) {
    case EMAIL_TAKEN_CODE:
      return 'email';
    case USERNAME_TAKEN_CODE:
      return 'displayName';
    case PHONE_INVALID_CODE:
      return 'phoneNumber';
    default:
      return null;
  }
}

function rejectionBannerMessage(failure: ApiFailure, language: InterfaceLanguage): string {
  const supportCode = failure.code ?? String(failure.status);
  return translate(language, 'signup.error.generic', { code: supportCode });
}

/**
 * Le délai RÉEL d'un 429 à l'inscription (#5912) — jamais « dans un instant »
 * (faux, l'attente mesurée est de cinq minutes) ni `RATE_LIMIT_EXCEEDED` (un
 * jeton machine servi à un lecteur humain, alors que le fichier applique déjà
 * la règle inverse pour la connexion et le mot de passe oublié).
 *
 * Composé depuis `failure.retryAfter` — jamais un texte en dur — pour que le
 * message ne puisse pas mentir si la fenêtre du limiteur change côté serveur.
 * Repli SEULEMENT si la passerelle omet le champ (ne devrait pas arriver sur
 * la vraie 429 de `createRegisterRateLimiter`, `rate-limiter.ts:307`).
 */
function signupRateLimitedMessage(retryAfter: number | undefined, language: InterfaceLanguage): string {
  if (retryAfter === undefined || retryAfter <= 0) {
    return translate(language, 'signup.error.rateLimited');
  }
  const minutes = Math.ceil(retryAfter / 60);
  return minutes <= 1
    ? translate(language, 'signup.error.rateLimitedIn.one')
    : translate(language, 'signup.error.rateLimitedIn.other', { minutes: String(minutes) });
}

/**
 * Range un refus là où l'utilisateur le cherchera : sous le champ qu'il
 * vise, ou dans le bandeau quand il n'en vise aucun.
 *
 * `failure.field` (une seule clé — la passerelle ne sert qu'UN champ par
 * refus, `register.ts:401-407`/`409`) prime sur le CODE : un `field` explicite
 * dit exactement quelle saisie corriger, un code seul (`PHONE_INVALID`) est
 * le repli quand la validation a échoué avant d'atteindre la couche qui pose
 * `field`.
 *
 * LES TEXTES SUIVENT LA LANGUE D'INTERFACE (102w) — même défaut que la
 * connexion en 101w : l'écran d'inscription est entièrement traduit
 * (`signup.*`), mais ce module rendait sa prose d'échec (hors ligne, conflit
 * de numéro, règle du pseudo, 429, refus générique) en français brut. La
 * `language` descend donc jusqu'ici, et chaque texte passe par
 * `translate(language, 'signup.error.*')` ; le `code` d'assistance et le
 * nombre de minutes voyagent en paramètres, jamais concaténés.
 */
export function placeSignupFailure(failure: ApiFailure | PhoneConflict, language: InterfaceLanguage): SignupFeedback {
  // Un seul prédicat, `in` sur `failure` DIRECTEMENT : `ApiFailure` ne déclare
  // aucune clé `kind`, donc TypeScript narrowe le reste de la fonction à
  // `ApiFailure` après ce retour anticipé — un `&&` composé ne l'aurait pas
  // fait aussi proprement.
  if ('kind' in failure) {
    return {
      fieldErrors: { phoneNumber: translate(language, 'signup.error.phoneConflict') },
      bannerError: null,
      showSignIn: false,
      usernameSuggestions: [],
      emailOwner: null,
    };
  }

  const showSignIn = failure.code === EMAIL_TAKEN_CODE;
  const emailOwner = showSignIn ? decodeEmailOwner(failure.emailOwner) : null;

  if (failure.status === 0) {
    return { fieldErrors: {}, bannerError: translate(language, 'signup.error.offline'), showSignIn, usernameSuggestions: [], emailOwner };
  }

  // Avant le calcul de `field` : un 429 ne vise aucune saisie à corriger, et
  // `RATE_LIMIT_EXCEEDED` ne matche `fieldForCode` sur AUCUN cas — sans ce
  // retour anticipé il tombait déjà au bandeau générique, juste avec le
  // mauvais texte (#5912).
  if (failure.status === 429) {
    return {
      fieldErrors: {},
      bannerError: signupRateLimitedMessage(failure.retryAfter, language),
      showSignIn: false,
      usernameSuggestions: [],
      emailOwner: null,
    };
  }

  const field = (failure.field !== undefined ? fieldForServerName(failure.field) : null) ?? fieldForCode(failure.code);

  if (field !== null) {
    return {
      fieldErrors: { [field]: fieldMessage(field, failure, language) },
      bannerError: null,
      showSignIn,
      usernameSuggestions: failure.suggestions ?? [],
      emailOwner,
    };
  }

  // Un refus qu'aucun champ ne porte doit rester VISIBLE : sans ce repli, un
  // code inconnu effacerait le formulaire de toute trace de l'échec.
  return { fieldErrors: {}, bannerError: rejectionBannerMessage(failure, language), showSignIn, usernameSuggestions: [], emailOwner };
}

/**
 * Le texte posé sous un champ. Un refus de SCHÉMA sur le pseudo porte la
 * phrase d'Ajv (« body/username must NOT have more than 16 characters ») —
 * anglaise, technique : la règle du pseudo la remplace (#8082).
 */
function fieldMessage(field: SignupField, failure: ApiFailure, language: InterfaceLanguage): string {
  if (field === 'username' && failure.code === VALIDATION_ERROR_CODE) {
    return translate(language, 'signup.error.usernameRule', {
      min: String(usernameMinLength),
      max: String(usernameMaxLength),
    });
  }
  return failure.error;
}

// --- Connexion ---------------------------------------------------------

export type LoginFeedback = { readonly message: string };

/** L'horloge et le fuseau du texte de verrou — épinglés par un témoin, ceux du navigateur sinon. */
export type LockClock = { readonly now?: Date; readonly timeZone?: string };

/**
 * LA FIN DU VERROU, DITE À L'HEURE (#25978) — `lockedUntil` du `423`, au format
 * de la langue d'interface et au fuseau du navigateur : l'heure seule le jour
 * même, la date avec elle un autre jour. Absente, illisible ou déjà passée, le
 * texte reste celui d'avant (une passerelle ancienne n'en sert aucune).
 */
function lockedText(lockedUntil: string | undefined, language: InterfaceLanguage, { now = new Date(), timeZone }: LockClock): string {
  const end = lockedUntil === undefined ? Number.NaN : Date.parse(lockedUntil);
  if (!Number.isFinite(end) || end <= now.getTime()) return translate(language, 'login.error.locked');
  const zone = timeZone === undefined ? {} : { timeZone };
  const dayOf = (instant: Date) => new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', ...zone }).format(instant);
  const sameDay = dayOf(now) === dayOf(new Date(end));
  const shape: Intl.DateTimeFormatOptions = sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
  const time = new Intl.DateTimeFormat(language, { ...shape, ...zone }).format(new Date(end));
  return translate(language, 'login.error.lockedUntil', { time });
}

/** Un mot de passe ou un code refusé se dit dans la pastille (#26117) ; ce qui GUIDE — compte verrouillé, compte sans
 * mot de passe — reste sur le formulaire, le temps d'être suivi. */
export const isCredentialRefusal = (failure: Pick<ApiFailure, 'code' | 'status'>): boolean =>
  failure.code !== 'PASSWORD_NOT_SET' && failure.code !== 'USER_LOCKED' && (failure.code === 'INVALID_CREDENTIALS' || failure.status === 401);

/**
 * Des textes DISTINCTS, composés — jamais `failure.error` brut. Sur la
 * passerelle réelle, ce champ porte un nom de classe humanisé pour un 423
 * (`typedErrorResponse`, « User Locked Error ») ou un jeton machine pour un
 * 429 (`RATE_LIMIT_EXCEEDED`, `rate-limiter.ts:307`), jamais une phrase
 * destinée à un lecteur.
 *
 * 401 et 429 restent neutres. Un compte VERROUILLÉ (423, #4138) et un compte
 * SANS MOT DE PASSE (`PASSWORD_NOT_SET`, #6424) disent, eux, ce qui arrive et
 * quoi faire, comme iOS : la révélation est assumée pour aider la personne
 * légitime (décision porteur #25369, #25972). Le texte du verrou est celui
 * d'iOS (`auth.forgotPassword.error.locked`).
 *
 * LES TEXTES SUIVENT LA LANGUE D'INTERFACE (101w) — l'écran de connexion est
 * entièrement traduit (`login.*`), mais ce bandeau rendait sa prose en
 * français brut : un lecteur anglophone, arabophone… lisait du français sur un
 * échec de connexion. La `language` descend donc jusqu'ici, et chaque branche
 * passe par `translate(language, 'login.error.*')` — le `code` d'assistance
 * voyage en paramètre `{code}` du texte générique, jamais concaténé.
 */
export function placeLoginFailure(failure: ApiFailure, language: InterfaceLanguage, clock: LockClock = {}): LoginFeedback {
  if (failure.status === 0) return { message: translate(language, 'login.error.offline') };
  if (failure.code === 'USER_LOCKED' || failure.status === 423) return { message: lockedText(failure.lockedUntil, language, clock) };
  if (failure.status === 429) return { message: translate(language, 'login.error.rateLimited') };
  if (failure.code === 'PASSWORD_NOT_SET') return { message: translate(language, 'login.error.passwordNotSet') };
  if (isCredentialRefusal(failure)) {
    return { message: translate(language, 'login.error.invalidCredentials') };
  }
  return { message: translate(language, 'login.error.generic', { code: String(failure.code ?? failure.status) }) };
}

// --- Mot de passe oublié (#5816, T5) ------------------------------------

/** `POST /auth/forgot-password` (`password-reset.ts:110-215`) : nominal
 * `data` ABSENT, erreur interne `{ message }` — aucun champ que ce client
 * consulte. */
export type ForgotPasswordData = { readonly message?: string } | undefined;

export type ForgotPasswordOutcome =
  | { readonly kind: 'sent' }
  | { readonly kind: 'invalid-email' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly code: string };

/**
 * `200` ET `404` rendent la MÊME issue — la route ne sert jamais de 404
 * aujourd'hui (§ 3.3 de la spécification), mais un client qui en ferait un
 * texte distinct révélerait l'existence du compte le jour où un proxy ou une
 * version en introduirait un. Cette garde de NON-RÉVÉLATION est le sens du
 * critère (2) : « le MÊME écran pour 200 et 404 ».
 *
 * i18n (104w) : ce résolveur rend des KINDS purs — l'écran traduit, suivant la
 * langue d'interface, comme il le fait déjà pour `offline` et `invalid-email`.
 * Le 429 devient le kind `rate-limited` (COHÉRENCE avec `resolveVerifyEmailOutcome`
 * / `resolveResetPasswordOutcome`, qui distinguent déjà ce kind — ici il était
 * replié dans `failed` avec un littéral français bespoke), et `failed` ne
 * transporte plus que le `code` d'assistance, jamais une phrase française :
 * l'écran compose `forgotPassword.error.generic` avec `{code}`. Les flux verify
 * et reset gardent leur `failed` à message brut, à migrer au lot suivant (105w).
 */
export function resolveForgotPasswordOutcome(result: ApiResult<ForgotPasswordData>): ForgotPasswordOutcome {
  if (result.ok || result.status === 404) return { kind: 'sent' };
  if (result.status === 400) return { kind: 'invalid-email' };
  if (result.status === 429) return { kind: 'rate-limited' };
  if (result.status === 0) return { kind: 'offline' };
  return { kind: 'failed', code: String(result.code ?? result.status) };
}

// --- Validation d'un lien magique (#5816, T5b) --------------------------

export type MagicLinkValidationFeedback = { readonly message: string };

/**
 * UN SEUL texte pour les CINQ phrases anglaises que sert la passerelle
 * (`MagicLinkService.ts:309, 318, 324, 334, 348` : invalide / déjà utilisé /
 * expiré / révoqué) — on ne révèle jamais LEQUEL de ces cas s'est produit,
 * même doctrine que `placeLoginFailure` pour les identifiants.
 *
 * i18n (103w) : chaque texte vient du catalogue (`magicLink.offline`,
 * `magicLink.invalid.title`, `magicLink.error.generic`), jamais d'un littéral
 * français — miroir du motif de `placeLoginFailure` (101w) et
 * `placeSignupFailure` (102w). Le `code` d'assistance voyage en paramètre.
 */
export function placeMagicLinkValidationFailure(
  failure: ApiFailure,
  language: InterfaceLanguage,
): MagicLinkValidationFeedback {
  if (failure.status === 0) return { message: translate(language, 'magicLink.offline') };
  if (failure.status === 400) return { message: translate(language, 'magicLink.invalid.title') };
  return {
    message: translate(language, 'magicLink.error.generic', { code: String(failure.code ?? failure.status) }),
  };
}

// --- Vérification d'e-mail (T-verify, miroir EmailVerificationView.swift) --


export type VerifyEmailOutcome =
  | { readonly kind: 'signed-in' }
  | { readonly kind: 'second-factor' }
  | { readonly kind: 'verified' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'invalid-code' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly code: string };

/**
 * Un code faux ET un code expiré rendent le MÊME 400 côté serveur
 * (`AuthService.verifyEmail`, aucun champ ne les distingue) — un seul texte,
 * même doctrine que `placeMagicLinkValidationFailure`. La branche
 * `alreadyVerified` (magic-link.ts:349-354) est un SUCCÈS, jamais un refus :
 * l'écran affiche le même overlay de confirmation. Une réponse qui porte une
 * SESSION (#8034, contrat #8033) est `signed-in` : l'écran quitte la
 * vérification pour l'accueil, comme après une connexion. Un défi de SECOND
 * FACTEUR est `second-factor` (#10474) : l'écran mène à la saisie du code,
 * jamais à la célébration. La lecture de la réponse est celle de la décision
 * (`provenSessionOf`) : une seule règle.
 *
 * i18n (105w) : ce résolveur rend des KINDS purs — `verifyEmailErrorText`
 * traduit, suivant la langue d'interface, comme il le fait déjà pour
 * `invalid-code`, `offline` et `rate-limited`. Le kind `failed` ne transporte
 * plus que le `code` d'assistance, jamais une phrase française : l'écran compose
 * `verifyEmail.error.generic` avec `{code}`. Suite directe de 104w
 * (`resolveForgotPasswordOutcome`) ; `resolveResetPasswordOutcome` garde son
 * `failed` à message brut, à migrer au lot suivant (106w), après quoi
 * `AUTH_GENERIC_FAILURE_MESSAGE` devient orphelin et se retire.
 */
export function resolveVerifyEmailOutcome(result: ApiResult<VerifyEmailData>): VerifyEmailOutcome {
  if (result.ok) {
    const proven = provenSessionOf(result.data);
    if (proven === null) return { kind: 'verified' };
    return proven.kind === 'second-factor' ? { kind: 'second-factor' } : { kind: 'signed-in' };
  }
  if (result.status === 0) return { kind: 'offline' };
  if (result.status === 400) return { kind: 'invalid-code' };
  if (result.status === 429) return { kind: 'rate-limited' };
  return { kind: 'failed', code: String(result.code ?? result.status) };
}

// --- Réinitialisation du mot de passe (T-reset) -------------------------

type VerifyResetTokenData = { readonly valid: boolean; readonly requires2FA?: boolean; readonly expiresAt?: string };
type ResetPasswordData = { readonly message: string };

export type ResetTokenState = 'checking' | 'valid' | 'invalid' | 'offline';

/**
 * `GET /reset-password/verify-token` rend `valid:false` en 200 (jeton périmé
 * ou consommé) — CE N'EST PAS un échec HTTP, donc `result.ok` seul ne suffit
 * pas à décider : la valeur PORTÉE tranche, jamais son enveloppe.
 */
export function resolveResetTokenState(result: ApiResult<VerifyResetTokenData>): ResetTokenState {
  if (!result.ok) return result.status === 0 ? 'offline' : 'invalid';
  return result.data.valid ? 'valid' : 'invalid';
}

/**
 * LE JETON EXIGE-T-IL LE CODE 2FA ? (#10866) — `requires2FA` de la
 * vérification, sur un jeton VALIDE seulement. Le formulaire montre alors la
 * saisie du code d'emblée, au lieu d'échouer une première fois à l'envoi.
 */
export function resetTokenRequiresSecondFactor(result: ApiResult<VerifyResetTokenData>): boolean {
  return result.ok && result.data.valid && result.data.requires2FA === true;
}

export type ResetPasswordOutcome =
  | { readonly kind: 'reset' }
  | { readonly kind: 'invalid-token' }
  | { readonly kind: 'attempts-exhausted' }
  | { readonly kind: 'weak-password' }
  | { readonly kind: 'reused-password' }
  | { readonly kind: 'second-factor-required' }
  | { readonly kind: 'second-factor-invalid' }
  | { readonly kind: 'account-locked' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly message: string };

type ResetRefusalKind = Exclude<ResetPasswordOutcome['kind'], 'reset' | 'rate-limited' | 'offline' | 'failed'>;

/**
 * Les refus de `POST /auth/reset-password` (#10866) : le `code` de la
 * passerelle (`PasswordResetService`) d'abord, puis le texte historique, que
 * la passerelle sert inchangé — une passerelle plus ancienne que l'écran ne
 * sert pas encore de `code`, et ses refus doivent garder leur raison.
 */
const RESET_REFUSALS: ReadonlyArray<{ readonly code: string; readonly text: RegExp; readonly kind: ResetRefusalKind }> = [
  { code: 'RESET_TOKEN_INVALID', text: /invalid or expired reset token/i, kind: 'invalid-token' },
  { code: 'TWO_FACTOR_ATTEMPTS_EXHAUSTED', text: /too many invalid 2fa codes/i, kind: 'attempts-exhausted' },
  { code: 'RESET_PASSWORD_WEAK', text: /^password requirements/i, kind: 'weak-password' },
  { code: 'RESET_PASSWORD_REUSED', text: /password was used recently/i, kind: 'reused-password' },
  { code: 'TWO_FACTOR_REQUIRED', text: /2fa code required/i, kind: 'second-factor-required' },
  { code: 'TWO_FACTOR_INVALID', text: /invalid 2fa code/i, kind: 'second-factor-invalid' },
  { code: 'ACCOUNT_LOCKED', text: /account is locked/i, kind: 'account-locked' },
];

function resetRefusalOf(failure: { readonly error: string; readonly code?: string }): ResetRefusalKind | null {
  const byCode = RESET_REFUSALS.find((refusal) => refusal.code === failure.code);
  if (byCode !== undefined) return byCode.kind;
  return RESET_REFUSALS.find((refusal) => refusal.text.test(failure.error))?.kind ?? null;
}

/**
 * Un 400 de `POST /reset-password` n'est « lien invalide » que s'il NOMME le
 * jeton (#10866) : un mot de passe refusé, un code 2FA manquant ou faux
 * laissent l'écran sur le formulaire, avec leur raison. Un lien désactivé par
 * trop de codes faux a son propre texte.
 */
export function resolveResetPasswordOutcome(result: ApiResult<ResetPasswordData>): ResetPasswordOutcome {
  if (result.ok) return { kind: 'reset' };
  if (result.status === 0) return { kind: 'offline' };
  if (result.status === 429) return { kind: 'rate-limited' };
  const refusal = result.status === 400 ? resetRefusalOf(result) : null;
  if (refusal !== null) return { kind: refusal };
  return { kind: 'failed', message: `${AUTH_GENERIC_FAILURE_MESSAGE} (${result.code ?? result.status})` };
}

/**
 * LE JETON DE RÉINITIALISATION EST-IL PROUVÉ MORT ? (#10864) — seule preuve :
 * `valid:false` servi en 200 par la vérification, ou le 400 de l'envoi qui
 * nomme le jeton (`PasswordResetService` : « Invalid or expired reset token »)
 * ou sa révocation après trop de codes 2FA faux (#10866). Un débit dépassé,
 * une panne, un mot de passe refusé ou un code 2FA manquant ou faux laissent
 * le jeton intact : l'écran le garde pour un rechargement.
 */
export function resetTokenProvenSpent(result: ApiResult<VerifyResetTokenData | ResetPasswordData>): boolean {
  if (result.ok) return 'valid' in result.data && !result.data.valid;
  if (result.status !== 400) return false;
  const refusal = resetRefusalOf(result);
  return refusal === 'invalid-token' || refusal === 'attempts-exhausted';
}
