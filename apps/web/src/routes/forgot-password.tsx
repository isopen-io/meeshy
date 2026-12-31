import { useRef, useState, type FormEvent } from 'react';

import { AuthBrandFooter, AuthRefusal, AuthSubmitButton } from '@/components/auth-chrome';
import { AuthColumn } from '@/components/auth-column';
import { AuthHeader } from '@/components/auth-header';
import { EmailSentNotice } from '@/components/email-sent-notice';
import { Field } from '@/components/field';
import { GlyphSvg } from '@/components/glyph';
import { AUTH_GLYPHS } from '@/components/glyphs-auth';
import { InfoHintButton, InfoHintText, useInfoHint, type InfoHint } from '@/components/info-hint';
import { auth } from '@/lib/api/auth';
import type { PhoneRecovery as PhoneRecoveryType, PhoneRecoveryDeps } from '@/components/phone-recovery';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import { translateRecovery } from '@/lib/i18n-account-recovery-catalog';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { isEmailValid } from '@/lib/signup-form';
import { resolveForgotPasswordOutcome, type ForgotPasswordOutcome } from '@/lib/view/auth-feedback';
import { INFORM_FADE, layerMotion } from '@/lib/view/layer-presence';

/**
 * MOT DE PASSE OUBLIÉ, flux E-MAIL (#5816, reformé par #6583) — 200 ET 404
 * rendent le MÊME écran « E-mail envoyé » (`resolveForgotPasswordOutcome`,
 * garde de non-révélation), celui de la connexion par e-mail
 * (`EmailSentNotice`, #6643). Le segment Email/Téléphone de
 * `MeeshyForgotPasswordView.swift` mène à la voie SMS (#6650,
 * `components/phone-recovery.tsx`) : elle vient avec ses textes au premier
 * choix, et l'e-mail reste affiché tant qu'elle n'est pas là.
 *
 * ## Pourquoi il ressemble maintenant à `/login`
 *
 * Directive porteur 2026-09-14 : « tu profites pour mettre à jour
 * /forgot-password pour que ça ressemble à /login ». L'écran portait une BARRE
 * DE TITRE — un « X » et « Mot de passe oublié » — héritée de la feuille
 * modale iOS. Sur le web ce n'est pas une feuille : c'est une PAGE, atteinte
 * par un lien de `/login`, et le bouton « retour » du navigateur y ramène
 * déjà. La barre disait donc son nom à qui venait de cliquer son nom, et
 * ajoutait un second geste de sortie en haut de l'écran là où `/login` n'en a
 * aucun.
 *
 * Ce qu'il prend de `/login` : le fond et la colonne — la MÊME, `AuthColumn`
 * (#6643), plus une recopie —, un glyphe pour toute en-tête, une phrase, un
 * champ, un bouton et le pied de marque ; le chevron de l'en-tête est la seule
 * sortie, comme le « Fermer » de la feuille iOS (#25365). La
 * seule différence assumée est la TEINTE (`--color-ios-brand`,
 * `MeeshyForgotPasswordView.swift:309`) : les deux écrans ne font pas la même
 * promesse, et la couleur du bouton est ce qui le dit.
 *
 * ## Il sert aussi à CRÉER un mot de passe (#6643)
 *
 * Directive porteur 2026-09-15 : « la page de récupération de mot de passe doit
 * permettre de setter le mot de passe même si on a jamais eu de mot de passe ».
 * La passerelle envoie le lien à un compte qui n'en a jamais eu (#6642) ;
 * l'écran le dit sans détail technique. La phrase parle de CHOISIR un mot de
 * passe, jamais de le réinitialiser, et le cas du premier mot de passe vit
 * derrière un (i) qui nomme la question qu'on se pose (D-71). Même vocabulaire
 * sur les trois clients.
 */

const FORGOT_PASSWORD_TINT = 'var(--color-ios-brand)';

/** Le libellé se LIT à côté du glyphe (`showsLabel`) : c'est la question que
 * se pose exactement la personne à qui la note s'adresse, et un (i) muet sous
 * une phrase qui parle d'un « nouveau » mot de passe ne lui dirait pas que
 * l'écran la concerne. Dans la langue d'interface (#10823). */
const neverHadAPassword = (language: InterfaceLanguage): InfoHint => ({
  label: translateRecovery(language, 'recovery.forgot.neverHad'),
  text: translateRecovery(language, 'recovery.forgot.neverHad.text'),
  glyph: AUTH_GLYPHS.info,
});

/** Ce que l'écran DEMANDE — injecté pour que le témoin atteigne l'état
 * « envoyé » sans parler à une passerelle, comme `MagicLinkPanel` depuis
 * #6404. Le défaut reste le client réel : aucun écran ne se bouchonne en
 * production. */
export type ForgotPasswordDeps = { readonly request: typeof auth.forgotPassword; readonly phone?: PhoneRecoveryDeps };

const defaultDeps: ForgotPasswordDeps = { request: auth.forgotPassword };

/** `?email=` — l'adresse déjà tapée à l'inscription ou à la connexion
 * (#8216), lue sur l'ADRESSE comme `nextFromLocation` d'inscription : l'écran
 * est monté tel quel par ses témoins, hors du routeur. */
function emailFromLocation(): string {
  if (typeof window !== 'object') return '';
  return new URLSearchParams(window.location.search).get('email') ?? '';
}

