import { usernameMaxLength, usernameMinLength } from '@meeshy/shared/types/api-schemas/auth';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

import '@/styles/sheet-motion.css';

import { Field } from '@/components/field';
import { PasswordInput } from '@/components/password-input';
import { phonePrimaryButton, phoneSecondaryButton } from '@/components/phone-code-form';
import { compactPhone } from '@/lib/api/activation';
import type { ApiFailure } from '@/lib/api/http';
import { performContactVerification, performUsernameChange } from '@/lib/api/identity-actions';
import {
  identityFailureOf,
  initiateContactChange,
  isUsernameServable,
  loadContactChangeStatus,
  resendContactChange,
  type ContactChannel,
  type IdentityFailure,
} from '@/lib/api/identity-changes';
import type { ProfileActionDeps } from '@/lib/api/profile-actions';
import { translate } from '@/lib/i18n-catalog';
import { loadIdentityCatalog, translateIdentity, type IdentityCatalogKey } from '@/lib/i18n-identity-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { isEmailValid } from '@/lib/signup-form';
import { DIALOG_MOTION_STYLE, useDialogExit } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import { Link } from '@/routes/route-table';

/**
 * **CHANGER DE PSEUDO, D'ADRESSE OU DE NUMÉRO DEPUIS MON PROFIL** (#6326).
 *
 * Le mot de passe ne vit que dans l'état de la feuille : effacé dès qu'il part, et avec elle à la fermeture. Un refus
 * se pose sous le champ qu'il vise ; sans champ à viser, sous le formulaire. Une feuille rouverte reprend un
 * changement déjà demandé là où il en est : aucun second envoi à demander pour retrouver le champ du code.
 */

const TINT = 'var(--color-ios-brand)';
const INPUT = 'w-full bg-transparent py-3 text-input outline-none';
const BUTTON = 'grid min-w-0 flex-auto place-items-center rounded-chip px-4 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60';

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
  return { field: failure.field, text: translateIdentity(language, FAILURE_TEXT[identityFailureOf(failure)]) };
}

