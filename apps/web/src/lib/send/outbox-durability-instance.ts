import { holdAccount } from '@/lib/api/account-hold';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { endedGuestOf, forgetExpiredGuests, forgetGuest } from '@/lib/api/guest-sessions';
import { resolveViewer } from '@/lib/api/viewer';

import { idbDeviceRecords } from './device-records';
import { createOutboxDurability, type OutboxDurability } from './outbox-durability';
import { outboxStore } from './outbox-store';
import { sendTransfer } from './send-transfer-instance';

/**
 * LA FILE DURABLE DU FIL DE L'APPLICATION (#14698) — branchée sur l'outbox
 * partagée et sur IndexedDB. Au lancement elle relit les envois du compte
 * actif ; au retour du réseau (`online`) ou d'un compte, elle les rejoue dans
 * l'ordre.
 */
const activeViewer = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id;

const isOnline = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine);

export const outboxDurability: OutboxDurability = createOutboxDurability({
  outbox: outboxStore,
  records: idbDeviceRecords(),
  activeViewer,
  threads: appQueryClient,
  deps: () => ({ ...apiDeps, queryClient: appQueryClient, outbox: outboxStore, online: isOnline(), transfer: sendTransfer, owner: holdAccount() }),
});

type OnlineTarget = Pick<Window, 'addEventListener'>;

/** Un démarrage qui ne se joue qu'une fois ; l'application n'en a qu'un, un test prend le sien. */
export function onceOutboxStart(): (target?: OnlineTarget) => void {
  let started = false;
  return (target) => {
    if (started) return;
    started = true;
    startOnce(target);
  };
}

const start = onceOutboxStart();

export const startOutboxDurability = (target: OnlineTarget | undefined = typeof window === 'undefined' ? undefined : window): void => start(target);

function startOnce(target: OnlineTarget | undefined): void {
  void outboxDurability.start();
  forgetExpiredGuests();
  /* Les points de reprise périmés ne restent pas sur l'appareil (#8682). */
  void import('@/lib/api/tus-checkpoint').then(({ sweepTusCheckpoints }) => sweepTusCheckpoints(Date.now())).catch(() => undefined);
  target?.addEventListener('online', () => void outboxDurability.flush());
  let last = activeViewer();
  sessionStore.subscribe((state, previous) => {
    /* Un invité n'a pas de `forgetAccountCaches` : ce qu'il laisse sur l'appareil part ici, à sa fin réelle (#8682). */
    const ended = endedGuestOf(previous.session, state.session);
    if (ended !== null) forgetGuest(ended);
    forgetExpiredGuests({ active: state.session });
    const next = activeViewer();
    if (next === last) return;
    last = next;
    void outboxDurability.start();
  });
}
