import { useEffect, useRef, useState, type FormEvent } from 'react';

import { AuthRefusal, AuthSubmitButton } from '@/components/auth-chrome';
import { CountrySheet } from '@/components/country-sheet';
import { Field } from '@/components/field';
import { SignupPhoneGlass } from '@/components/signup-phone-glass';
import { SmsCodeField } from '@/components/sms-code-field';
import { httpTransport } from '@/lib/api/client';
import { createPhoneRecoveryClient, type MaskedAccount, type PhoneRecoveryClient } from '@/lib/api/phone-recovery';
import { translate } from '@/lib/i18n-catalog';
import { loadPhoneRecoveryCatalog, translatePhoneRecovery } from '@/lib/i18n-phone-recovery-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { defaultCountry, isEmailValid, isPhoneValid, normalizedPhoneDigits } from '@/lib/signup-form';
import { resolvePhoneRecovery, type PhoneRecoveryRefusal } from '@/lib/view/phone-recovery-feedback';
import { useSmsResend } from '@/lib/view/use-sms-resend';
import { href, navigate } from '@/routes/route-table';

/**
 * **MOT DE PASSE OUBLIÉ, PAR TÉLÉPHONE** (#6650) — numéro, puis l'identité que la passerelle ne montre que MASQUÉE et
 * qu'il faut écrire en entier, puis le code SMS. Le code vérifié ouvre la page de réinitialisation, son jeton dans le
 * FRAGMENT de l'adresse, relevé par elle avant de s'afficher (`email-link-search.ts`) : jamais dans une requête.
 *
 * Une demande expirée ou des essais épuisés ramènent au numéro, et tout ce qui avait été saisi ensuite est oublié.
 */

export type PhoneRecoveryDeps = Pick<PhoneRecoveryClient, 'lookup' | 'verifyIdentity' | 'verifyCode' | 'resendCode'>;

const TINT = 'var(--color-ios-brand)';
const defaultDeps: PhoneRecoveryDeps = createPhoneRecoveryClient({ transport: httpTransport });

/** Les textes de cette voie : l'hôte les attend avant de la montrer. */
export const preparePhoneRecovery = (language: InterfaceLanguage): Promise<unknown> => loadPhoneRecoveryCatalog(language);

type Step =
  | { readonly kind: 'phone' }
  | { readonly kind: 'identity'; readonly tokenId: string; readonly account: MaskedAccount }
  | { readonly kind: 'code'; readonly tokenId: string };

const START: Step = { kind: 'phone' };
const RESTARTS: ReadonlySet<string> = new Set(['session-expired', 'attempts-exhausted']);

