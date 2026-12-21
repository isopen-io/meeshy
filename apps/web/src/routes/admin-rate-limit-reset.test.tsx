import { QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';
import { act } from 'react';

import { decodeAdminUserDetail, type AdminUserDetail } from '@/lib/api/admin-user-detail';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { adminIdentityFixture, type AdminIdentityFixture } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';
import { pathOf, routedTransport, type RoutedReply } from '@/test-support/routed-transport';

import { AdminMemberSecuritySection } from './admin-member-security';
import { AdminOperationsRateLimits } from './admin-rate-limit-reset';

/**
 * **REMETTRE À ZÉRO LES LIMITES DE DÉBIT, EN UN BOUTON** (#24173) — sur la fiche d'un membre
 * (« Réinitialiser ses limites ») et dans les opérations du serveur (« Réinitialiser toutes
 * les limites »). Pour chacun : offert au seul rang d'administration, confirmé par une feuille
 * qui dit ce qui va se passer, le corps EXACT envoyé, le compte rendu DIT sous le bouton, et
 * un refus dit en mots.
 */
const { mount, mounter } = setupAdminKitTests();

const ID = '64f1c2a9e8b7d6c5b4a39281';
const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });
const ADMIN = adminIdentityFixture({ role: 'ADMIN' });
const MODERATOR = adminIdentityFixture({ role: 'MODERATOR' });

const member = (): AdminUserDetail => {
  const decoded = decodeAdminUserDetail({
    id: ID,
    username: 'alice',
    displayName: 'Alice Martin',
    email: 'alice@example.test',
    phoneNumber: '',
    role: 'USER',
    isActive: true,
    lockedUntil: null,
    lastPasswordChange: null,
    twoFactorEnabledAt: null,
    emailVerifiedAt: null,
    phoneVerifiedAt: null,
    adminMetadata: null,
  });
  if (decoded === null) throw new Error('membre illisible');
  return decoded;
};

const post = (path: string, reply: (body: Record<string, unknown>) => ApiResult<unknown>): RoutedReply => (request: HttpRequest) =>
  request.method === 'POST' && pathOf(request) === path ? reply(request.body as Record<string, unknown>) : undefined;

const USER_PATH = `/api/v1/admin/rate-limits/users/${ID}/reset`;
const ALL_PATH = '/api/v1/admin/rate-limits/reset';

const textOf = (element: Element | null) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const opener = (host: ParentNode, scope: 'user' | 'all') => host.querySelector<HTMLButtonElement>(`[data-admin-rate-limits-open="${scope}"]`);
const sheet = () => document.querySelector('[data-admin-confirm]');
const confirmButton = () => document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="confirm"]');
const report = (host: ParentNode) => host.querySelector('[data-admin-rate-limits-report]');

