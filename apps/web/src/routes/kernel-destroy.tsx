import { useEffect, useId, useState, type FormEvent } from 'react';
import { useStore } from 'zustand/react';

import { useForgetWhenHidden } from '@/components/kernel/use-forget-when-hidden';
import { PasswordInput } from '@/components/password-input';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { confirmKernelDestroy, kernelAccountHasPassword, kernelDestroyFailureOf, sendKernelPasswordLink, type KernelDestroyFailure } from '@/lib/api/kernel-destroy';
import { reachFailureOf, type ReachFailure } from '@/lib/api/link-failure';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { translateKernelDestroy } from '@/lib/i18n-kernel-destroy';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { forgetEmailLinkSecret } from '@/lib/links/email-link-secret';
import { useEmailLinkSearch } from '@/lib/links/email-link-search';

import { ActionButton, ActionLink, LinkAlert, LinkPage, LinkText, ReachFailurePage, SignedOutPage } from './link-page-parts';

/**
 * **`/kernel/destroy#token=` — DÉTRUIRE MY KERNEL DEPUIS LE COURRIEL** (#21480).
 * L'adresse que la passerelle compose dans les alertes après des échecs de
 * code (`kernel-effects.ts`) : quelqu'un essaie d'ouvrir le coffre, et la
 * personne préfère tout effacer.
 *
 * **Sous session, au clic.** La route porte `fastify.authenticate` ; sans
 * session, rien n'est dépensé et la page dit quoi faire (`SignedOutPage`).
 * Connecté, la page DIT la conséquence — irréversible, rien ne se récupère —
 * et demande le mot de passe du compte (#26091), que la passerelle vérifie. Un
 * mauvais mot de passe laisse le lien vivant ; un compte qui n'en a pas reçoit
 * de quoi en créer un.
 */

export type KernelDestroyDeps = {
  readonly confirm: (token: string, password: string) => Promise<ApiResult<null>>;
  readonly sendPasswordLink: () => Promise<ApiResult<null>>;
  /** Lu à l'ouverture : un compte sans mot de passe n'a rien à taper. `null` : inconnu. */
  readonly hasPassword: () => Promise<boolean | null>;
};

const GATEWAY_DEPS: KernelDestroyDeps = {
  confirm: (token, password) => confirmKernelDestroy(apiDeps, token, password),
  sendPasswordLink: () => sendKernelPasswordLink(apiDeps),
  hasPassword: () => kernelAccountHasPassword(apiDeps),
};

const FIELD_CLASS = 'w-full rounded-field px-4 text-body focus-visible:outline-2';

const FIELD_STYLE = {
  minHeight: 52,
  color: 'var(--color-ios-ink)',
  backgroundColor: 'var(--color-ios-card)',
  border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)',
  outlineColor: 'var(--color-ios-brand)',
} as const;

const REFUSED_FIELD_STYLE = { ...FIELD_STYLE, border: '1px solid var(--color-error)' } as const;

export function KernelDestroyPage({
  token,
  signedIn,
  language,
  deps,
}: {
  readonly token: string | null;
  readonly signedIn: boolean;
  readonly language: InterfaceLanguage;
  readonly deps: KernelDestroyDeps;
}) {
  if (token === null || token === '') return <KernelDestroyRefused language={language} failure="missing" />;
  if (!signedIn) return <SignedOutPage language={language} fromEmail />;
  return <KernelDestroyConfirmation token={token} language={language} deps={deps} />;
}

export default function KernelDestroyScreen() {
  const search = useEmailLinkSearch();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  return <KernelDestroyPage token={search.get('token')} signedIn={signedIn} language={currentInterfaceLanguage()} deps={GATEWAY_DEPS} />;
}

type DestroyState =
  | { readonly phase: 'asking'; readonly refused: boolean }
  | { readonly phase: 'destroying' }
  | { readonly phase: 'done' }
  | { readonly phase: 'failed'; readonly failure: Exclude<KernelDestroyFailure, 'wrong-password'> };

