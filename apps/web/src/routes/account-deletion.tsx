import { useEffect, useId, useState, type FormEvent } from 'react';
import { useStore } from 'zustand/react';

import {
  DELETION_CONFIRMATION_PHRASE,
  deletionFailureOf,
  deletionLinkFrom,
  isDeletionPhraseTyped,
  requestAccountDeletion,
  requestFailureOf,
  resolveAccountDeletion,
  type DeletionAction,
  type DeletionLink,
  type DeletionRequestFailure,
  type DeletionResolution,
} from '@/lib/api/account-deletion';
import { retireDeletedAccountLater } from '@/lib/api/account-deleted';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import type { ReachFailure } from '@/lib/api/link-failure';
import { sessionStore } from '@/lib/api/session';
import { showFeedbackPill, type NotifyPill } from '@/lib/feedback/feedback-pill';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { success, warning } from '@/lib/view/haptics';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { forgetEmailLinkSecret } from '@/lib/links/email-link-secret';
import { useEmailLinkSearch } from '@/lib/links/email-link-search';

import { DeletionGuidePage } from './account-deletion-guide';
import { ActionButton, ActionLink, LinkAlert, LinkPage, LinkText, REACH_FAILURE_LINE, SettingsLinkFrame, type ActionTone } from './link-page-parts';
import { PasswordInput } from '@/components/password-input';
import { Glyph } from '@/components/glyph';

/**
 * **`/account/deletion` — LA SUPPRESSION DE COMPTE** (#6715), obligation
 * réglementaire. Une adresse, deux entrées :
 *
 * 1. **Le lien de l'e-mail** — `?token=&action=confirm|cancel|purge`
 *    (`buildDeletionPageUrl`, `routes/me/delete-account.ts`). PUBLIC, comme le
 *    legacy : annuler sa suppression ne doit pas exiger l'accès au compte. La
 *    page DIT la conséquence, et c'est le CLIC qui appelle la passerelle — les
 *    liens visaient autrefois des `GET` qui mutaient, et un antivirus de
 *    messagerie confirmait la suppression sans qu'aucun humain ne clique
 *    (#4183). Une machine qui suit le lien ne voit que du texte.
 * 2. **Les réglages** — connecté, sans jeton : la demande, miroir
 *    `DeleteAccountView.swift` — la phrase à la lettre ET le mot de passe
 *    courant. Elle envoie l'e-mail qui porte les liens ci-dessus.
 *
 * Sans jeton ni session, c'est l'adresse que Google Play déclare (#9921) : la
 * page explique la démarche au visiteur déconnecté (`account-deletion-guide.tsx`).
 */

export type AccountDeletionDeps = {
  readonly resolve: (link: DeletionLink) => Promise<ApiResult<DeletionResolution>>;
  readonly request: (currentPassword: string) => Promise<ApiResult<null>>;
};

const GATEWAY_DEPS: AccountDeletionDeps = {
  resolve: (link) =>
    resolveAccountDeletion({ ...apiDeps, onAccountDeleted: retireDeletedAccountLater }, link),
  request: (currentPassword) => requestAccountDeletion(apiDeps, currentPassword),
};

type PageProps = {
  readonly online: boolean;
  readonly language: InterfaceLanguage;
  readonly deps: AccountDeletionDeps;
  readonly notify?: NotifyPill;
};

export function AccountDeletionPage({
  link,
  signedIn,
  ...page
}: PageProps & { readonly link: DeletionLink | null; readonly signedIn: boolean }) {
  if (link !== null) return <DeletionLinkPage link={link} {...page} />;
  if (signedIn) {
    return (
      <SettingsLinkFrame language={page.language} title={translate(page.language, 'settings.delete_account')}>
        <DeletionRequestPage {...page} />
      </SettingsLinkFrame>
    );
  }
  return <DeletionGuidePage language={page.language} />;
}