function IdentityDialog({
  title,
  language,
  online,
  refusal,
  fields,
  closeMark,
  onClose,
  onSubmit,
  children,
  submit,
}: {
  readonly title: string;
  readonly language: InterfaceLanguage;
  readonly online: boolean;
  readonly refusal: Refusal | null;
  /** Les champs montrés : un refus qui en vise un autre se dit sous le formulaire. */
  readonly fields: readonly string[];
  readonly closeMark: Readonly<Record<string, string>>;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
  readonly submit: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useBackDismiss(onClose);
  const { leave } = useDialogExit(ref, { kind: 'confirm' });

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return undefined;
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const general = !online
    ? translateIdentity(language, 'identity.error.offline')
    : refusal !== null && (refusal.field === undefined || !fields.includes(refusal.field))
      ? refusal.text
      : null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-card p-0 backdrop:bg-veil"
      style={{ ...DIALOG_MOTION_STYLE, backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', border: 0 }}
    >
      <form
        noValidate
        className="grid gap-3 p-5"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (online) onSubmit();
        }}
      >
        <h2 id={titleId} className="text-thread font-extrabold">
          {title}
        </h2>
        {children}
        {general === null ? null : (
          <p role={online ? 'alert' : 'status'} className="text-caption" style={{ color: online ? 'var(--ios-error)' : 'var(--color-ios-ink-2)' }}>
            {general}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2.5">
          <button type="button" {...closeMark} onClick={leave} className={`btn-press ${BUTTON} text-body font-semibold`} style={{ ...phoneSecondaryButton, minHeight: 48 }}>
            {translate(language, 'common.cancel')}
          </button>
          {submit}
        </div>
      </form>
    </dialog>
  );
}

function SubmitButton({ mark, label, ready, busy }: { readonly mark: Readonly<Record<string, string>>; readonly label: string; readonly ready: boolean; readonly busy: boolean }) {
  return (
    <button type="submit" {...mark} disabled={!ready || busy} aria-busy={busy} className={`btn-press ${BUTTON} text-body font-bold text-ios-on-brand`} style={phonePrimaryButton}>
      {label}
    </button>
  );
}

function CurrentPasswordField({ language, value, onValue, refusal }: { readonly language: InterfaceLanguage; readonly value: string; readonly onValue: (value: string) => void; readonly refusal: Refusal | null }) {
  const [focused, setFocused] = useState(false);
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
      <Link to="forgotPassword" className="btn-press grid min-h-11 w-fit items-center text-caption font-semibold" style={{ color: TINT }}>
        {translateIdentity(language, 'identity.password.forgot')}
      </Link>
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
  const error = refusal?.field === 'newUsername' ? refusal.text : undefined;

  const submit = async () => {
    if (busy || password === '') return;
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

  return (
    <IdentityDialog
      title={translateIdentity(language, 'identity.username.title')}
      language={language}
      online={online}
      refusal={refusal}
      fields={['newUsername', 'currentPassword']}
      closeMark={{ 'data-username-change-close': '' }}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        <SubmitButton mark={{ 'data-username-change-submit': '' }} label={translate(language, 'profile.save')} ready={online && username.trim() !== '' && password !== ''} busy={busy} />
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
            autoComplete="username"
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
      <CurrentPasswordField language={language} value={password} onValue={setPassword} refusal={refusal} />
    </IdentityDialog>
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
  const [pending, setPending] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const isPhone = channel === 'phone';
  const field = pending === null ? 'value' : 'code';
  const error = refusal?.field === field && (pending === null || isPhone) ? refusal.text : undefined;

  /* Un changement déjà demandé, tenu par la passerelle : la feuille reprend au code, ou à l'attente du lien. */
  const typing = useRef(false);
  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    void loadContactChangeStatus(deps).then((status) => {
      if (!alive || typing.current || !status.ok) return;
      const mine = status.data[channel];
      const expired = mine.expiresAt !== null && Date.parse(mine.expiresAt) <= Date.now();
      if (mine.pending && !expired) setPending(mine.value ?? '');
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
    const asked = await initiateContactChange(deps, { channel, value: wanted, currentPassword: password });
    setBusy(false);
    if (!asked.ok) setRefusal(refusalOf(language, asked));
    else setPending(asked.data.pendingValue);
  };

  const prove = async () => {
    setBusy(true);
    const outcome = await performContactVerification({ channel, code, deps });
    setBusy(false);
    setCode('');
    if (outcome.status === 'saved') {
      onSaved?.();
      onClose();
      return;
    }
    if (outcome.status === 'refused') setRefusal(refusalOf(language, outcome.failure));
    else setRefusal({ field: undefined, text: translateIdentity(language, 'identity.error.offline') });
  };

  const submit = () => {
    if (busy) return;
    setRefusal(null);
    setResent(false);
    if (pending === null && password !== '') void ask();
    if (pending !== null && isPhone && code.length === 6) void prove();
  };

  const resend = async () => {
    if (busy || !online) return;
    setRefusal(null);
    setResent(false);
    setBusy(true);
    const result = await resendContactChange(deps, channel);
    setBusy(false);
    if (result.ok) setResent(true);
    else setRefusal({ field: undefined, text: refusalOf(language, result).text });
  };

  const restart = () => {
    setPending(null);
    setCode('');
    setRefusal(null);
    setResent(false);
  };

  return (
    <IdentityDialog
      title={translateIdentity(language, isPhone ? 'identity.phone.title' : 'identity.email.title')}
      language={language}
      online={online}
      refusal={refusal}
      fields={pending === null ? ['value', 'currentPassword'] : isPhone ? ['code'] : []}
      closeMark={{ 'data-contact-change-close': '' }}
      onClose={onClose}
      onSubmit={submit}
      submit={
        pending !== null && !isPhone ? null : (
          <SubmitButton
            mark={{ 'data-contact-change-submit': '' }}
            label={translateIdentity(language, pending !== null ? 'identity.verify' : isPhone ? 'identity.send.phone' : 'identity.send.email')}
            ready={online && (pending === null ? value.trim() !== '' && password !== '' : code.length === 6)}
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
          <CurrentPasswordField language={language} value={password} onValue={setPassword} refusal={refusal} />
        </>
      ) : (
        <>
          <p role="status" className="text-body" style={{ color: 'var(--color-ios-ink-2)', overflowWrap: 'anywhere' }}>
            {translateIdentity(language, isPhone ? 'identity.sent.phone' : 'identity.sent.email', { value: `⁦${pending}⁩` })}
          </p>
          {isPhone ? (
            <Field id="identity-code" label={translateIdentity(language, 'identity.code')} tint={TINT} focused={focused} error={error}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  data-contact-change-code=""
                  aria-describedby={describedBy}
                  aria-invalid={error !== undefined}
                  dir="ltr"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  enterKeyHint="done"
                  autoFocus
                  disabled={!online}
                  value={code}
                  onInput={(event) => setCode(event.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  placeholder="000000"
                  className={`${INPUT} text-center font-semibold tracking-wide`}
                  style={{ color: 'var(--color-ios-ink)' }}
                />
              )}
            </Field>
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
    </IdentityDialog>
  );
}

/** Les textes de ces feuilles : l'hôte les attend avant d'en ouvrir une. */
export const prepareCredentials = (language: InterfaceLanguage): Promise<unknown> => loadIdentityCatalog(language);

export type CredentialsTarget = 'username' | ContactChannel;

/** L'unique porte de la page : la feuille du contact ou du pseudo que la rangée touchée désigne. */
export function CredentialsSheet({ target, ...sheet }: SheetProps & { readonly target: CredentialsTarget }) {
  return target === 'username' ? <UsernameChangeSheet {...sheet} /> : <ContactChangeSheet {...sheet} channel={target} />;
}