function KernelDestroyConfirmation({ token, language, deps }: { readonly token: string; readonly language: InterfaceLanguage; readonly deps: KernelDestroyDeps }) {
  const [state, setState] = useState<DestroyState>({ phase: 'asking', refused: false });
  const [password, setPassword] = useState('');
  useForgetWhenHidden(() => setPassword(''));
  const fieldId = useId();
  const alertId = useId();
  const refused = state.phase === 'asking' && state.refused;

  useEffect(() => {
    let isHere = true;
    void deps.hasPassword().then((known) => {
      if (isHere && known === false) setState((current) => (current.phase === 'asking' ? { phase: 'failed', failure: 'no-password' } : current));
    });
    return () => {
      isHere = false;
    };
  }, [deps]);

  useEffect(() => {
    if (!refused) return;
    const field = document.getElementById(fieldId);
    if (!(field instanceof HTMLInputElement)) return;
    field.focus();
    field.select();
  }, [state, refused, fieldId]);

  const destroy = async (event: FormEvent) => {
    event.preventDefault();
    if (password === '' || state.phase === 'destroying') return;
    setState({ phase: 'destroying' });
    const result = await deps.confirm(token, password);
    if (result.ok) {
      setPassword('');
      forgetEmailLinkSecret();
      setState({ phase: 'done' });
      return;
    }
    const failure = kernelDestroyFailureOf(result);
    if (failure === 'invalid' || failure === 'gone') forgetEmailLinkSecret();
    setState(failure === 'wrong-password' ? { phase: 'asking', refused: true } : { phase: 'failed', failure });
  };

  if (state.phase === 'done') {
    return (
      <LinkPage glyph="check" tone="success" title={translateKernelDestroy(language, 'kernelDestroy.done.title')} body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.done.body')}</LinkText>}>
        <ActionLink to="home" tone="primary">
          {translateKernelDestroy(language, 'kernelDestroy.home')}
        </ActionLink>
      </LinkPage>
    );
  }
  if (state.phase === 'failed') {
    const { failure } = state;
    if (failure === 'signed-out') return <SignedOutPage language={language} fromEmail />;
    if (failure === 'offline' || failure === 'rate-limited' || failure === 'unavailable') {
      return <ReachFailurePage language={language} failure={failure} onRetry={() => setState({ phase: 'asking', refused: false })} />;
    }
    if (failure === 'no-password') return <KernelPasswordMissing language={language} deps={deps} />;
    return <KernelDestroyRefused language={language} failure={failure} />;
  }

  const busy = state.phase === 'destroying';
  return (
    <LinkPage glyph="warningCircle" tone="danger" title={translateKernelDestroy(language, 'kernelDestroy.title')} body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.body')}</LinkText>} busy={busy}>
      <form className="grid gap-3 text-start" noValidate onSubmit={(event) => void destroy(event)}>
        <label htmlFor={fieldId} style={{ color: 'var(--color-ios-ink)' }}>
          {translateKernelDestroy(language, 'kernelDestroy.password')}
        </label>
        <PasswordInput
          id={fieldId}
          autoComplete="current-password"
          value={password}
          onValue={setPassword}
          invalid={refused}
          describedBy={refused ? alertId : undefined}
          className={FIELD_CLASS}
          style={refused ? REFUSED_FIELD_STYLE : FIELD_STYLE}
        />
        {refused ? <LinkAlert id={alertId}>{translateKernelDestroy(language, 'kernelDestroy.wrongPassword')}</LinkAlert> : null}
        <ActionButton type="submit" tone="danger" disabled={busy || password === ''} busy={busy} data={{ 'data-kernel-destroy': 'confirm' }}>
          {translateKernelDestroy(language, 'kernelDestroy.confirm')}
        </ActionButton>
      </form>
      <ActionLink to="home" tone="secondary">
        {translateKernelDestroy(language, 'kernelDestroy.keep')}
      </ActionLink>
    </LinkPage>
  );
}

type PasswordLinkState = { readonly phase: 'offered' | 'sending' | 'sent' } | { readonly phase: 'failed'; readonly failure: ReachFailure };

/** Rien ne s'efface sans mot de passe : la page envoie de quoi en créer un, puis le courriel d'alerte se rouvre. */
function KernelPasswordMissing({ language, deps }: { readonly language: InterfaceLanguage; readonly deps: KernelDestroyDeps }) {
  const [state, setState] = useState<PasswordLinkState>({ phase: 'offered' });

  const send = async () => {
    setState({ phase: 'sending' });
    const result = await deps.sendPasswordLink();
    setState(result.ok ? { phase: 'sent' } : { phase: 'failed', failure: reachFailureOf(result) });
  };

  if (state.phase === 'failed') {
    return <ReachFailurePage language={language} failure={state.failure} onRetry={() => setState({ phase: 'offered' })} />;
  }
  if (state.phase === 'sent') {
    return (
      <LinkPage glyph="envelopeOpen" tone="brand" title={translate(language, 'emailSent.title')} body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.noPassword.sent')}</LinkText>}>
        <ActionLink to="home" tone="secondary">
          {translateKernelDestroy(language, 'kernelDestroy.home')}
        </ActionLink>
      </LinkPage>
    );
  }
  const busy = state.phase === 'sending';
  return (
    <LinkPage glyph="lock" tone="brand" title={translateKernelDestroy(language, 'kernelDestroy.noPassword.title')} body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.noPassword.body')}</LinkText>} busy={busy}>
      <ActionButton disabled={busy} busy={busy} onClick={() => void send()}>
        {translateKernelDestroy(language, 'kernelDestroy.noPassword.action')}
      </ActionButton>
      <ActionLink to="home" tone="secondary">
        {translateKernelDestroy(language, 'kernelDestroy.keep')}
      </ActionLink>
    </LinkPage>
  );
}

const REFUSAL_COPY = {
  missing: 'kernelDestroy.missing',
  invalid: 'kernelDestroy.invalid',
  gone: 'kernelDestroy.gone',
} as const;

function KernelDestroyRefused({ language, failure }: { readonly language: InterfaceLanguage; readonly failure: keyof typeof REFUSAL_COPY }) {
  return (
    <LinkPage glyph="warningCircle" tone="danger" title={translateKernelDestroy(language, 'kernelDestroy.failed.title')} body={<LinkText>{translateKernelDestroy(language, REFUSAL_COPY[failure])}</LinkText>}>
      <ActionLink to="home" tone="secondary">
        {translateKernelDestroy(language, 'kernelDestroy.home')}
      </ActionLink>
    </LinkPage>
  );
}
