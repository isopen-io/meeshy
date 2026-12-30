import { usernameMaxLength, usernameMinLength } from '@meeshy/shared/types/api-schemas/auth';
import { useEffect, useRef, useState } from 'react';

import { Field } from '@/components/field';
import { FormDialog, FormDialogSubmit, type DialogMark } from '@/components/form-dialog';
import { PasswordInput } from '@/components/password-input';
import { SmsCodeField } from '@/components/sms-code-field';
import { compactPhone } from '@/lib/api/activation';
import type { ApiFailure } from '@/lib/api/http';
import { loadHeldContact, performContactRequest, performContactResend, performShownVerification, performUsernameChange, type HeldContact } from '@/lib/api/identity-actions';
import { identityFailureOf, isUsernameServable, retryDelayOf, type ContactChannel, type IdentityFailure } from '@/lib/api/identity-changes';
import { kernelAccountHasPassword, sendKernelPasswordLink } from '@/lib/api/kernel-destroy';
import type { ProfileActionDeps } from '@/lib/api/profile-actions';
import { loadAccountRecoveryCatalog, translateRecovery } from '@/lib/i18n-account-recovery-catalog';
import { translate } from '@/lib/i18n-catalog';
import { loadIdentityCatalog, translateIdentity, type IdentityCatalogKey } from '@/lib/i18n-identity-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { isEmailValid } from '@/lib/signup-form';
import { withheldRetryDelay } from '@/lib/view/membership-withheld';

/**
 * **CHANGER DE PSEUDO, D'ADRESSE OU DE NUMÉRO DEPUIS MON PROFIL** (#6326).
 *
 * Le mot de passe ne vit que dans l'état de la feuille : effacé dès qu'il part, et avec elle à la fermeture. Un refus
 * se pose sous le champ qu'il vise ; sans champ à viser, sous le formulaire. Une feuille rouverte reprend un
 * changement déjà demandé là où il en est : aucun second envoi à demander pour retrouver le champ du code. Un compte
 * sans mot de passe n'a rien à taper ici : la feuille lui envoie d'abord le lien qui en crée un.
 */

const TINT = 'var(--color-ios-brand)';
const INPUT = 'w-full bg-transparent py-3 text-input outline-none';

type Refusal = { readonly field: string | undefined; readonly text: string };

const FAILURE_TEXT = {
  'wrong-password': 'identity.error.wrongPassword',
  unchanged: 'identity.error.unchanged',
  taken: 'identity.error.taken',
  'domain-refused': 'identity.error.domain',
  'invalid-code': 'identity.error.code',
  expired: 'identity.error.expired',
  'no-pending': 'identity.error.noPending',
  invalid: 'identity.error.invalid',
  'signed-out': 'identity.error.signedOut',
  'rate-limited': 'identity.error.rateLimited',
  offline: 'identity.error.offline',
  unavailable: 'identity.error.unavailable',
} as const satisfies Readonly<Record<IdentityFailure, IdentityCatalogKey>>;

function refusalOf(language: InterfaceLanguage, failure: ApiFailure): Refusal {
  const next = failure.nextChangeAllowedAt === undefined ? Number.NaN : Date.parse(failure.nextChangeAllowedAt);
  if (!Number.isNaN(next)) {
    return { field: failure.field, text: translateIdentity(language, 'identity.error.nextChange', { date: new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(next) }) };
  }
  const kind = identityFailureOf(failure);
  const delay = kind === 'rate-limited' || failure.status === 429 ? withheldRetryDelay(language, retryDelayOf(failure)) : null;
  return { field: failure.field, text: delay === null ? translateIdentity(language, FAILURE_TEXT[kind]) : translateIdentity(language, 'identity.error.rateLimitedIn', { delay }) };
}

