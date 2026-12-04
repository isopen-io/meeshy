import { useState } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { confirmKernelDestroy, kernelDestroyFailureOf, type KernelDestroyFailure, type KernelDestroyed } from '@/lib/api/kernel-destroy';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { translateKernelDestroy } from '@/lib/i18n-kernel-destroy-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { forgetEmailLinkSecret } from '@/lib/links/email-link-secret';
import { useEmailLinkSearch } from '@/lib/links/email-link-search';

import { ActionButton, ActionLink, LinkPage, LinkText, ReachFailurePage, SignedOutPage } from './link-page-parts';

/**
 * **`/kernel/destroy?token=` — « TOUT SUPPRIMER » DEPUIS LE COURRIEL D'ALERTE**
 * (#21482, #21489). L'adresse que la passerelle compose quand des essais de
 * code échouent sur le coffre (`services/kernel/kernel-effects.ts`).
 *
 * **Rien ne part au montage.** À l'inverse d'un lien de confirmation, celui-ci
 * détruit un coffre de façon IRRÉVERSIBLE : la page demande le geste. Sous
 * session seulement, comme la route de la passerelle.
 */

export type KernelDestroyDeps = {
  readonly confirm: (token: string) => Promise<ApiResult<KernelDestroyed>>;
};

const GATEWAY_DEPS: KernelDestroyDeps = { confirm: (token) => confirmKernelDestroy(apiDeps, token) };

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
  if (token === null || token === '') return <KernelDestroyRefused language={language} message="kernelDestroy.missing" />;
  if (!signedIn) return <SignedOutPage language={language} fromEmail />;
  return <KernelDestroyConfirmation token={token} language={language} deps={deps} />;
}

export default function KernelDestroyScreen() {
  const search = useEmailLinkSearch();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  return <KernelDestroyPage token={search.get('token')} signedIn={signedIn} language={currentInterfaceLanguage()} deps={GATEWAY_DEPS} />;
}

type DestroyState =
  | { readonly phase: 'asking' }
  | { readonly phase: 'destroying' }
  | { readonly phase: 'done' }
  | { readonly phase: 'failed'; readonly failure: KernelDestroyFailure };

function KernelDestroyConfirmation({ token, language, deps }: { readonly token: string; readonly language: InterfaceLanguage; readonly deps: KernelDestroyDeps }) {
  const [state, setState] = useState<DestroyState>({ phase: 'asking' });

  const destroy = async () => {
    setState({ phase: 'destroying' });
    const result = await deps.confirm(token);
    const next: DestroyState = result.ok ? { phase: 'done' } : { phase: 'failed', failure: kernelDestroyFailureOf(result) };
    if (next.phase === 'done' || next.failure === 'invalid') forgetEmailLinkSecret();
    setState(next);
  };

  if (state.phase === 'done') {
    return (
      <LinkPage glyph="check" tone="success" title={translateKernelDestroy(language, 'kernelDestroy.done.title')} body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.done.body')}</LinkText>}>
        <ActionLink to="list" tone="primary">
          {translate(language, 'linkPage.home')}
        </ActionLink>
      </LinkPage>
    );
  }

  if (state.phase === 'failed') {
    const { failure } = state;
    if (failure === 'signed-out') return <SignedOutPage language={language} fromEmail />;
    if (failure === 'invalid') return <KernelDestroyRefused language={language} message="kernelDestroy.invalid" />;
    return <ReachFailurePage language={language} failure={failure} onRetry={() => void destroy()} />;
  }

  return (
    <LinkPage
      glyph="warningCircle"
      tone="danger"
      title={translateKernelDestroy(language, 'kernelDestroy.ask.title')}
      body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.ask.body')}</LinkText>}
      busy={state.phase === 'destroying'}
    >
      <ActionButton tone="danger" disabled={state.phase === 'destroying'} onClick={() => void destroy()} data={{ 'data-kernel-destroy': 'confirm' }}>
        {translateKernelDestroy(language, state.phase === 'destroying' ? 'kernelDestroy.ask.working' : 'kernelDestroy.ask.confirm')}
      </ActionButton>
      <ActionLink to="list" tone="secondary">
        {translate(language, 'linkPage.home')}
      </ActionLink>
    </LinkPage>
  );
}

function KernelDestroyRefused({ language, message }: { readonly language: InterfaceLanguage; readonly message: 'kernelDestroy.missing' | 'kernelDestroy.invalid' }) {
  return (
    <LinkPage glyph="warningCircle" tone="danger" title={translateKernelDestroy(language, 'kernelDestroy.failed.title')} body={<LinkText>{translateKernelDestroy(language, message)}</LinkText>}>
      <ActionLink to="list" tone="secondary">
        {translate(language, 'linkPage.home')}
      </ActionLink>
    </LinkPage>
  );
}
