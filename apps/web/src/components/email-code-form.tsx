import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { auth } from '@/lib/api/auth';
import { accountReplacementOf, provenSessionOf, type AccountReplacement, type ProvenSessionGestures } from '@/lib/api/proven-session';
import { keepChoice as deviceKeepChoice, type KeepChoice } from '@/lib/api/keep-choice';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { forgetPendingVerification, pendingVerificationFor } from '@/lib/pending-verification';
import { landingAfterSession } from '@/lib/session-guard';
import { resolveVerifyEmailOutcome, type VerifyEmailOutcome } from '@/lib/view/auth-feedback';
import { watchVerificationStatus, type VerificationStatusReader } from '@/lib/view/verification-watch';
import { href, navigate } from '@/routes/route-table';

import { AccountReplacementPrompt } from './account-replacement-prompt';
import { AuthSubmitButton } from './auth-chrome';
import { SpamFolderHint } from './email-sent-notice';
import { Field } from './field';

/**
 * LA SAISIE DU CODE REÇU PAR E-MAIL (#8034, contrat #8033) — le champ à six
 * chiffres, son refus et son bouton, SANS chrome de page. Deux hôtes :
 * `/auth/verify-email` (l'écran du code) et l'étape « e-mail envoyé » de la
 * connexion par e-mail (`MagicLinkPanel`), où le porteur veut la saisie SUR
 * PLACE (arbitrage 2026-09-26 : « email seul → code + lien »). Une machine,
 * deux hôtes — même doctrine que `MagicLinkPanel` lui-même.
 *
 * **La vérification OUVRE la session.** La passerelle rend `{ token,
 * sessionToken, user }` ; `auth.verifyEmail` l'établit par le même `establish`
 * que la connexion, et ce formulaire mène là où une connexion mène
 * (`landingAfterSession`). Une passerelle antérieure vérifie sans connecter :
 * l'hôte reçoit alors `onVerified` et garde son ancien comportement.
 *
 * **Le mot de passe tapé à la connexion** (`pending-verification.ts`) voyage
 * AVEC le code, jamais avec un lien, et s'oublie dès que la session s'ouvre.
 * Un code refusé le garde : l'essai suivant doit pouvoir le porter.
 *
 * **Un hôte DÉJÀ connecté** (la modal « Validez votre compte », #8239) passe
 * `onSignedIn` : la session rendue remplace la sienne, et l'hôte reste là où
 * il est au lieu de mener à l'accueil.
 *
 * **L'adresse confirmée AILLEURS** (#8083, « si et seulement si ») : avec le
 * jeton d'attente de CET appareil, le formulaire lit l'état de l'adresse
 * (`verification-watch.ts`) et, `proven`, le DIT — le lien ouvert sur un autre
 * appareil ne fige plus cet écran. Il n'ouvre aucune session : le code saisi
 * ici reste la seule clé de cet appareil.
 */

export type EmailCodeFormDeps = {
  readonly verifyEmail: typeof auth.verifyEmail;
  readonly verificationStatus: VerificationStatusReader;
};

function useAddressProvenElsewhere(
  pendingSessionToken: string | null,
  read: VerificationStatusReader,
  onProven: (() => void) | undefined,
): boolean {
  const [proven, setProven] = useState(false);
  const notify = useRef(onProven);
  notify.current = onProven;
  useEffect(() => {
    if (pendingSessionToken === null || pendingSessionToken === '') return;
    return watchVerificationStatus({
      token: pendingSessionToken,
      read,
      view: window,
      onProven: () => {
        setProven(true);
        notify.current?.();
      },
    });
  }, [pendingSessionToken, read]);
  return proven;
}

const VERIFY_TINT = 'var(--color-ios-brand)';

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 6);
}

export function verifyEmailErrorText(outcome: VerifyEmailOutcome): string | null {
  const language = currentInterfaceLanguage();
  if (outcome.kind === 'invalid-code') return translate(language, 'verifyEmail.error.invalid');
  if (outcome.kind === 'offline') return translate(language, 'verifyEmail.error.offline');
  if (outcome.kind === 'rate-limited') return translate(language, 'verifyEmail.error.rateLimited');
  if (outcome.kind === 'failed') return translate(language, 'verifyEmail.error.generic', { code: outcome.code });
  return null;
}

/** Une phrase du catalogue dont l'adresse ressort en gras — le texte vient
 * ENTIER de la langue (l'ordre des mots n'est pas le nôtre), l'adresse est
 * retrouvée DANS la phrase rendue. */
export function withStrongEmail(text: string, email: string, color?: string): ReactNode {
  const at = text.indexOf(email);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <strong style={color === undefined ? undefined : { color }}>{email}</strong>
      {text.slice(at + email.length)}
    </>
  );
}

export function goToLanding(next: string | null): void {
  forgetPendingVerification();
  navigate(landingAfterSession(next, href('list')), true);
}

/**
 * UN COMPTE À SECOND FACTEUR (#10474) — la preuve a ouvert un défi, pas une
 * session : la saisie du code attend sur l'écran de connexion, jamais la
 * célébration ni `onSignedIn`. Un défi pour le compte DÉJÀ ouvert ne pose
 * rien (`admitProvenSession`) : sa session vaut, et l'écran continue comme
 * après une connexion.
 */
export function awaitsSecondFactor(): boolean {
  return sessionStore.getState().session.status === 'pending2fa';
}

export function goToSecondFactor(): void {
  forgetPendingVerification();
  navigate(href('login'), true);
}