export default function AccountDeletionScreen() {
  const search = useEmailLinkSearch();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  return (
    <AccountDeletionPage
      link={deletionLinkFrom(search)}
      signedIn={signedIn}
      online={online}
      language={currentInterfaceLanguage()}
      deps={GATEWAY_DEPS}
    />
  );
}

const ACTION_COPY = {
  confirm: { title: 'accountDeletion.confirm.title', body: 'accountDeletion.confirm.body', action: 'accountDeletion.confirm.action', tone: 'danger' },
  cancel: { title: 'accountDeletion.cancel.title', body: 'accountDeletion.cancel.body', action: 'accountDeletion.cancel.action', tone: 'primary' },
  purge: { title: 'accountDeletion.purge.title', body: 'accountDeletion.purge.body', action: 'accountDeletion.purge.action', tone: 'danger' },
} as const satisfies Readonly<
  Record<DeletionAction, { readonly title: InterfaceCatalogKey; readonly body: InterfaceCatalogKey; readonly action: InterfaceCatalogKey; readonly tone: ActionTone }>
>;

type LinkState =
  | { readonly phase: 'ready'; readonly failure: ReachFailure | null }
  | { readonly phase: 'working' }
  | { readonly phase: 'done'; readonly resolution: DeletionResolution }
  | { readonly phase: 'closed'; readonly reason: 'expired' | 'invalid' };

function DeletionLinkPage({ link, online, language, deps }: PageProps & { readonly link: DeletionLink }) {
  const [state, setState] = useState<LinkState>({ phase: 'ready', failure: null });
  const copy = ACTION_COPY[link.action];

  async function resolve() {
    setState({ phase: 'working' });
    const result = await deps.resolve(link);
    if (result.ok) {
      forgetEmailLinkSecret();
      success();
      setState({ phase: 'done', resolution: result.data });
      return;
    }
    warning();
    const failure = deletionFailureOf(result);
    if (failure === 'expired' || failure === 'invalid') {
      forgetEmailLinkSecret();
      setState({ phase: 'closed', reason: failure });
      return;
    }
    setState({ phase: 'ready', failure });
  }

  if (state.phase === 'done') return <DeletionDone resolution={state.resolution} language={language} />;
  if (state.phase === 'closed') {
    return (
      <LinkPage
        glyph="warningCircle"
        tone="danger"
        title={translate(language, 'accountDeletion.closed.title')}
        body={<LinkText>{translate(language, state.reason === 'expired' ? 'linkPage.expired' : 'accountDeletion.invalid')}</LinkText>}
      >
        <ActionLink to="list" tone="secondary">
          {translate(language, 'linkPage.home')}
        </ActionLink>
      </LinkPage>
    );
  }

  const working = state.phase === 'working';
  const failure = state.phase === 'ready' ? state.failure : null;
  return (
    <LinkPage
      glyph={link.action === 'cancel' ? 'check' : 'warningCircle'}
      tone={copy.tone === 'danger' ? 'danger' : 'brand'}
      title={translate(language, copy.title)}
      body={
        <>
          <LinkText>{translate(language, copy.body)}</LinkText>
          {online ? null : <LinkAlert>{translate(language, 'linkPage.offline.title')}</LinkAlert>}
          {failure === null || (failure === 'offline' && !online) ? null : <LinkAlert>{translate(language, REACH_FAILURE_LINE[failure])}</LinkAlert>}
        </>
      }
    >
      <ActionButton tone={copy.tone} disabled={working || !online} busy={working} onClick={() => void resolve()}>
        {translate(language, working ? 'accountDeletion.working' : copy.action)}
      </ActionButton>
      <ActionLink to="list" tone="secondary">
        {translate(language, 'accountDeletion.dismiss')}
      </ActionLink>
    </LinkPage>
  );
}

function formattedDay(iso: string | null, language: InterfaceLanguage): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

