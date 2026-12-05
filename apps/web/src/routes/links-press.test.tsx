import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';

import { FamilyEmpty, FamilyRefused } from './link-families-parts';
import { SubmitButton } from './link-family-form';
import { LinksLoadError, ShareLinkRefused, ShareLinksEmpty } from './links-parts';
import { CreateLinkButton } from './share-link-form';

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr'), loadInviteCatalog('fr')]);
});

const pressed = (html: string, selector: RegExp) => {
  const tags = html.match(/<(button|a)\b[^>]*>/gu) ?? [];
  const matching = tags.filter((tag) => selector.test(tag));
  expect(matching.length).toBeGreaterThan(0);
  return matching.every((tag) => /class="[^"]*\bbtn-press\b/u.test(tag));
};

describe('un bouton plein ou outline des liens s’enfonce sous le doigt', () => {
  test('créer, enregistrer, réessayer et revenir répondent à l’appui', () => {
    expect(pressed(renderToStaticMarkup(<CreateLinkButton language="fr" submitting={false} disabled={false} />), /data-link-submit/u)).toBe(true);
    expect(pressed(renderToStaticMarkup(<SubmitButton label="Créer" disabled={false} />), /data-link-submit/u)).toBe(true);
    expect(pressed(renderToStaticMarkup(<LinksLoadError language="fr" onRetry={() => undefined} />), /button/u)).toBe(true);
    expect(pressed(renderToStaticMarkup(<ShareLinksEmpty language="fr" />), /href/u)).toBe(true);
    expect(pressed(renderToStaticMarkup(<ShareLinkRefused language="fr" />), /href/u)).toBe(true);
    expect(pressed(renderToStaticMarkup(<FamilyRefused language="fr" back={{ to: 'myTrackingLinks', label: 'Retour' }} />), /href/u)).toBe(true);
    expect(
      pressed(
        renderToStaticMarkup(<FamilyEmpty family="tracking" glyph={null} title="Aucun" subtitle="" cta={{ to: 'myTrackingLinkNew', label: 'Créer' }} />),
        /data-family-empty-create/u,
      ),
    ).toBe(true);
  });
});