export function EmailCodeForm({
  email,
  next,
  onVerified,
  onSignedIn,
  onProvenElsewhere,
  verifyEmail = auth.verifyEmail,
  verificationStatus = auth.verificationStatus,
  pendingSessionToken = null,
  autoFocus = false,
  initialError = null,
  accountGestures,
  keepsSession,
  keepChoice = deviceKeepChoice,
}: {
  readonly email: string;
  readonly next: string | null;
  /** Vérifié SANS session (passerelle antérieure) — l'hôte décide de la suite. */
  readonly onVerified: () => void;
  /** La session ouverte par le code — `goToLanding(next)` si absent. */
  readonly onSignedIn?: () => void;
  /** L'adresse prouvée AILLEURS (#8083) — l'hôte déjà connecté (la carte de
   * l'inscription, #8288) la tient pour validée ; les autres la disent seulement. */
  readonly onProvenElsewhere?: () => void;
  readonly verifyEmail?: EmailCodeFormDeps['verifyEmail'];
  readonly verificationStatus?: EmailCodeFormDeps['verificationStatus'];
  /** Le jeton d'attente de CET appareil (#8083) — `null` : rien à surveiller. */
  readonly pendingSessionToken?: string | null;
  readonly autoFocus?: boolean;
  readonly initialError?: string | null;
  /** Les gestes de la question « un AUTRE compte » (#10451) — ceux de
   * l'appareil si absents. */
  readonly accountGestures?: ProvenSessionGestures;
  /** « Rester connecté », tel que la porte qui a envoyé le code l'a recueilli
   * (#24012) — absent : la session ouverte garde son défaut, gardée. */
  readonly keepsSession?: boolean;
  readonly keepChoice?: KeepChoice;
}) {
  const online = useOnline();
  const language = currentInterfaceLanguage();
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [replacement, setReplacement] = useState<AccountReplacement | null>(null);
  const provenElsewhere = useAddressProvenElsewhere(pendingSessionToken, verificationStatus, onProvenElsewhere);

  const isComplete = code.length === 6;

  function settleKeepChoice() {
    if (keepsSession !== undefined) keepChoice(keepsSession);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void verify(code);
  }

  async function verify(candidate: string) {
    if (candidate.length !== 6 || verifying || !online) return;
    setVerifying(true);
    setError(null);
    const password = pendingVerificationFor(email)?.password;
    const result = await verifyEmail({ email, code: candidate, ...(password !== undefined ? { password } : {}) });
    setVerifying(false);
    const pending = result.ok ? accountReplacementOf(sessionStore.getState().session, provenSessionOf(result.data)) : null;
    if (pending !== null) {
      setReplacement(pending);
      return;
    }
    const outcome = resolveVerifyEmailOutcome(result);
    if (outcome.kind === 'second-factor' && awaitsSecondFactor()) {
      goToSecondFactor();
      return;
    }
    const signedIn = outcome.kind === 'signed-in' || outcome.kind === 'second-factor';
    if (outcome.kind === 'signed-in') settleKeepChoice();
    if (signedIn && onSignedIn !== undefined) {
      forgetPendingVerification();
      onSignedIn();
      return;
    }
    if (signedIn) {
      goToLanding(next);
      return;
    }
    if (outcome.kind === 'verified') {
      forgetPendingVerification();
      onVerified();
      return;
    }
    setError(verifyEmailErrorText(outcome));
  }

  if (replacement !== null) {
    return (
      <AccountReplacementPrompt
        language={language}
        replacement={replacement}
        {...(accountGestures === undefined ? {} : { gestures: accountGestures })}
        onAdopted={() => {
          if (replacement.proven.kind === 'second-factor') {
            goToSecondFactor();
            return;
          }
          settleKeepChoice();
          if (onSignedIn === undefined) {
            goToLanding(next);
            return;
          }
          forgetPendingVerification();
          onSignedIn();
        }}
        onDiscarded={() => {
          forgetPendingVerification();
          navigate(href('list'), true);
        }}
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} className="grid w-full gap-4" noValidate>
      {provenElsewhere ? (
        <p role="status" className="text-caption font-semibold" style={{ color: 'var(--ios-success)' }}>
          {translate(language, 'verifyEmail.proven')}
        </p>
      ) : null}
      <Field id="verify-email-code" tint={VERIFY_TINT} focused={focused} error={error ?? undefined}>
        {({ id, describedBy }) => (
          <input
            id={id}
            aria-describedby={describedBy}
            aria-label={translate(language, 'verifyEmail.code.label')}
            aria-invalid={error !== null}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus={autoFocus}
            value={code}
            /* `onInput`, jamais `onChange` (motif `magic-link-flow.tsx#magic-link-email`) —
               un témoin qui pose `.value` puis redispatche un `input` natif n'est vu QUE par
               `onInput` sous ce harnais. */
            onInput={(e) => {
              const typed = onlyDigits(e.currentTarget.value);
              setCode(typed);
              if (typed.length === 6 && code.length !== 6) void verify(typed);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="000000"
            disabled={verifying || !online}
            className="w-full bg-transparent py-3 text-center text-input font-semibold tracking-wide outline-none"
            style={{ color: 'var(--color-ios-ink)' }}
          />
        )}
      </Field>

      <SpamFolderHint language={language} />

      <AuthSubmitButton
        disabled={!isComplete || !online}
        isSubmitting={verifying}
        label={translate(language, 'verifyEmail.submit')}
        busyLabel={translate(language, 'verifyEmail.submit.busy')}
        background={VERIFY_TINT}
      />
    </form>
  );
}