/** Un refus sans champ à viser, ou l'absence de réseau, se dit sous les champs. */
function GeneralNotice({ language, online, refusal, fields }: { readonly language: InterfaceLanguage; readonly online: boolean; readonly refusal: Refusal | null; readonly fields: readonly string[] }) {
  const refused = refusal !== null && (refusal.field === undefined || !fields.includes(refusal.field));
  if (online && !refused) return null;
  return (
    <p role={online ? 'alert' : 'status'} className="text-caption" style={{ color: online ? 'var(--ios-error)' : 'var(--color-ios-ink-2)' }}>
      {online && refusal !== null ? refusal.text : translateIdentity(language, 'identity.error.offline')}
    </p>
  );
}

type PasswordKnown = 'reading' | boolean | null;

/** Le compte a-t-il un mot de passe ? Relu au retour sur la page : le lien reçu par e-mail en crée un ailleurs. `null` : inconnu, la passerelle tranche. */
function useAccountPassword(deps: ProfileActionDeps, online: boolean): PasswordKnown {
  const [known, setKnown] = useState<PasswordKnown>('reading');
  const wire = useRef(deps);
  wire.current = deps;
  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    const read = (): void => void kernelAccountHasPassword(wire.current).then((has) => (alive ? setKnown(has) : undefined));
    const shown = (): void => (document.visibilityState === 'visible' ? read() : undefined);
    read();
    document.addEventListener('visibilitychange', shown);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', shown);
    };
  }, [online]);
  return known;
}

type PasswordLink = { readonly notice: Refusal | 'sent' | null; readonly busy: boolean; readonly send: () => Promise<void> };

/** Le lien part à l'adresse du compte, d'ici : `/forgot-password` renvoie un compte connecté à l'accueil. */
function usePasswordLink(language: InterfaceLanguage, deps: ProfileActionDeps, online: boolean): PasswordLink {
  const [notice, setNotice] = useState<PasswordLink['notice']>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (busy || !online || notice === 'sent') return;
    setBusy(true);
    setNotice(null);
    const result = await sendKernelPasswordLink(deps);
    setBusy(false);
    setNotice(result.ok ? 'sent' : refusalOf(language, result));
  };
  return { notice, busy, send };
}

function PasswordLinkNotice({ language, notice }: { readonly language: InterfaceLanguage; readonly notice: PasswordLink['notice'] }) {
  if (notice === null) return null;
  return (
    <p role={notice === 'sent' ? 'status' : 'alert'} className="text-caption" style={{ color: notice === 'sent' ? 'var(--color-ios-ink-2)' : 'var(--ios-error)' }}>
      {notice === 'sent' ? translateRecovery(language, 'recovery.account.linkSent') : notice.text}
    </p>
  );
}

function PasswordToCreate({ title, closeMark, submitMark, language, deps, online, onClose }: SheetProps & { readonly title: string; readonly closeMark: DialogMark; readonly submitMark: DialogMark }) {
  const link = usePasswordLink(language, deps, online);
  return (
    <FormDialog
      title={title}
      closeLabel={translate(language, 'common.cancel')}
      closeMark={closeMark}
      onClose={onClose}
      onSubmit={() => void link.send()}
      submit={<FormDialogSubmit mark={submitMark} label={translateIdentity(language, 'identity.send.email')} ready={online && link.notice !== 'sent'} busy={link.busy} />}
    >
      <p className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translateRecovery(language, 'recovery.account.missing')}
      </p>
      <PasswordLinkNotice language={language} notice={link.notice} />
      <GeneralNotice language={language} online={online} refusal={null} fields={[]} />
    </FormDialog>
  );
}

