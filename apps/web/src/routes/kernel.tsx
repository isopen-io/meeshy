import { useMemo } from 'react';
import { useStore } from 'zustand/react';

import { KernelScreen } from '@/components/kernel/kernel-screen';
import { apiDeps } from '@/lib/api/deps';
import { sendKernelPasswordLink } from '@/lib/api/kernel-destroy';
import { sessionIdentityKey, sessionStore } from '@/lib/api/session';
import { kernelTextOf } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { kernelSession } from '@/lib/kernel/kernel';
import { href, navigate } from '@/routes/route-table';

const sendPasswordLink = async (): Promise<boolean> => (await sendKernelPasswordLink(apiDeps)).ok;

/** `/kernel` (#21489) — le coffre chiffré ouvert par un code. Rien de ce qu'il montre ne quitte la mémoire de l'onglet. */
export default function KernelPage() {
  const session = useStore(sessionStore, (state) => state.session);
  const user = session.status === 'authenticated' ? session.user : null;
  const names = useMemo(() => [user?.username ?? '', user?.displayName ?? ''], [user?.username, user?.displayName]);
  const text = kernelTextOf(currentInterfaceLanguage());
  return <KernelScreen session={kernelSession} account={sessionIdentityKey(session)} text={text} names={names} sendPasswordLink={sendPasswordLink} onLeave={() => navigate(href('settings'))} />;
}
