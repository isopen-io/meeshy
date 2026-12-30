import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { MEMBER_EXTRAS } from '@/lib/admin/member-fixture';
import { adminUserDetailQueryKey, type AdminUserDetail } from '@/lib/api/admin-user-detail';
import type { HttpRequest } from '@/lib/api/http';
import { attachmentSrc } from '@/lib/api/media-url';
import { appQueryClient } from '@/lib/api/query-client';
import { loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { AdminMemberImagesSection } from './admin-member-images';

leaveReadsOffline('/me/permissions');

/** LA FICHE D'UN MEMBRE NE CLIGNOTE PAS (#26814) — l'image choisie y reste jusqu'au décodage de l'image servie. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadAdminInterfaceCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

const BEFORE = '/api/v1/attachments/file/2026%2F12%2Fu-alice%2Favant.jpg';
const SERVED = '/api/v1/attachments/file/2026%2F12%2Fu-alice%2Fapres.jpg';

const member: AdminUserDetail = {
  id: 'u-alice',
  username: 'alice',
  displayName: 'Alice',
  firstName: '',
  lastName: '',
  bio: '',
  avatar: BEFORE,
  banner: BEFORE,
  profileCompletionRate: null,
  email: 'alice@example.test',
  phoneNumber: '',
  role: 'USER',
  timezone: '',
  systemLanguage: 'fr',
  regionalLanguage: '',
  customDestinationLanguage: '',
  isActive: true,
  isOnline: false,
  deactivatedAt: null,
  deletedAt: null,
  deletedBy: null,
  lockedUntil: null,
  lockedReason: null,
  failedLoginAttempts: 0,
  lastPasswordChange: null,
  twoFactorEnabledAt: null,
  twoFactorEnabled: false,
  emailVerifiedAt: null,
  phoneVerifiedAt: null,
  lastActiveAt: null,
  createdAt: null,
  updatedAt: null,
  ...MEMBER_EXTRAS,
};

async function bench() {
  const decoding: { readonly src: string; readonly done: () => void }[] = [];
  const { transport } = routedTransport((req: HttpRequest) => {
    if (req.method === 'PUT') return { ok: true, data: { ...member, avatar: SERVED } };
    if (pathOf(req).endsWith('/attachments/upload')) return { ok: true, data: { attachments: [{ id: 'a-1', fileUrl: SERVED }] } };
    return { ok: true, data: [{ id: 'm-1', fileUrl: '/p/1.jpg', thumbnailUrl: null }], pagination: { total: 1, offset: 0, limit: 30, hasMore: false } };
  });
  const deps = { source: 'gateway', transport } as const;
  function Fiche() {
    const { data } = useQuery({ queryKey: adminUserDetailQueryKey(member.id), queryFn: async () => member, initialData: member, staleTime: Infinity });
    return (
      <AdminMemberImagesSection membre={data} language="fr" onAnnounce={() => undefined} deps={deps} decode={(src) => new Promise((done) => decoding.push({ src, done }))} />
    );
  }
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Fiche />
    </QueryClientProvider>,
  );
  const choose = async (candidate: string) => {
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-open="avatar"]'));
    await mounter.settle();
    await mounter.click(host.querySelector<HTMLButtonElement>(`[data-admin-image-candidate="${candidate}"]`));
    await mounter.settle();
  };
  const face = () => host.querySelector('[data-admin-member-images] .avatar img, [data-admin-member-images] [data-avatar] img, [data-admin-member-images] div + div img')?.getAttribute('src') ?? null;
  return { host, choose, decoding, face };
}

describe('changer la photo d’un membre', () => {
  test('la fiche garde l’image choisie jusqu’au décodage de l’image servie', async () => {
    const { host, choose, decoding, face } = await bench();
    expect(face()).toBe(attachmentSrc(BEFORE));
    await choose('m-1');
    expect(host.querySelector('dialog')).toBeNull();
    expect(decoding.map(({ src }) => src)).toEqual([attachmentSrc(SERVED)]);
    expect(face()).toBe(attachmentSrc('/p/1.jpg'));
    await act(async () => decoding[0]?.done());
    await mounter.settle();
    expect(face()).toBe(attachmentSrc(SERVED));
  });

  test('un second choix pendant le décodage du premier garde son aperçu', async () => {
    const { choose, decoding, face } = await bench();
    await choose('m-1');
    await choose('m-1');
    await act(async () => decoding[0]?.done());
    await mounter.settle();
    expect(face()).toBe(attachmentSrc('/p/1.jpg'));
    await act(async () => decoding[1]?.done());
    await mounter.settle();
    expect(face()).toBe(attachmentSrc(SERVED));
  });
});