function CurrentPasswordField({ language, deps, online, value, onValue, refusal }: { readonly language: InterfaceLanguage; readonly deps: ProfileActionDeps; readonly online: boolean; readonly value: string; readonly onValue: (value: string) => void; readonly refusal: Refusal | null }) {
  const [focused, setFocused] = useState(false);
  const link = usePasswordLink(language, deps, online);
  const error = refusal?.field === 'currentPassword' ? refusal.text : undefined;
  return (
    <div className="grid gap-1">
      <Field id="identity-password" label={translateIdentity(language, 'identity.password')} tint={TINT} focused={focused} error={error}>
        {({ id, describedBy }) => (
          <PasswordInput
            id={id}
            value={value}
            onValue={onValue}
            autoComplete="current-password"
            describedBy={describedBy}
            invalid={error !== undefined}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        )}
      </Field>
      <button
        type="button"
        onClick={() => void link.send()}
        disabled={!online || link.busy || link.notice === 'sent'}
        aria-busy={link.busy}
        className="btn-press grid min-h-11 w-fit items-center text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
        style={{ color: TINT }}
      >
        {translateIdentity(language, 'identity.password.forgot')}
      </button>
      <PasswordLinkNotice language={language} notice={link.notice} />
    </div>
  );
}

type SheetProps = {
  readonly language: InterfaceLanguage;
  readonly deps: ProfileActionDeps;
  readonly online: boolean;
  readonly onClose: () => void;
  /** Le changement est accepté et affiché partout : l'hôte l'annonce. */
  readonly onSaved?: (() => void) | undefined;
};

