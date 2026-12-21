import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { auth } from '@/lib/api/auth';
import { confirmsSilently, linkConfirmationOf, type LinkQuestion } from '@/lib/api/link-confirmation';
import { accountReplacementOf, provenSessionOf, type AccountReplacement, type ProvenSessionGestures } from '@/lib/api/proven-session';
import type { ArrivalDeps } from '@/lib/arrival/arrival';
import { heldAccountOf, sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { translateSignInLink } from '@/lib/i18n-sign-in-link-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { APP_HANDOFF_WAIT_MS, browserAppHandoff, type AppHandoff } from '@/lib/links/app-handoff';
import { forgetEmailLinkSecret } from '@/lib/links/email-link-secret';
import { linkDeviceSecrets } from '@/lib/links/link-device-secret';
import { useOnline } from '@/lib/net/online';
import { waiveNextOnboardingOffer } from '@/lib/onboarding/landing-waiver';
import { forgetPendingVerification, pendingVerificationFor } from '@/lib/pending-verification';
import { landingAfterSession } from '@/lib/session-guard';
import { prefersReducedMotion } from '@/lib/view/effects-runner';
import { secondClock, type IntervalClock } from '@/lib/view/interval-clock';
import { type MagicLinkDeadline } from '@/lib/view/magic-link';
import { useCountdown } from '@/lib/view/use-countdown';
import { INFORM_FADE, layerMotion } from '@/lib/view/layer-presence';
import '@/styles/kit-motion.css';
import { resolveVerifyEmailOutcome } from '@/lib/view/auth-feedback';
import { href, Link, navigate } from '@/routes/route-table';

import { AccountReplacementPrompt } from './account-replacement-prompt';
import { ArrivalCelebration } from './arrival-celebration';
import { AuthBrandFooter, AuthRefusal } from './auth-chrome';
import { AuthColumn } from './auth-column';
import { AuthHeader } from './auth-header';
import { awaitsSecondFactor, EmailCodeForm, goToSecondFactor, verifyEmailErrorText, withStrongEmail } from './email-code-form';
import { Glyph } from './glyph';
import { LinkSignInConfirmation } from './link-sign-in-confirmation';

/**
 * LE FLUX DE VÉRIFICATION D'E-MAIL (T-verify, #5672) — anatomie de
 * `EmailVerificationView.swift` (271 l.) : icône + titre + sous-titre + champ
 * à 6 chiffres + refus + bouton + renvoi (compte à rebours) + overlay de
 * succès. Extrait en composant INJECTABLE (patron `MagicLinkFlow`) — la
 * route (`routes/verify-email.tsx`) ne fait que lire l'adresse et la passer.
 *
 * LA VÉRIFICATION CONNECTE (#8034, contrat #8033). Le code saisi comme le
 * lien de l'e-mail (`?token=`, consommé au montage) rendent une session, que
 * `auth.verifyEmail` établit : l'écran mène alors là où une connexion mène
 * (`?next=` s'il est sûr, l'accueil sinon). Une passerelle antérieure
 * vérifie SANS connecter : l'overlay « E-mail vérifié ! » et sa porte de
 * sortie restent pour elle — vers la liste si une session existe, vers la
 * connexion sinon.
 *
 * Arrivé depuis la connexion par mot de passe d'un e-mail inconnu, l'écran
 * DIT ce qui vient de se passer (compte créé, code et lien envoyés), et le
 * mot de passe tapé voyage avec le code (`pending-verification.ts`). Un
 * compte EXISTANT à l'adresse non prouvée (#8055) entend pourquoi : le mot
 * de passe est bon, le compte attend son activation, la boîte mail (et ses
 * indésirables) porte le code (#8186).
 *
 * LE LIEN OUVERT SUR UN TÉLÉPHONE EST D'ABORD REMIS À L'APP (#8083, « SI ET
 * SEULEMENT SI ») — AVANT que le jeton, à usage unique, ne soit consommé ici
 * (`app-handoff.ts`). La page reste visible ~1,5 s ⇒ l'app ne s'est pas
 * ouverte : le navigateur valide et se connecte. La page est passée en
 * arrière-plan ⇒ l'app a le lien : rien n'est consommé, et « Continuer dans le
 * navigateur » reste offert à qui revient.
 *
 * LE LIEN QUI OUVRE LA SESSION EST CÉLÉBRÉ (#8088) — là où la session
 * s'ouvre (le navigateur ; l'app a sa propre arrivée) : feu d'artifice (ou sa
 * variante sobre) pendant que les premières données se préchargent, puis la
 * liste des CONVERSATIONS — jamais le parcours d'accueil à la place
 * (`landing-waiver.ts`) ; un `?next=` sûr garde la priorité. Le code saisi à
 * la main mène toujours directement (`goToLanding`) ; un lien refusé ne
 * célèbre rien.
 */

const VERIFY_TINT = 'var(--color-ios-brand)';
const RESEND_COOLDOWN_SECONDS = 30;

export type VerifyEmailFlowDeps = {
  readonly verifyEmail: typeof auth.verifyEmail;
  readonly resendVerification: typeof auth.resendVerification;
  readonly clock: IntervalClock;
  readonly now: () => number;
  /** L'état de l'adresse via le jeton d'attente (#8083) — `auth.verificationStatus` si absent. */
  readonly verificationStatus?: typeof auth.verificationStatus;
  /** La remise du lien à l'app (#8083) — `browserAppHandoff` si absente. */
  readonly appHandoff?: AppHandoff;
  /** L'arrivée célébrée (#8088) — `browserArrival` si absente. */
  readonly arrival?: ArrivalDeps;
  /** La question « un AUTRE compte » (#10451) — les gestes de l'appareil si absents. */
  readonly accountGestures?: ProvenSessionGestures;
};

const browserArrival: ArrivalDeps = {
  prefetch: () => import('@/lib/arrival/prefetch-entry').then(({ warmArrival }) => warmArrival()),
  wait: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  reducedMotion: prefersReducedMotion,
};

function arriveAfterLink(next: string | null): void {
  const home = href('list');
  const destination = landingAfterSession(next, home);
  forgetPendingVerification();
  if (destination === home) waiveNextOnboardingOffer();
  navigate(destination, true);
}

const defaultDeps: VerifyEmailFlowDeps = {
  verifyEmail: auth.verifyEmail,
  resendVerification: auth.resendVerification,
  clock: secondClock,
  now: () => Date.now(),
};

type LinkPhase = 'idle' | 'handoff' | 'in-app' | 'checking' | 'ask' | 'confirm' | 'celebrating' | 'refused';

function resendRefusalText(status: number): string {
  const language = currentInterfaceLanguage();
  if (status === 0) return translate(language, 'verifyEmail.error.offline');
  if (status === 429) return translate(language, 'verifyEmail.error.rateLimited');
  return translate(language, 'activation.email.failed');
}

const LINK_SPENT_OUTCOMES: ReadonlySet<ReturnType<typeof resolveVerifyEmailOutcome>['kind']> = new Set([
  'signed-in',
  'second-factor',
  'verified',
  'invalid-code',
]);

export function VerifyEmailFlow({
  email,
  token = null,
  next = null,
  deps = defaultDeps,
}: {
  readonly email: string | null;
  /** Le jeton du lien reçu par e-mail (`?token=`), consommé au montage. */
  readonly token?: string | null;
  /** La valeur BRUTE de `?next=` — clampée là où elle sert. */
  readonly next?: string | null;
  readonly deps?: VerifyEmailFlowDeps;
}) {
  const online = useOnline();
  const session = useStore(sessionStore, (s) => s.session);
  const language = currentInterfaceLanguage();

  const [verified, setVerified] = useState(false);
  const appHandoff = deps.appHandoff ?? browserAppHandoff;
  const [handoffUrl] = useState<string | null>(() => (email !== null && token !== null && token !== '' ? appHandoff.target({ token, email }) : null));
  const [linkPhase, setLinkPhase] = useState<LinkPhase>(
    email === null || token === null || token === '' ? 'idle' : handoffUrl !== null ? 'handoff' : 'checking',
  );
  const [linkError, setLinkError] = useState<string | null>(null);
  const [replacement, setReplacement] = useState<AccountReplacement | null>(null);
  const [asked, setAsked] = useState<LinkQuestion | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const linkConsumed = useRef(false);
  const handedOff = useRef(false);

  const [resendSending, setResendSending] = useState(false);
  const [resendSent, setResendSent] = useState(false);
  const [resendRefusal, setResendRefusal] = useState<string | null>(null);
  const [resendDeadline, setResendDeadline] = useState<MagicLinkDeadline | null>(null);
  const resendRemaining = useCountdown(resendDeadline, deps.clock, deps.now);
  const resendLocked = resendDeadline !== null && resendRemaining > 0;

  const closeTarget = session.status === 'authenticated' ? 'list' : 'login';

  useEffect(() => {
    if (linkPhase !== 'handoff' || handoffUrl === null) return;
    if (!handedOff.current) {
      handedOff.current = true;
      appHandoff.open(handoffUrl);
    }
    return appHandoff.watch(APP_HANDOFF_WAIT_MS, (appOpened) => setLinkPhase(appOpened ? 'in-app' : 'checking'));
  }, [linkPhase, handoffUrl, appHandoff]);

  useEffect(() => {
    if (linkPhase !== 'checking' || email === null || token === null || linkConsumed.current) return;
    linkConsumed.current = true;
    consumeLink(email, token, false);
  }, [linkPhase, email, token, next, deps, language]);

  function consumeLink(address: string, linkToken: string, confirm: boolean): void {
    void deps.verifyEmail({ email: address, token: linkToken, ...(confirm ? { confirm } : {}) }).then((result) => {
      const question = result.ok ? linkConfirmationOf(result.data) : null;
      if (question !== null) {
        if (!confirm && confirmsSilently(sessionStore.getState().session, question.account)) {
          setConfirmed(true);
          consumeLink(address, linkToken, true);
          return;
        }
        setAsked(question);
        setLinkPhase('ask');
        return;
      }
      const pending = result.ok ? accountReplacementOf(sessionStore.getState().session, provenSessionOf(result.data)) : null;
      const outcome = resolveVerifyEmailOutcome(result);
      if (pending !== null || LINK_SPENT_OUTCOMES.has(outcome.kind)) forgetEmailLinkSecret();
      if (pending !== null) {
        setReplacement(pending);
        setLinkPhase('confirm');
        return;
      }
      if (outcome.kind === 'second-factor' && awaitsSecondFactor()) {
        goToSecondFactor();
        return;
      }
      if (outcome.kind === 'signed-in' || outcome.kind === 'second-factor') {
        setLinkPhase('celebrating');
        return;
      }
      if (outcome.kind === 'verified') {
        setVerified(true);
        setLinkPhase('idle');
        return;
      }
      setLinkError(outcome.kind === 'invalid-code' ? translateSignInLink(language, 'verifyEmail.link.invalid') : verifyEmailErrorText(outcome));
      setLinkPhase('refused');
    });
  }

  function declineLink(): void {
    forgetEmailLinkSecret();
    linkDeviceSecrets.forget();
    forgetPendingVerification();
    navigate(href(sessionStore.getState().session.status === 'authenticated' ? 'list' : 'login'), true);
  }

  async function handleResend() {
    if (email === null || resendSending || resendLocked || !online) return;
    setResendSending(true);
    setResendSent(false);
    setResendRefusal(null);
    const result = await deps.resendVerification(email);
    setResendSending(false);
    if (!result.ok) {
      setResendRefusal(resendRefusalText(result.status));
      return;
    }
    setResendSent(true);
    setResendDeadline({ startedAt: deps.now(), expiresInSeconds: RESEND_COOLDOWN_SECONDS });
  }

  if (email === null) {
    return (
      <AuthColumn>
        <AuthHeader back={closeTarget} title={translateSignInLink(language, 'verifyEmail.bar.title')} />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <Glyph name="warningCircle" size={48} style={{ color: 'var(--ios-error)' }} />
          <p style={{ color: 'var(--color-ios-ink-2)' }}>{translateSignInLink(language, 'verifyEmail.noAddress')}</p>
          {/* Hors session, l'adresse se saisit à la connexion par e-mail, qui la prouve (#25453). En session, la
              connexion par e-mail renverrait à la liste : le chevron y suffit. */}
          {session.status === 'authenticated' ? null : (
            <Link
              to="magicLink"
              data-verify-enter-address
              className="btn-press grid w-full place-items-center rounded-field px-8 font-bold text-ios-on-brand"
              style={{ minHeight: 52, background: VERIFY_TINT }}
            >
              {translateSignInLink(language, 'verifyEmail.noAddress.enterAddress')}
            </Link>
          )}
        </div>
        <AuthBrandFooter />
      </AuthColumn>
    );
  }

  const pending = pendingVerificationFor(email);
  const awaitsActivation = pending !== null && !pending.accountCreated;
  const lead =
    pending === null
      ? translateSignInLink(language, 'verifyEmail.subtitle', { email })
      : translateSignInLink(language, awaitsActivation ? 'verifyEmail.subtitle.pending' : 'verifyEmail.subtitle.created', { email });

  return (
    <AuthColumn>
      <AuthHeader {...(verified ? {} : { back: closeTarget })} title={translateSignInLink(language, 'verifyEmail.bar.title')} />

      {linkPhase === 'ask' && asked !== null && token !== null ? (
        <div className="flex flex-1 flex-col justify-center px-8">
          <LinkSignInConfirmation
            language={language}
            question={asked}
            current={heldAccountOf(session)?.user ?? null}
            onConfirm={() => {
              setConfirmed(true);
              setLinkPhase('checking');
              consumeLink(email, token, true);
            }}
            onCancel={declineLink}
          />
        </div>
      ) : linkPhase === 'confirm' && replacement !== null ? (
        <div className="flex flex-1 flex-col justify-center px-8">
          <AccountReplacementPrompt
            language={language}
            replacement={replacement}
            alreadyConfirmed={confirmed}
            {...(deps.accountGestures === undefined ? {} : { gestures: deps.accountGestures })}
            onAdopted={() => (replacement.proven.kind === 'second-factor' ? goToSecondFactor() : setLinkPhase('celebrating'))}
            onDiscarded={() => {
              forgetPendingVerification();
              navigate(href('list'), true);
            }}
          />
        </div>
      ) : linkPhase === 'celebrating' ? (
        <ArrivalCelebration deps={deps.arrival ?? browserArrival} language={language} onLand={() => arriveAfterLink(next)} />
      ) : verified ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-8 text-center" role="status" {...layerMotion(false, INFORM_FADE)}>
          <span aria-hidden="true" className={prefersReducedMotion() ? undefined : 'kit-toggle-pop'} style={{ color: 'var(--ios-success)' }}>
            <Glyph name="checks" size={48} />
          </span>
          <h2 className="text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
            {translate(language, 'verifyEmail.verified')}
          </h2>
          <Link
            to={closeTarget}
            replace
            className="btn-press grid w-full place-items-center rounded-field px-8 font-bold text-ios-on-brand"
            style={{ minHeight: 52, background: VERIFY_TINT }}
          >
            {translateSignInLink(language, 'verifyEmail.continue')}
          </Link>
        </div>
      ) : linkPhase === 'in-app' ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-8 text-center" role="status" {...layerMotion(false, INFORM_FADE)}>
          <span aria-hidden="true" style={{ color: VERIFY_TINT }}>
            <Glyph name="envelopeOpen" size={48} />
          </span>
          <p className="text-title font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {translateSignInLink(language, 'verifyEmail.handoff.opened')}
          </p>
          <button
            type="button"
            onClick={() => setLinkPhase('checking')}
            className="btn-press grid w-full place-items-center rounded-field px-8 font-semibold"
            style={{ minHeight: 44, border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)', color: 'var(--color-ios-ink)' }}
          >
            {translateSignInLink(language, 'verifyEmail.handoff.stay')}
          </button>
        </div>
      ) : linkPhase === 'checking' || linkPhase === 'handoff' ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-5 px-8 text-center"
          role="status"
          aria-live="polite"
          {...layerMotion(false, INFORM_FADE)}
        >
          <span aria-hidden="true" className="auth-wait-pulse" style={{ color: VERIFY_TINT }}>
            <Glyph name="envelopeOpen" size={48} />
          </span>
          <p className="text-title font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {translate(language, 'verifyEmail.link.checking')}
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-8 text-center">
          <span aria-hidden="true" style={{ color: VERIFY_TINT }}>
            <Glyph name="envelopeOpen" size={48} />
          </span>
          <p style={{ color: 'var(--color-ios-ink-2)' }}>{withStrongEmail(lead, email)}</p>

          <EmailCodeForm
            email={email}
            next={next}
            verifyEmail={deps.verifyEmail}
            {...(deps.verificationStatus === undefined ? {} : { verificationStatus: deps.verificationStatus })}
            pendingSessionToken={pending?.pendingSessionToken ?? null}
            {...(pending?.keepsSession === undefined ? {} : { keepsSession: pending.keepsSession })}
            {...(deps.accountGestures === undefined ? {} : { accountGestures: deps.accountGestures })}
            onVerified={() => setVerified(true)}
            autoFocus
            initialError={linkError}
          />

          <div className="grid gap-2">
            <button
              type="button"
              onClick={handleResend}
              disabled={resendSending || resendLocked || !online}
              data-verify-resend
              className="btn-press-fade text-caption font-medium"
              style={{ color: VERIFY_TINT, opacity: resendSending || resendLocked ? 0.6 : 1, minHeight: 44 }}
            >
              {resendSending
                ? translateSignInLink(language, 'verifyEmail.resend.busy')
                : resendLocked
                  ? translateSignInLink(language, 'verifyEmail.resend.locked', { seconds: String(resendRemaining) })
                  : translateSignInLink(language, 'verifyEmail.resend')}
            </button>
            {resendSent && resendLocked ? (
              <p
                role="status"
                data-verify-resend-done
                className="text-caption font-semibold"
                {...layerMotion(false, { ...INFORM_FADE, color: 'var(--ios-success)' } as CSSProperties)}
              >
                {translateSignInLink(language, 'verifyEmail.resend.done')}
              </p>
            ) : null}
            {resendRefusal !== null ? <AuthRefusal marker={{ 'data-verify-resend-refusal': '' }}>{resendRefusal}</AuthRefusal> : null}
          </div>
        </div>
      )}

      <AuthBrandFooter />
    </AuthColumn>
  );
}
