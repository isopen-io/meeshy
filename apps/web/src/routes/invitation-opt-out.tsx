import { useState } from 'react';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { invitationOptOutFailureOf, isInvitationOptOutLink, optOutOfInvitations, type InvitationOptOutLink, type InvitationOptOutResult } from '@/lib/api/invitation-opt-out';
import type { ReachFailure } from '@/lib/api/link-failure';
import { translate } from '@/lib/i18n-catalog';
import { translateInvitationOptOut } from '@/lib/i18n-invitation-opt-out-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useSearch } from '@/lib/router';
import { success, warning } from '@/lib/view/haptics';

import { ActionButton, LinkAlert, LinkPage, LinkText, REACH_FAILURE_LINE } from './link-page-parts';

/**
 * **`/invitations/opt-out` — « NE PLUS RECEVOIR D'INVITATION »** (#19321). La
 * page du lien de l'e-mail d'invitation : elle s'ouvre pour quelqu'un qui n'a
 * PAS de compte, donc sans session ni invitation à se connecter. Rien ne part
 * au montage ; ni l'empreinte ni la clé ne s'affichent.
 */

export const INVITATION_OPT_OUT_KEYS = [
  'invitationOptOut.title',
  'invitationOptOut.body',
  'invitationOptOut.action',
  'invitationOptOut.working',
  'invitationOptOut.done.title',
  'invitationOptOut.done.body',
  'invitationOptOut.invalid',
] as const;

export type InvitationOptOutPageDeps = {
  readonly optOut: (link: InvitationOptOutLink) => Promise<ApiResult<InvitationOptOutResult>>;
};

const GATEWAY_DEPS: InvitationOptOutPageDeps = { optOut: (link) => optOutOfInvitations(apiDeps, link) };

type State =
  | { readonly phase: 'ready'; readonly failure: ReachFailure | null }
  | { readonly phase: 'working' }
  | { readonly phase: 'done' }
  | { readonly phase: 'invalid' };

export function InvitationOptOutPage({
  link,
  online,
  language,
  deps,
}: {
  readonly link: InvitationOptOutLink | null;
  readonly online: boolean;
  readonly language: InterfaceLanguage;
  readonly deps: InvitationOptOutPageDeps;
}) {
  const usable = link !== null && isInvitationOptOutLink(link) ? link : null;
  const [state, setState] = useState<State>(usable === null ? { phase: 'invalid' } : { phase: 'ready', failure: null });

  async function optOut() {
    if (usable === null) return;
    setState({ phase: 'working' });
    const result = await deps.optOut(usable);
    if (result.ok) {
      success();
      setState({ phase: 'done' });
      return;
    }
    warning();
    const failure = invitationOptOutFailureOf(result);
    setState(failure === 'invalid' ? { phase: 'invalid' } : { phase: 'ready', failure });
  }

  if (state.phase === 'done') {
    return (
      <LinkPage
        glyph="check"
        tone="success"
        title={translateInvitationOptOut(language, 'invitationOptOut.done.title')}
        body={<LinkText>{translateInvitationOptOut(language, 'invitationOptOut.done.body')}</LinkText>}
      />
    );
  }

  if (state.phase === 'invalid') {
    return (
      <LinkPage
        glyph="warningCircle"
        tone="danger"
        title={translate(language, 'accountDeletion.closed.title')}
        body={<LinkText>{translateInvitationOptOut(language, 'invitationOptOut.invalid')}</LinkText>}
      />
    );
  }

  const working = state.phase === 'working';
  const failure = state.phase === 'ready' ? state.failure : null;
  return (
    <LinkPage
      glyph="bell"
      tone="brand"
      title={translateInvitationOptOut(language, 'invitationOptOut.title')}
      body={
        <>
          <LinkText>{translateInvitationOptOut(language, 'invitationOptOut.body')}</LinkText>
          {online ? null : <LinkAlert>{translate(language, 'linkPage.offline.title')}</LinkAlert>}
          {failure === null || (failure === 'offline' && !online) ? null : <LinkAlert>{translate(language, REACH_FAILURE_LINE[failure])}</LinkAlert>}
        </>
      }
    >
      <ActionButton disabled={working || !online} busy={working} onClick={() => void optOut()}>
        {translateInvitationOptOut(language, working ? 'invitationOptOut.working' : 'invitationOptOut.action')}
      </ActionButton>
    </LinkPage>
  );
}

export default function InvitationOptOutScreen() {
  const [search] = useSearch();
  const online = useOnline();
  const address = search.get('address');
  const key = search.get('key');
  const link = address === null || key === null ? null : { address, key };
  return <InvitationOptOutPage link={link} online={online} language={currentInterfaceLanguage()} deps={GATEWAY_DEPS} />;
}
