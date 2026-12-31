import { afterEach, describe, test } from 'bun:test';

import { adminIdentityFixture, expectListHeaderBare } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';
import { mountAdminAt, resetAdminRouter } from '@/test-support/admin-router';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

leaveReadsOffline('/admin/anonymous-users', '/admin/users');

const { mounter } = setupAdminKitTests();
const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });
afterEach(() => resetAdminRouter(mounter));

describe('les en-têtes de liste se réduisent à leur titre (#25402)', () => {
  for (const url of ['/admin/users', '/admin/anonymous']) {
    test(`${url} : ni sous-titre ni phrase de tuile`, async () => {
      const host = await mountAdminAt(mounter, url, BIGBOSS, '[data-admin-page-header]');
      expectListHeaderBare(host);
    });
  }
});