function doneMessage(resolution: DeletionResolution, language: InterfaceLanguage): string | null {
  if (resolution.status === 'CANCELLED') return translate(language, 'accountDeletion.done.cancelled');
  if (resolution.status === 'COMPLETED') return translate(language, 'accountDeletion.done.completed');
  const date = formattedDay(resolution.gracePeriodEndsAt, language);
  return date === null ? null : translate(language, 'accountDeletion.done.confirmed', { date });
}

function DeletionDone({ resolution, language }: { readonly resolution: DeletionResolution; readonly language: InterfaceLanguage }) {
  const message = doneMessage(resolution, language);
  return (
    <LinkPage
      glyph="check"
      tone="success"
      title={translate(language, 'accountDeletion.done.title')}
      body={
        <>
          {message === null ? null : <LinkText>{message}</LinkText>}
          {resolution.dataPurged ? <LinkText>{translate(language, 'accountDeletion.done.purged')}</LinkText> : null}
        </>
      }
    >
      <ActionLink to="list" tone="secondary">
        {translate(language, 'linkPage.home')}
      </ActionLink>
    </LinkPage>
  );
}

const REQUEST_FAILURE_COPY = {
  'wrong-password': 'accountDeletion.request.wrongPassword',
  'already-pending': 'accountDeletion.request.alreadyPending',
  'no-email': 'accountDeletion.request.noEmail',
  'signed-out': 'linkPage.signedOut.title',
  ...REACH_FAILURE_LINE,
} as const satisfies Readonly<Record<DeletionRequestFailure, InterfaceCatalogKey>>;

type RequestState =
  | { readonly phase: 'editing'; readonly failure: DeletionRequestFailure | null }
  | { readonly phase: 'sending' }
  | { readonly phase: 'sent' };

const FIELD_CLASS = 'w-full rounded-field px-4 text-body focus-visible:outline-2';

const FIELD_STYLE = {
  minHeight: 52,
  color: 'var(--color-ios-ink)',
  backgroundColor: 'var(--color-ios-card)',
  border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)',
  outlineColor: 'var(--color-ios-brand)',
} as const;

const TYPED_FIELD_STYLE = { ...FIELD_STYLE, border: '1px solid color-mix(in srgb, var(--color-success) 50%, transparent)' } as const;

const REFUSED_FIELD_STYLE = { ...FIELD_STYLE, border: '1px solid var(--color-error)' } as const;

const PASSWORD_FIELD_ID = 'account-deletion-password';

function FailureAlert({ id, text, silenced }: { readonly id: string; readonly text: string | null; readonly silenced: boolean }) {
  const presence = useLayerPresence(silenced ? null : text);
  if (silenced || presence.value === null) return null;
  return (
    <div {...layerMotion(presence.leaving, INFORM_FADE)}>
      <LinkAlert id={id}>{presence.value}</LinkAlert>
    </div>
  );
}

/** Le texte de l'invite autour de la phrase, pour que la phrase se lise en chasse fixe là où la LANGUE la place. */
function aroundPhrase(prompt: string): readonly [string, string] {
  const index = prompt.indexOf(DELETION_CONFIRMATION_PHRASE);
  return index < 0 ? [prompt, ''] : [prompt.slice(0, index), prompt.slice(index + DELETION_CONFIRMATION_PHRASE.length)];
}

