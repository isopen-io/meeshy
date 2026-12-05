import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { ReactElement } from 'react';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BookmarksError } from './bookmarks';
import { FeedError } from './feed';
import { HashtagError } from './hashtag';
import { PostDetailError } from './post';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

type Case = { readonly name: string; readonly render: (props: { readonly isPending: boolean; readonly onRetry: () => void }) => ReactElement };

const cases: readonly Case[] = [
  { name: 'Fil', render: (p) => <ul><FeedError online onRetry={p.onRetry} isPending={p.isPending} /></ul> },
  { name: 'Enregistrements', render: (p) => <ul><BookmarksError online onRetry={p.onRetry} isPending={p.isPending} /></ul> },
  { name: 'Détail', render: (p) => <PostDetailError online onRetry={p.onRetry} isPending={p.isPending} /> },
  { name: 'Hashtag', render: (p) => <HashtagError online onRetry={p.onRetry} isPending={p.isPending} /> },
];

describe('l’erreur à cache vide est le bloc d’état du kit, et « Réessayer » montre qu’il travaille', () => {
  for (const entry of cases) {
    test(`${entry.name} : bloc du kit, une seule alerte, reprise au repos`, async () => {
      let retries = 0;
      const host = await mounter.mount(entry.render({ isPending: false, onRetry: () => (retries += 1) }));
      expect(host.querySelector('[data-kit-state-block]')).not.toBeNull();
      expect(host.querySelectorAll('[role="alert"]').length).toBe(1);
      const retry = host.querySelector<HTMLButtonElement>('[data-kit-state-block] button');
      expect(retry?.textContent).toContain('Réessayer');
      await mounter.click(retry);
      expect(retries).toBe(1);
    });

    test(`${entry.name} : pendant le nouvel essai, la reprise est occupée`, async () => {
      const host = await mounter.mount(entry.render({ isPending: true, onRetry: () => undefined }));
      expect(host.querySelector('[data-kit-state-block] button')?.getAttribute('aria-busy')).toBe('true');
    });
  }
});