async function openSheet(host: ParentNode, scope: 'user' | 'all') {
  await mounter.click(opener(host, scope));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

async function confirm() {
  await mounter.click(confirmButton());
  await mounter.settle();
}

async function openMember(options: { readonly identity?: AdminIdentityFixture; readonly replies?: readonly RoutedReply[] } = {}) {
  const gateway = routedTransport(...(options.replies ?? []));
  const announcements: string[] = [];
  const host = await mount(
    <QueryClientProvider client={appQueryClient}>
      <AdminMemberSecuritySection
        membre={member()}
        language="fr"
        sessions={null}
        onAnnounce={(text) => announcements.push(text)}
        onOpenPassword={() => undefined}
        onOpenSessions={() => undefined}
        deps={{ source: 'gateway', transport: gateway.transport }}
      />
    </QueryClientProvider>,
    options.identity ?? BIGBOSS,
  );
  await mounter.settle();
  return { host, calls: gateway.calls, announcements };
}

async function openOperations(options: { readonly identity?: AdminIdentityFixture; readonly replies?: readonly RoutedReply[] } = {}) {
  const gateway = routedTransport(...(options.replies ?? []));
  const host = await mount(
    <QueryClientProvider client={appQueryClient}>
      <AdminOperationsRateLimits language="fr" deps={{ source: 'gateway', transport: gateway.transport }} />
    </QueryClientProvider>,
    options.identity ?? BIGBOSS,
  );
  await mounter.settle();
  return { host, calls: gateway.calls };
}

describe('la fiche d’un membre — « Réinitialiser ses limites »', () => {
  test('n’est offert qu’au rang d’administration', async () => {
    const admin = await openMember({ identity: ADMIN });
    expect(opener(admin.host, 'user')).not.toBeNull();
    mounter.unmountAll();

    const moderator = await openMember({ identity: MODERATOR });
    expect(opener(moderator.host, 'user')).toBeNull();
  });

  test('la feuille dit ce qui va se passer ; confirmer appelle la route du compte et le compte rendu se dit', async () => {
    const { host, calls, announcements } = await openMember({
      replies: [post(USER_PATH, () => ({ ok: true, data: { scope: 'user', deleted: 3, families: { bring: 1, auth: 2 }, truncated: false } }))],
    });

    await openSheet(host, 'user');
    expect(textOf(sheet())).toContain('Tous les compteurs de débit de ce compte repartent de zéro');
    await confirm();

    expect(calls().find((request) => request.method === 'POST')?.body).toEqual({});
    expect(sheet()).toBeNull();
    expect(announcements).toContain('Limites du compte remises à zéro');
    expect(textOf(report(host))).toBe('3 compteurs remis à zéro (auth 2 · bring 1)');
  });

  test('un motif écrit par un ADMIN part avec le geste', async () => {
    const { host, calls } = await openMember({
      identity: ADMIN,
      replies: [post(USER_PATH, () => ({ ok: true, data: { scope: 'user', deleted: 0, families: {}, truncated: false } }))],
    });

    await openSheet(host, 'user');
    mounter.type(document.body, '[data-admin-motive]', 'Recette bloquée');
    await confirm();

    expect(calls().find((request) => request.method === 'POST')?.body).toEqual({ reason: 'Recette bloquée' });
    expect(textOf(report(host))).toBe('Aucun compteur en cours : rien à remettre à zéro.');
  });

  test('un refus se DIT dans la feuille, qui reste ouverte, et aucun compte rendu n’est fabriqué', async () => {
    const { host, announcements } = await openMember({
      replies: [post(USER_PATH, () => ({ ok: false, status: 503, error: 'down', code: 'RATE_LIMIT_STORE_UNAVAILABLE' }))],
    });

    await openSheet(host, 'user');
    await confirm();

    expect(textOf(document.querySelector('[data-admin-confirm-error]'))).toBe('Le serveur n’a pas pu effectuer le geste.');
    expect(sheet()).not.toBeNull();
    expect(announcements.length).toBeGreaterThan(0);
    expect(report(host)).toBeNull();
  });

  test('annuler ferme la feuille sans rien envoyer', async () => {
    const { host, calls } = await openMember();
    await openSheet(host, 'user');
    await mounter.click(document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="cancel"]'));
    expect(sheet()).toBeNull();
    expect(calls()).toHaveLength(0);
  });
});

describe('les opérations du serveur — « Réinitialiser toutes les limites »', () => {
  test('n’est offert qu’au rang d’administration', async () => {
    const moderator = await openOperations({ identity: MODERATOR });
    expect(moderator.host.querySelector('[data-admin-ops-rate-limits]')).toBeNull();
  });

  test('confirmer envoie la confirmation qui nomme le geste et dit le compte rendu, troncature comprise', async () => {
    const { host, calls } = await openOperations({
      replies: [post(ALL_PATH, () => ({ ok: true, data: { scope: 'all', deleted: 1204, families: { http: 1200, auth: 4 }, truncated: true } }))],
    });

    await openSheet(host, 'all');
    expect(textOf(sheet())).toContain('pour tous les comptes et toutes les adresses');
    await confirm();

    expect(calls().find((request) => request.method === 'POST')?.body).toEqual({ confirm: 'all' });
    const said = textOf(report(host));
    expect(said).toContain('compteurs remis à zéro (auth 4 · http');
    expect(said).toContain('Parcours interrompu à son plafond');
  });

  test('un refus de rang se dit en mots', async () => {
    const { host } = await openOperations({ replies: [post(ALL_PATH, () => ({ ok: false, status: 403, error: 'Rang' }))] });
    await openSheet(host, 'all');
    await confirm();
    expect(textOf(document.querySelector('[data-admin-confirm-error]'))).toBe('Vous n’avez pas le droit d’effectuer ce geste.');
  });

  test('le refus passe aussi par la pastille, à l’encre d’erreur, jamais comme une réussite (#25402)', async () => {
    const { host } = await openOperations({ replies: [post(ALL_PATH, () => ({ ok: false, status: 403, error: 'Rang' }))] });
    await openSheet(host, 'all');
    await confirm();
    const pastille = host.querySelector('[data-admin-announcement]');
    expect(textOf(pastille)).toBe('Vous n’avez pas le droit d’effectuer ce geste.');
    expect(pastille?.getAttribute('data-announce-tone')).toBe('error');
  });
});
