import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { LinkSignInConfirmation } from '@/components/link-sign-in-confirmation';
import { ShareLinkSheet } from '@/components/share-link-sheet';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { HttpTransport } from '@/lib/api/http';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { loadSignInLinkCatalog } from '@/lib/i18n-sign-in-link-catalog';

import { FamilyEmpty, FamilyRefused } from './link-families-parts';
import { SubmitButton } from './link-family-form';
import { LinksLoadError, ShareLinkRefused, ShareLinksEmpty } from './links-parts';
import { CreateLinkButton } from './share-link-form';

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr'), loadInviteCatalog('fr'), loadSignInLinkCatalog('fr')]);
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

describe('un bouton qui attend la passerelle le montre, sans avoir l’air désactivé', () => {
  const waiting = (html: string) => html.includes('data-kit-progress-ring') && html.includes('aria-busy="true"') && !/opacity:\s*0\.[0-9]/u.test(html);

  test('créer un lien de partage, un lien de suivi ou de parrainage', () => {
    expect(waiting(renderToStaticMarkup(<CreateLinkButton language="fr" submitting disabled />))).toBe(true);
    expect(waiting(renderToStaticMarkup(<SubmitButton label="Création…" submitting disabled />))).toBe(true);
  });

  test('au repos, aucun anneau', () => {
    expect(renderToStaticMarkup(<CreateLinkButton language="fr" submitting={false} disabled={false} />)).not.toContain('data-kit-progress-ring');
  });
});

describe('les réponses et les rangées de création s’enfoncent aussi', () => {
  test('confirmation de connexion : les deux réponses portent btn-press', () => {
    const html = renderToStaticMarkup(
      <LinkSignInConfirmation
        language="fr"
        question={{ account: { id: 'u1', username: 'aissa', displayName: 'Aïssa', avatar: null }, intent: 'sign-in', maskedEmail: null }}
        current={null}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(pressed(html, /data-answer="confirm"/u)).toBe(true);
    expect(pressed(html, /data-answer="cancel"/u)).toBe(true);
  });

  test('feuille de création : les rangées de conversation portent btn-press', () => {
    const conversation = {
      id: 'g',
      title: 'Équipe',
      type: 'group',
      status: 'active',
      visibility: 'private',
      isActive: true,
      memberCount: 2,
      participants: [],
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      unreadCount: 0,
      currentUserRole: 'admin',
    } as Conversation;
    const deps = { source: 'fixtures', transport: (async () => ({ ok: false, status: 0, error: 'jamais appelé' })) as unknown as HttpTransport } satisfies ConversationsDeps;
    const html = renderToStaticMarkup(<ShareLinkSheet conversations={[conversation]} viewerId="u-me" deps={deps} origin="https://meeshy.me" onClose={() => undefined} />);
    const rows = html.match(/<li><button\b[^>]*>/gu) ?? [];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((tag) => /class="[^"]*\bbtn-press\b/u.test(tag))).toBe(true);
  });
});