export function UsernameChangeSheet({ language, deps, online, onClose, onSaved }: SheetProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const hasPassword = useAccountPassword(deps, online);
  const error = refusal?.field === 'newUsername' ? refusal.text : undefined;

  const submit = async () => {
    if (busy || !online || hasPassword === 'reading' || password === '') return;
    const newUsername = username.trim();
    if (!isUsernameServable(newUsername)) {
      setRefusal({ field: 'newUsername', text: translateIdentity(language, 'identity.error.invalid') });
      return;
    }
    setBusy(true);
    setRefusal(null);
    setPassword('');
    const outcome = await performUsernameChange({ newUsername, currentPassword: password, deps });
    setBusy(false);
    if (outcome.status === 'saved') {
      onSaved?.();
      onClose();
      return;
    }
    if (outcome.status === 'refused') setRefusal(refusalOf(language, outcome.failure));
    else setRefusal({ field: undefined, text: translateIdentity(language, 'identity.error.offline') });
  };

  if (hasPassword === false) {
    return (
      <PasswordToCreate
        title={translateIdentity(language, 'identity.username.title')}
        closeMark={{ 'data-username-change-close': '' }}
        submitMark={{ 'data-username-change-submit': '' }}
        language={language}
        deps={deps}
        online={online}
        onClose={onClose}
      />
    );
  }

  return (
    <FormDialog
      title={translateIdentity(language, 'identity.username.title')}
      closeLabel={translate(language, 'common.cancel')}
      closeMark={{ 'data-username-change-close': '' }}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        <FormDialogSubmit mark={{ 'data-username-change-submit': '' }} label={translate(language, 'profile.save')} ready={online && hasPassword !== 'reading' && username.trim() !== '' && password !== ''} busy={busy} />
      }
    >
      <Field
        id="identity-username"
        label={translateIdentity(language, 'identity.username.new')}
        tint={TINT}
        focused={focused}
        error={error}
        note={translateIdentity(language, 'identity.username.rule', { min: String(usernameMinLength), max: String(usernameMaxLength) })}
      >
        {({ id, describedBy }) => (
          <input
            id={id}
            data-username-change-new=""
            aria-describedby={describedBy}
            aria-invalid={error !== undefined}
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            autoFocus
            disabled={!online}
            value={username}
            onInput={(event) => setUsername(event.currentTarget.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className={INPUT}
            style={{ color: 'var(--color-ios-ink)' }}
          />
        )}
      </Field>
      <CurrentPasswordField language={language} deps={deps} online={online} value={password} onValue={setPassword} refusal={refusal} />
      <GeneralNotice language={language} online={online} refusal={refusal} fields={['newUsername', 'currentPassword']} />
    </FormDialog>
  );
}

const servableContact = (channel: ContactChannel, typed: string): string | null => {
  if (channel === 'phone') return compactPhone(typed);
  return isEmailValid(typed) ? typed.trim() : null;
};

export function ContactChangeSheet({ channel, language, deps, online, onClose, onSaved }: SheetProps & { readonly channel: ContactChannel }) {
  const [value, setValue] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<HeldContact | null>(null);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const hasPassword = useAccountPassword(deps, online);
  const isPhone = channel === 'phone';
  const field = pending === null ? 'value' : 'code';
  const error = refusal?.field === field && (pending === null || isPhone) ? refusal.text : undefined;

  /* Un changement déjà demandé, tenu par la passerelle : la feuille reprend au code, ou à l'attente du lien. */
  const typing = useRef(false);
  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    void loadHeldContact(deps, channel).then((held) => {
      if (alive && !typing.current && held.ok && held.data !== null && !held.data.expired) setPending(held.data);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, online]);

  const ask = async () => {
    const wanted = servableContact(channel, value);
    if (wanted === null) {
      setRefusal({ field: 'value', text: translateIdentity(language, 'identity.error.invalid') });
      return;
    }
    setPassword('');
    setBusy(true);
    const asked = await performContactRequest({ channel, value: wanted, currentPassword: password, deps });
    setBusy(false);
    if (asked.ok) setPending(asked.data);
    else setRefusal(refusalOf(language, asked));
  };

  /* La demande n'existe plus (annulée, terminée ailleurs) : la feuille revient au départ, et le dit. */
  const refuse = (failure: ApiFailure) => {
    if (identityFailureOf(failure) !== 'no-pending') return setRefusal(refusalOf(language, failure));
    setPending(null);
    setRefusal({ field: undefined, text: refusalOf(language, failure).text });
  };

  const prove = async (shown: string) => {
    setBusy(true);
    const outcome = await performShownVerification({ channel, shown, code, deps });
    setBusy(false);
    setCode('');
    if (outcome.status === 'saved') {
      onSaved?.();
      onClose();
      return;
    }
    if (outcome.status === 'replaced') {
      setPending(outcome.held);
      setRefusal({ field: 'code', text: translateIdentity(language, 'identity.error.replaced') });
    } else if (outcome.status === 'refused') refuse(outcome.failure);
    else setRefusal({ field: undefined, text: translateIdentity(language, 'identity.error.offline') });
  };

  const submit = () => {
    if (busy || !online || (pending === null && hasPassword === 'reading')) return;
    setRefusal(null);
    setResent(false);
    if (pending === null && password !== '') void ask();
    if (pending !== null && isPhone && code.length === 6) void prove(pending.value);
  };

  const resend = async () => {
    if (busy || !online) return;
    setRefusal(null);
    setResent(false);
    setBusy(true);
    const result = await performContactResend({ channel, deps });
    setBusy(false);
    if (!result.ok) return refuse(result);
    setPending((held) => (result.data.value === '' && held !== null ? { ...result.data, value: held.value } : result.data));
    setCode('');
    setResent(result.data.delivery === 'sent');
  };

  const restart = () => {
    setPending(null);
    setCode('');
    setRefusal(null);
    setResent(false);
  };

  if (pending === null && hasPassword === false) {
    return (
      <PasswordToCreate
        title={translateIdentity(language, isPhone ? 'identity.phone.title' : 'identity.email.title')}
        closeMark={{ 'data-contact-change-close': '' }}
        submitMark={{ 'data-contact-change-submit': '' }}
        language={language}
        deps={deps}
        online={online}
        onClose={onClose}
      />
    );
  }

  return (
    <FormDialog
      title={translateIdentity(language, isPhone ? 'identity.phone.title' : 'identity.email.title')}
      closeLabel={translate(language, 'common.cancel')}
      closeMark={{ 'data-contact-change-close': '' }}
      onClose={onClose}
      onSubmit={submit}
      submit={
        pending !== null && !isPhone ? null : (
          <FormDialogSubmit
            mark={{ 'data-contact-change-submit': '' }}
            label={translateIdentity(language, pending !== null ? 'identity.verify' : isPhone ? 'identity.send.phone' : 'identity.send.email')}
            ready={online && (pending === null ? hasPassword !== 'reading' && value.trim() !== '' && password !== '' : code.length === 6)}
            busy={busy}
          />
        )
      }
    >
      {pending === null ? (
        <>
          <Field
            id="identity-contact"
            label={translateIdentity(language, isPhone ? 'identity.phone.new' : 'identity.email.new')}
            tint={TINT}
            focused={focused}
            error={error}
            {...(isPhone ? { note: translateIdentity(language, 'identity.phone.hint') } : {})}
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                data-contact-change-value=""
                aria-describedby={describedBy}
                aria-invalid={error !== undefined}
                dir="ltr"
                type={isPhone ? 'tel' : 'email'}
                inputMode={isPhone ? 'tel' : 'email'}
                autoComplete={isPhone ? 'tel' : 'email'}
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                autoFocus
                disabled={!online}
                value={value}
                onInput={(event) => {
                  typing.current = true;
                  setValue(event.currentTarget.value);
                }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                className={INPUT}
                style={{ color: 'var(--color-ios-ink)' }}
              />
            )}
          </Field>
          <CurrentPasswordField language={language} deps={deps} online={online} value={password} onValue={setPassword} refusal={refusal} />
        </>
      ) : (
        <>
          <p role="status" className="text-body" style={{ color: 'var(--color-ios-ink-2)', overflowWrap: 'anywhere' }}>
            {translateIdentity(language, pending.delivery === 'not-sent' ? 'identity.notSent' : pending.delivery === 'unknown' ? 'identity.waiting' : isPhone ? 'identity.sent.phone' : 'identity.sent.email', { value: `⁦${pending.value}⁩` })}
          </p>
          {isPhone ? (
            <SmsCodeField
              id="identity-code"
              label={translateIdentity(language, 'identity.code')}
              value={code}
              onValue={setCode}
              error={error}
              disabled={!online}
              marker={{ 'data-contact-change-code': '' }}
            />
          ) : null}
          <div className="flex flex-wrap justify-between gap-x-4">
            <button type="button" onClick={restart} disabled={busy} className="btn-press min-h-11 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60" style={{ color: TINT }}>
              {translateIdentity(language, 'identity.edit')}
            </button>
            <button
              type="button"
              data-contact-change-resend=""
              onClick={() => void resend()}
              disabled={busy || !online}
              aria-busy={busy}
              className="btn-press min-h-11 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
              style={{ color: TINT }}
            >
              {translateIdentity(language, 'identity.resend')}
            </button>
          </div>
          <p role="status" className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {resent ? translateIdentity(language, 'identity.resent') : ''}
          </p>
        </>
      )}
      <GeneralNotice language={language} online={online} refusal={refusal} fields={pending === null ? ['value', 'currentPassword'] : isPhone ? ['code'] : []} />
    </FormDialog>
  );
}

/** Les textes de ces feuilles : l'hôte les attend avant d'en ouvrir une. */
export const prepareCredentials = (language: InterfaceLanguage): Promise<unknown> => Promise.all([loadIdentityCatalog(language), loadAccountRecoveryCatalog(language)]);

export type CredentialsTarget = 'username' | ContactChannel;

/** L'unique porte de la page : la feuille du contact ou du pseudo que la rangée touchée désigne. */
export function CredentialsSheet({ target, ...sheet }: SheetProps & { readonly target: CredentialsTarget }) {
  return target === 'username' ? <UsernameChangeSheet {...sheet} /> : <ContactChangeSheet {...sheet} channel={target} />;
}
