import { useState } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { confirmKernelDestroy, kernelDestroyFailureOf, type KernelDestroyFailure } from '@/lib/api/kernel-destroy';
import { sessionStore } from '@/lib/api/session';
import { translateKernelDestroy } from '@/lib/i18n-kernel-destroy';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { forgetEmailLinkSecret } from '@/lib/links/email-link-secret';
import { useEmailLinkSearch } from '@/lib/links/email-link-search';

import { ActionButton, ActionLink, LinkPage, LinkText, ReachFailurePage, SignedOutPage } from './link-page-parts';

/**
 * **`/kernel/destroy#token=` — DÉTRUIRE MY KERNEL DEPUIS LE COURRIEL** (#21480).
 * L'adresse que la passerelle compose dans les alertes après des échecs de
 * code (`kernel-effects.ts`) : quelqu'un essaie d'ouvrir le coffre, et la
 * personne préfère tout effacer.
 *
 * **Sous session, au clic.** La route porte `fastify.authenticate` ; sans
 * session, rien n'est dépensé et la page dit quoi faire (`SignedOutPage`).
 * Connecté, la page DIT la conséquence — irréversible, rien ne se récupère —
 * et seul le clic détruit.
 */

export type KernelDestroyDeps = {
  readonly confirm: (token: string) => Promise<ApiResult<null>>;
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
    if (next.phase === 'done' || next.failure === 'invalid' || next.failure === 'gone') forgetEmailLinkSecret();
    setState(next);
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
      return <ReachFailurePage language={language} failure={failure} onRetry={() => setState({ phase: 'asking' })} />;
    }
    return <KernelDestroyRefused language={language} failure={failure} />;
  }

  const busy = state.phase === 'destroying';
  return (
    <LinkPage glyph="warningCircle" tone="danger" title={translateKernelDestroy(language, 'kernelDestroy.title')} body={<LinkText>{translateKernelDestroy(language, 'kernelDestroy.body')}</LinkText>} busy={busy}>
      <ActionButton tone="danger" disabled={busy} onClick={() => void destroy()} data={{ 'data-kernel-destroy': 'confirm' }}>
        {translateKernelDestroy(language, 'kernelDestroy.confirm')}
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
