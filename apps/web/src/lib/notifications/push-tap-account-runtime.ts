import { accountSwitcher, accountVault } from '@/lib/api/device-accounts';
import { sessionStore } from '@/lib/api/session';
import { href } from '@/routes/route-table';

import { openNotificationTarget } from './open-target';
import { openPushTapForAccount } from './push-tap-account';

/** L'ENVIRONNEMENT RÉEL de `openPushTapForAccount` (#21304) — chargé au premier tap qui nomme son destinataire. */
export function openPushTapInBrowser(tap: { readonly recipientUserId: string; readonly url: string }): void {
  openPushTapForAccount(
    {
      store: sessionStore,
      vault: accountVault,
      switcher: accountSwitcher,
      navigate: openNotificationTarget,
      signInHref: (username, next) => href('login', undefined, { methode: 'password', email: username, next }),
      homeHref: href('list'),
    },
    tap,
  );
}