export default function ForgotPasswordScreen({
  deps = defaultDeps,
  initialEmail = emailFromLocation(),
}: { readonly deps?: ForgotPasswordDeps; readonly initialEmail?: string } = {}) {
  const online = useOnline();
  const [email, setEmail] = useState(initialEmail);
  const [focused, setFocused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<ForgotPasswordOutcome | null>(null);
  const neverHadOne = useInfoHint();
  const language = currentInterfaceLanguage();
  const neverHadAPasswordHint = neverHadAPassword(language);

  /* LA VOIE TÉLÉPHONE — `null` : l'e-mail. Le dernier choix gagne si l'on revient avant qu'elle soit arrivée. */
  const [PhoneFlow, setPhoneFlow] = useState<{ readonly Screen: typeof PhoneRecoveryType } | null>(null);
  const wanted = useRef<'email' | 'phone'>('email');
  const [unreachable, setUnreachable] = useState(false);

  async function choose(channel: 'email' | 'phone') {
    wanted.current = channel;
    setUnreachable(false);
    setOutcome(null);
    if (channel === 'email') {
      setPhoneFlow(null);
      return;
    }
    try {
      const flow = await import('@/components/phone-recovery');
      await flow.preparePhoneRecovery(language);
      if (wanted.current === 'phone') setPhoneFlow({ Screen: flow.PhoneRecovery });
    } catch {
      setUnreachable(true);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isEmailValid(email) || submitting || !online) return;
    setSubmitting(true);
    setOutcome(null);
    const result = await deps.request(email);
    setSubmitting(false);
    setOutcome(resolveForgotPasswordOutcome(result));
  }

  const sent = outcome?.kind === 'sent';
  const fieldError = outcome?.kind === 'invalid-email' ? translate(language, 'magicLink.email.invalid') : undefined;
  const banner =
    unreachable || outcome?.kind === 'offline'
      ? translate(language, 'verifyEmail.error.offline')
      : outcome?.kind === 'rate-limited'
        ? translate(language, 'forgotPassword.error.rateLimited')
        : outcome?.kind === 'failed'
          ? translate(language, 'forgotPassword.error.generic', { code: outcome.code })
          : null;

  return (
    <AuthColumn>
      <AuthHeader back="login" />
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-10">
        {sent ? (
          <div className="flex flex-1 flex-col" {...layerMotion(false, INFORM_FADE)}>
            <EmailSentNotice email={email} focusOnMount headingLevel="h1" />
          </div>
        ) : (
          <div className="grid w-full gap-6">
            {/* L'ENVELOPPE POUR TOUTE EN-TÊTE — le pendant de la baguette de
                `/login` (#6583) : elle dit de quoi il s'agit sans qu'aucun
                titre n'ait à le répéter. */}
            <span aria-hidden="true" className="mx-auto" style={{ color: FORGOT_PASSWORD_TINT }}>
              <GlyphSvg glyph={AUTH_GLYPHS.envelope} size={56} />
            </span>

            <div className="grid justify-items-center gap-1 text-center">
              <h1 className="text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
                {translate(language, 'login.forgotPassword.label')}
              </h1>
              {PhoneFlow === null ? (
                <>
                  {/* Dite, pas montrée : le choix « Email » et « Recevoir le lien » la disent déjà à l'œil. */}
                  <p className="sr-only">{translateRecovery(language, 'recovery.forgot.lead')}</p>
                  <InfoHintButton hint={neverHadAPasswordHint} state={neverHadOne} showsLabel />
                  <InfoHintText hint={neverHadAPasswordHint} state={neverHadOne} />
                </>
              ) : null}
            </div>

            <MeeshySegmented
              tone="theme"
              label={translate(language, 'login.forgotPassword.label')}
              value={PhoneFlow === null ? 'email' : 'phone'}
              onChange={(channel) => void choose(channel)}
              options={[
                { id: 'email', title: translate(language, 'profile.email') },
                { id: 'phone', title: translate(language, 'profile.phone') },
              ]}
            />

            {PhoneFlow !== null ? (
              <PhoneFlow.Screen language={language} online={online} deps={deps.phone} />
            ) : (
              <form onSubmit={handleSubmit} className="grid w-full gap-6" noValidate>
                <Field
                  id="forgot-email"
                  glyph={AUTH_GLYPHS.envelope}
                  tint={FORGOT_PASSWORD_TINT}
                  focused={focused}
                  error={fieldError}
                >
                  {({ id, describedBy }) => (
                    <input
                      id={id}
                      aria-describedby={describedBy}
                      aria-label={translate(language, 'signup.email.label')}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      autoFocus
                      value={email}
                      onInput={(e) => setEmail(e.currentTarget.value)}
                      onFocus={() => setFocused(true)}
                      onBlur={() => setFocused(false)}
                      placeholder={translate(language, 'magicLink.email.placeholder')}
                      className="w-full bg-transparent py-3 text-input outline-none"
                      style={{ color: 'var(--color-ios-ink)' }}
                    />
                  )}
                </Field>

                {banner !== null ? <AuthRefusal>{banner}</AuthRefusal> : null}

                <AuthSubmitButton
                  disabled={!isEmailValid(email) || !online}
                  isSubmitting={submitting}
                  label={translate(language, 'magicLink.submit')}
                  busyLabel={translate(language, 'magicLink.submit.busy')}
                  background={FORGOT_PASSWORD_TINT}
                />
              </form>
            )}
          </div>
        )}
      </div>
      <AuthBrandFooter />
    </AuthColumn>
  );
}