export function PhoneRecovery({ language, online, deps = defaultDeps }: { readonly language: InterfaceLanguage; readonly online: boolean; readonly deps?: PhoneRecoveryDeps | undefined }) {
  const locale = typeof navigator === 'object' && typeof navigator.language === 'string' ? navigator.language : 'fr-FR';
  const [country, setCountry] = useState(() => defaultCountry(locale));
  const [choosingCountry, setChoosingCountry] = useState(false);
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step>(START);
  const [focused, setFocused] = useState<'phone' | 'username' | 'email' | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<PhoneRecoveryRefusal | null>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const resend = useSmsResend();

  useEffect(() => {
    if (step.kind === 'phone') phoneInput.current?.focus();
  }, [step.kind]);

  const restart = () => {
    setStep(START);
    setUsername('');
    setEmail('');
    setCode('');
  };

  const ready =
    online &&
    (step.kind === 'phone' ? isPhoneValid(phone) : step.kind === 'identity' ? username.trim() !== '' && isEmailValid(email) : code.length === 6);

  const ask = () => {
    if (step.kind === 'phone') return deps.lookup({ phoneNumber: normalizedPhoneDigits(phone), countryCode: country.id });
    if (step.kind === 'identity') return deps.verifyIdentity({ tokenId: step.tokenId, fullUsername: username.trim().replace(/^@/, ''), fullEmail: email.trim() });
    return deps.verifyCode({ tokenId: step.tokenId, code });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setRefusal(null);
    const outcome = resolvePhoneRecovery(await ask(), language);
    setBusy(false);
    if (outcome.kind === 'identity') setStep(outcome);
    else if (outcome.kind === 'code' && step.kind === 'identity') setStep({ kind: 'code', tokenId: step.tokenId });
    else if (outcome.kind === 'reset-token') navigate(`${href('resetPassword')}#token=${encodeURIComponent(outcome.resetToken)}`, true);
    else if ('message' in outcome) {
      setRefusal(outcome);
      setCode('');
      if (RESTARTS.has(outcome.kind)) restart();
    }
  };

  const sendAgain = async () => {
    if (step.kind !== 'code' || busy || !online) return;
    setRefusal(null);
    resend.start();
    const result = await deps.resendCode(step.tokenId);
    if (result.ok) return resend.sent();
    const outcome = resolvePhoneRecovery(result, language);
    if (!('message' in outcome)) return;
    setRefusal(outcome);
    if (RESTARTS.has(outcome.kind)) restart();
  };

  return (
    <>
      <form onSubmit={(event) => void submit(event)} className="grid w-full gap-6" noValidate data-phone-recovery={step.kind}>
        <p role="status" className="text-center text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
          {step.kind === 'phone'
            ? translatePhoneRecovery(language, 'phoneRecovery.lead')
            : step.kind === 'identity'
              ? translatePhoneRecovery(language, 'phoneRecovery.found')
              : translatePhoneRecovery(language, 'phoneRecovery.sent', { phone: `⁦${country.dialCode} ${phone.trim()}⁩` })}
        </p>

        {step.kind === 'phone' ? (
          <SignupPhoneGlass
            language={language}
            locale={locale}
            country={country}
            phoneDigits={phone}
            onPhoneDigits={setPhone}
            onOpenCountry={() => setChoosingCountry(true)}
            focused={focused === 'phone'}
            onFocus={() => setFocused('phone')}
            onBlur={() => setFocused(null)}
            error={undefined}
            inputRef={phoneInput}
          />
        ) : null}

        {step.kind === 'identity' ? (
          <div className="grid gap-4">
            <Field
              id="recovery-username"
              label={translatePhoneRecovery(language, 'phoneRecovery.found.username')}
              tint={TINT}
              focused={focused === 'username'}
              {...(step.account.username === undefined ? {} : { note: `⁦${step.account.username}⁩` })}
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  dir="ltr"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  autoFocus
                  value={username}
                  onInput={(event) => setUsername(event.currentTarget.value)}
                  onFocus={() => setFocused('username')}
                  onBlur={() => setFocused(null)}
                  className="w-full bg-transparent py-3 text-input outline-none"
                  style={{ color: 'var(--color-ios-ink)' }}
                />
              )}
            </Field>
            <Field
              id="recovery-email"
              label={translatePhoneRecovery(language, 'phoneRecovery.found.email')}
              tint={TINT}
              focused={focused === 'email'}
              {...(step.account.email === undefined ? {} : { note: `⁦${step.account.email}⁩` })}
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  dir="ltr"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="send"
                  value={email}
                  onInput={(event) => setEmail(event.currentTarget.value)}
                  onFocus={() => setFocused('email')}
                  onBlur={() => setFocused(null)}
                  className="w-full bg-transparent py-3 text-input outline-none"
                  style={{ color: 'var(--color-ios-ink)' }}
                />
              )}
            </Field>
          </div>
        ) : null}

        {step.kind === 'code' ? (
          <SmsCodeField id="recovery-code" label={translatePhoneRecovery(language, 'phoneRecovery.code')} value={code} onValue={setCode} />
        ) : null}

        {!online ? (
          <p role="status" className="text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {translate(language, 'common.offline')}
          </p>
        ) : refusal === null ? null : (
          <AuthRefusal>{refusal.message}</AuthRefusal>
        )}

        <AuthSubmitButton
          disabled={!ready}
          isSubmitting={busy}
          label={translatePhoneRecovery(language, step.kind === 'phone' ? 'phoneRecovery.find' : step.kind === 'identity' ? 'phoneRecovery.found.submit' : 'phoneRecovery.verify')}
          busyLabel={translatePhoneRecovery(language, 'phoneRecovery.working')}
          background={TINT}
        />

        {step.kind === 'phone' ? null : (
          <div className="flex flex-wrap justify-between gap-x-4">
            <button type="button" onClick={restart} disabled={busy} className="btn-press min-h-11 text-caption font-semibold focus-visible:outline-2 disabled:opacity-60" style={{ color: TINT }}>
              {translatePhoneRecovery(language, 'phoneRecovery.restart')}
            </button>
            {step.kind === 'code' ? (
              <button
                type="button"
                onClick={() => void sendAgain()}
                disabled={busy || !online || resend.waiting}
                className="btn-press min-h-11 text-caption font-semibold focus-visible:outline-2 disabled:opacity-60"
                style={{ color: TINT }}
              >
                {translatePhoneRecovery(language, resend.wasSent ? 'phoneRecovery.resent' : 'phoneRecovery.resend')}
              </button>
            ) : null}
          </div>
        )}
      </form>
      {choosingCountry ? (
        <CountrySheet
          selected={country.id}
          onSelect={(chosen) => {
            setCountry(chosen);
            setChoosingCountry(false);
          }}
          onClose={() => setChoosingCountry(false)}
        />
      ) : null}
    </>
  );
}
