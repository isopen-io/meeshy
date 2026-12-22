import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';

import { CommentList, type CommentListState } from '@/components/comment-list';
import { ThreadError, ThreadRefused } from '@/components/thread-states';
import { loadInterfaceCatalog, translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallDetailState } from './call-detail-parts';
import { CallsError } from './calls-parts';
import { KeypadStatusView } from './calls-keypad-parts';
import { NewConversationUnavailable } from './conversation-new';
import NotFound from './not-found';
import { StarredMessagesEmpty, StarredMessagesError } from './starred-messages';

/**
 * LES NEUF ÉTATS D'ÉCRAN QUI DESSINAIENT LEUR SORTIE À LA MAIN (#25761) passent
 * par le bloc d'état du kit : une silhouette, une phrase, une sortie qui est un
 * `MeeshyButton` (appui, occupé), comme le Fil, les notifications et les favoris
 * (`feed-error-states.test.tsx`). Une reprise qu'on touche relance l'hôte ;
 * pendant le nouvel essai, elle est occupée ; et un marqueur lu par un gate reste
 * posé sur elle.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const t = (key: InterfaceCatalogKey): string => translate('fr', key);

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/somewhere' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const commentState = (retrying: boolean): CommentListState => ({ loading: false, error: true, online: true, hasMore: false, loadingMore: false, retrying });

type RetryCase = {
  readonly name: string;
  readonly label: InterfaceCatalogKey;
  readonly marker?: string;
  readonly render: (props: { readonly isPending: boolean; readonly onRetry: () => void }) => ReactElement;
};

const retryCases: readonly RetryCase[] = [
  { name: 'conversation en panne', label: 'common.retry', render: (p) => <ThreadError onRetry={p.onRetry} isPending={p.isPending} /> },
  {
    name: 'commentaires en panne',
    label: 'comments.retry',
    marker: 'data-comment-retry',
    render: (p) => <CommentList comments={[]} state={commentState(p.isPending)} language="fr" preferredLanguages={['fr']} locale="fr" now={new Date(0)} onRetry={p.onRetry} onMore={() => undefined} />,
  },
  { name: 'Messages favoris en panne', label: 'feed.retry', render: (p) => <ul><StarredMessagesError online onRetry={p.onRetry} isPending={p.isPending} /></ul> },
  { name: 'Messages favoris hors ligne', label: 'feed.retry', render: (p) => <ul><StarredMessagesError online={false} onRetry={p.onRetry} isPending={p.isPending} /></ul> },
  { name: 'Nouvelle conversation, amis en panne', label: 'common.retry', render: (p) => <NewConversationUnavailable list="friends" online onRetry={p.onRetry} isPending={p.isPending} /> },
  { name: 'Nouvelle conversation, recherche en panne', label: 'common.retry', render: (p) => <ul><NewConversationUnavailable list="search" online onRetry={p.onRetry} isPending={p.isPending} /></ul> },
  { name: 'journal d’appels en panne', label: 'calls.retry', marker: 'data-calls-retry', render: (p) => <ul><CallsError language="fr" online onRetry={p.onRetry} isPending={p.isPending} /></ul> },
  { name: 'fiche d’appel en panne', label: 'calls.retry', marker: 'data-call-detail-retry', render: (p) => <CallDetailState language="fr" kind="error" onRetry={p.onRetry} isPending={p.isPending} /> },
  { name: 'pavé en panne', label: 'keypad.retry', marker: 'data-keypad-retry', render: (p) => <KeypadStatusView language="fr" status="error" onRetry={p.onRetry} isPending={p.isPending} /> },
];

describe('« Réessayer » est la sortie du bloc d’état du kit, et montre qu’il travaille (#25761)', () => {
  for (const entry of retryCases) {
    test(`${entry.name} : bloc du kit, une seule annonce, la reprise relance l’hôte`, async () => {
      let retries = 0;
      const host = await mounter.mount(entry.render({ isPending: false, onRetry: () => (retries += 1) }));
      const block = host.querySelector('[data-kit-state-block]');
      expect(block).not.toBeNull();
      expect(host.querySelectorAll('[role="alert"], [role="status"]').length).toBe(1);
      const retry = block?.querySelector<HTMLButtonElement>('button[data-kit-button]') ?? null;
      expect(retry?.textContent).toContain(t(entry.label));
      if (entry.marker !== undefined) expect(retry?.hasAttribute(entry.marker)).toBe(true);
      await mounter.click(retry);
      expect(retries).toBe(1);
    });

    test(`${entry.name} : pendant le nouvel essai, la reprise est occupée et ne relance pas`, async () => {
      let retries = 0;
      const host = await mounter.mount(entry.render({ isPending: true, onRetry: () => (retries += 1) }));
      const retry = host.querySelector<HTMLButtonElement>('[data-kit-state-block] button[data-kit-button]');
      expect(retry?.getAttribute('aria-busy')).toBe('true');
      await mounter.click(retry);
      expect(retries).toBe(0);
    });
  }
});

describe('les états sans reprise passent aussi par le bloc, et leur sortie mène où elle menait', () => {
  test('conversation refusée : un refus, et « Retour aux conversations » ramène à la liste', async () => {
    const host = await mounter.mount(<ThreadRefused />);
    const block = host.querySelector('[data-kit-state-block]');
    expect(block?.getAttribute('data-kind')).toBe('denied');
    expect(block?.textContent).toContain(t('thread.state.refused.title'));
    const exit = block?.querySelector<HTMLButtonElement>('button[data-kit-button]') ?? null;
    expect(exit?.textContent).toContain(t('thread.state.backToList'));
    await mounter.click(exit);
    expect(window.location.pathname).toBe('/chats');
  });

  test('Messages favoris vides : le geste s’apprend derrière le (i), la sortie mène aux conversations', async () => {
    window.history.replaceState(null, '', '/somewhere');
    const host = await mounter.mount(<ul><StarredMessagesEmpty /></ul>);
    const empty = host.querySelector('[data-starred-empty]');
    const block = empty?.querySelector('[data-kit-state-block]');
    expect(block?.getAttribute('data-kind')).toBe('empty');
    expect(block?.textContent).toContain(t('starred.messages.empty.title'));
    expect(empty?.textContent).toContain(t('starred.messages.empty.subtitle'));
    const exit = block?.querySelector<HTMLButtonElement>('button[data-kit-button]') ?? null;
    expect(exit?.textContent).toContain(t('starred.messages.empty.cta'));
    await mounter.click(exit);
    expect(window.location.pathname).toBe('/chats');
  });

  test('Messages favoris en panne : le marqueur du gate reste posé', async () => {
    const host = await mounter.mount(<ul><StarredMessagesError online onRetry={() => undefined} /></ul>);
    expect(host.querySelector('[data-starred-error] [data-kit-state-block]')).not.toBeNull();
  });

  test('adresse inconnue : le bloc du kit, et la sortie ramène à l’accueil', async () => {
    window.history.replaceState(null, '', '/nulle-part');
    const host = await mounter.mount(<NotFound />);
    const block = host.querySelector('[data-kit-state-block]');
    expect(block?.textContent).toContain(t('notFound.title'));
    const exit = block?.querySelector<HTMLButtonElement>('button[data-kit-button]') ?? null;
    expect(exit?.textContent).toContain(t('pending.back'));
    await mounter.click(exit);
    expect(window.location.pathname).toBe('/');
  });

  test('fiche d’appel introuvable ou hors ligne : le bloc, sans reprise', async () => {
    for (const kind of ['not-found', 'offline'] as const) {
      const host = await mounter.mount(<CallDetailState language="fr" kind={kind} />);
      expect(host.querySelector(`[data-call-detail-state="${kind}"] [data-kit-state-block]`)).not.toBeNull();
      expect(host.querySelector('[data-call-detail-retry]')).toBeNull();
    }
  });
});

const SITES = [
  'src/components/thread-states.tsx',
  'src/components/comment-list.tsx',
  'src/routes/starred-messages.tsx',
  'src/routes/conversation-new.tsx',
  'src/routes/calls-parts.tsx',
  'src/routes/call-detail-parts.tsx',
  'src/routes/calls-keypad-parts.tsx',
  'src/routes/route-table.tsx',
  'src/routes/not-found.tsx',
] as const;

const HAND_MADE_EXIT = /rounded-chip px-5 text-body font-semibold text-ios-on-brand/;

describe('aucun de ces états ne redevient fait main', () => {
  for (const site of SITES) {
    test(`${site} ne dessine plus de sortie pleine à la main`, () => {
      const source = readFileSync(new URL(`../../${site}`, import.meta.url), 'utf8');
      expect(HAND_MADE_EXIT.test(source)).toBe(false);
    });
  }
});
