import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';

import { InvitationPending } from './chat-join-parts';
import { DetailSkeleton, FamilySkeleton } from './link-families-parts';
import { ShareLinkDetailSkeleton, ShareLinksSkeleton } from './links-parts';
import { ArrivalsFooter, ArrivalsSkeleton } from './share-link-arrivals-parts';

const kitOnly = (html: string) =>
  html.includes('data-kit-skeleton') &&
  html.includes('aria-busy="true"') &&
  !/<span[^>]*class="block[^"]*"[^>]*style="background-color/u.test(html) &&
  !/var\(--color-ios-ink-3\) 25%/u.test(html);

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadInviteCatalog('fr')]);
});

describe('les attentes des pages de liens se peignent avec le squelette du kit', () => {
  test('le hub et les listes de familles', () => {
    expect(kitOnly(renderToStaticMarkup(<ShareLinksSkeleton language="fr" />))).toBe(true);
    expect(kitOnly(renderToStaticMarkup(<FamilySkeleton label="Chargement" />))).toBe(true);
  });

  test('les fiches de lien', () => {
    expect(kitOnly(renderToStaticMarkup(<ShareLinkDetailSkeleton language="fr" />))).toBe(true);
    expect(kitOnly(renderToStaticMarkup(<DetailSkeleton label="Chargement" />))).toBe(true);
  });

  test('les arrivées, au premier chargement comme à la suite', () => {
    expect(kitOnly(renderToStaticMarkup(<ArrivalsSkeleton language="fr" />))).toBe(true);
    expect(kitOnly(renderToStaticMarkup(<ArrivalsFooter language="fr" state="loading" onMore={() => undefined} />))).toBe(true);
  });

  test('l’invitation en cours de lecture', () => {
    expect(kitOnly(renderToStaticMarkup(<InvitationPending language="fr" />))).toBe(true);
  });
});
