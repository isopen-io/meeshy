import { useState, type FormEvent } from 'react';

import { AuthBrandFooter, AuthSubmitButton } from '@/components/auth-chrome';
import { AuthColumn } from '@/components/auth-column';
import { AuthHeader } from '@/components/auth-header';
import { EmailSentNotice } from '@/components/email-sent-notice';
import { Field } from '@/components/field';
import { GlyphSvg } from '@/components/glyph';
import { AUTH_GLYPHS } from '@/components/glyphs-auth';
import { InfoHintButton, InfoHintText, useInfoHint, type InfoHint } from '@/components/info-hint';
import { auth } from '@/lib/api/auth';
import { translateRecovery } from '@/lib/i18n-account-recovery-catalog';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { isEmailValid } from '@/lib/signup-form';
import { resolveForgotPasswordOutcome, type ForgotPasswordOutcome } from '@/lib/view/auth-feedback';
import { Link } from '@/routes/route-table';

/**
 * MOT DE PASSE OUBLIÉ, flux E-MAIL (#5816, reformé par #6583) — 200 ET 404
 * rendent le MÊME écran « E-mail envoyé » (`resolveForgotPasswordOutcome`,
 * garde de non-révélation), celui de la connexion par e-mail
 * (`EmailSentNotice`, #6643). Le segment Email/Téléphone de
 * `MeeshyForgotPasswordView.swift` n'est toujours PAS rendu : le flux
 * téléphone n'existe pas, et un segment inerte violerait la loi 4.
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
 * champ, un bouton, puis le retour vers la connexion et le pied de marque. La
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
export type ForgotPasswordDeps = { readonly request: typeof auth.forgotPassword };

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
  const backToLogin = translate(language, 'verifyEmail.backToLogin');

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
    outcome?.kind === 'offline'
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
          <EmailSentNotice email={email}>
            <Link
              to="login"
              replace
              className="grid w-full place-items-center rounded-field px-6 font-semibold"
              style={{
                minHeight: 52,
                border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)',
                color: 'var(--color-ios-ink)',
              }}
            >
              {backToLogin}
            </Link>
          </EmailSentNotice>
        ) : (
          <form onSubmit={handleSubmit} className="grid w-full gap-6" noValidate>
            {/* L'ENVELOPPE POUR TOUTE EN-TÊTE — le pendant de la baguette de
                `/login` (#6583) : elle dit de quoi il s'agit sans qu'aucun
                titre n'ait à le répéter. */}
            <span aria-hidden="true" className="mx-auto" style={{ color: FORGOT_PASSWORD_TINT }}>
              <GlyphSvg glyph={AUTH_GLYPHS.envelope} size={56} />
            </span>

            <div className="grid justify-items-center gap-1 text-center">
              <h2 className="text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
                {translate(language, 'login.forgotPassword.label')}
              </h2>
              <p className="text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
                {translateRecovery(language, 'recovery.forgot.lead')}
              </p>
              <InfoHintButton hint={neverHadAPasswordHint} state={neverHadOne} showsLabel />
              <InfoHintText hint={neverHadAPasswordHint} state={neverHadOne} />
            </div>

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

            {banner !== null ? (
              <p role="alert" className="text-center text-caption" style={{ color: 'var(--ios-error)' }}>
                {banner}
              </p>
            ) : null}

            <AuthSubmitButton
              disabled={!isEmailValid(email) || !online}
              isSubmitting={submitting}
              label={translate(language, 'magicLink.submit')}
              busyLabel={translate(language, 'magicLink.submit.busy')}
              background={FORGOT_PASSWORD_TINT}
            />

            {/* LE RETOUR, EN PIED — la place qu'occupent les deux liens de
                `/login`, jamais une croix en haut d'écran (§ doc-comment). */}
            <Link
              to="login"
              replace
              className="inline-flex items-center justify-self-center font-medium text-title"
              style={{ minHeight: 44, color: 'var(--color-ios-ink-2)' }}
            >
              {backToLogin}
            </Link>
          </form>
        )}

        <AuthBrandFooter />
      </div>
    </AuthColumn>
  );
}