function DeletionRequestPage({ online, language, deps, notify = showFeedbackPill }: PageProps) {
  const [phrase, setPhrase] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<RequestState>({ phase: 'editing', failure: null });

  const alertId = useId();
  const sending = state.phase === 'sending';
  const refused = state.phase === 'editing' && state.failure === 'wrong-password';
  useEffect(() => {
    if (!refused) return;
    const field = document.getElementById(PASSWORD_FIELD_ID);
    if (!(field instanceof HTMLInputElement)) return;
    field.focus();
    field.select();
  }, [state, refused]);
  const typed = isDeletionPhraseTyped(phrase);
  const ready = typed && password !== '' && online && !sending;

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setState({ phase: 'sending' });
    const result = await deps.request(password);
    if (result.ok) {
      setPassword('');
      success();
      setState({ phase: 'sent' });
      return;
    }
    warning();
    const refusal = requestFailureOf(result);
    setState({ phase: 'editing', failure: refusal });
    if (refusal === 'wrong-password') notify({ tone: 'notice', text: translate(language, REQUEST_FAILURE_COPY[refusal]) });
  }

  if (state.phase === 'sent') {
    return (
      <LinkPage
        glyph="envelopeOpen"
        tone="brand"
        title={translate(language, 'accountDeletion.request.sent.title')}
        body={<LinkText>{translate(language, 'accountDeletion.request.sent.body')}</LinkText>}
      >
        <ActionLink to="settings" tone="secondary">
          {translate(language, 'linkPage.settings')}
        </ActionLink>
      </LinkPage>
    );
  }

  const failure = state.phase === 'editing' ? state.failure : null;
  const [before, after] = aroundPhrase(translate(language, 'accountDeletion.request.phrase', { phrase: DELETION_CONFIRMATION_PHRASE }));
  return (
    <LinkPage
      glyph="warningCircle"
      tone="danger"
      title={translate(language, 'accountDeletion.request.title')}
      restatesFrame
      body={<LinkText>{translate(language, 'accountDeletion.request.body')}</LinkText>}
    >
      <form className="grid gap-3 text-start" noValidate onSubmit={(event) => void send(event)}>
        <label htmlFor="account-deletion-phrase" style={{ color: 'var(--color-ios-ink)' }}>
          {before}
          <strong style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{DELETION_CONFIRMATION_PHRASE}</strong>
          {after}
        </label>
        <div className="relative">
          <input
            id="account-deletion-phrase"
            value={phrase}
            onInput={(event) => setPhrase(event.currentTarget.value)}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className={`${FIELD_CLASS} pe-12`}
            style={typed ? TYPED_FIELD_STYLE : FIELD_STYLE}
            {...(typed ? { 'data-phrase-typed': '' } : {})}
          />
          {typed ? (
            <span
              aria-hidden="true"
              data-deletion-phrase-check
              className="link-check pointer-events-none absolute inset-y-0 end-4 flex items-center"
              style={{ color: 'var(--color-success)' }}
            >
              <Glyph name="check" size={20} />
            </span>
          ) : null}
        </div>
        <label htmlFor="account-deletion-password" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(language, 'accountDeletion.request.password')}
        </label>
        <PasswordInput
          id={PASSWORD_FIELD_ID}
          autoComplete="current-password"
          value={password}
          onValue={setPassword}
          invalid={refused}
          describedBy={refused ? alertId : undefined}
          className={FIELD_CLASS}
          style={refused ? REFUSED_FIELD_STYLE : FIELD_STYLE}
        />
        {online ? null : <LinkAlert>{translate(language, 'linkPage.offline.title')}</LinkAlert>}
        {/* Refusé, le champ reprend le focus et garde sa raison pour un lecteur d'écran ; à l'écran, la pastille la dit (#26117). */}
        {refused ? (
          <p id={alertId} className="sr-only">
            {translate(language, REQUEST_FAILURE_COPY['wrong-password'])}
          </p>
        ) : null}
        <FailureAlert id={`${alertId}-failure`} silenced={refused || (failure === 'offline' && !online)} text={failure === null ? null : translate(language, REQUEST_FAILURE_COPY[failure])} />
        <ActionButton type="submit" tone="danger" disabled={!ready} busy={sending}>
          {translate(language, sending ? 'accountDeletion.working' : 'accountDeletion.request.action')}
        </ActionButton>
        <ActionLink to="settings" tone="secondary">
          {translate(language, 'accountDeletion.dismiss')}
        </ActionLink>
      </form>
    </LinkPage>
  );
}
