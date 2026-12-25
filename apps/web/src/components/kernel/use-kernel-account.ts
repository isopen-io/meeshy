import { useMemo } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { sendKernelPasswordLink } from '@/lib/api/kernel-destroy';
import { sessionIdentityKey, sessionStore } from '@/lib/api/session';

const sendPasswordLink = async (): Promise<boolean> => (await sendKernelPasswordLink(apiDeps)).ok;

/** Ce que le Kernel demande au compte : qui il est, les noms qu'un code ne peut contenir, et le lien d'un mot de passe. */
export function useKernelAccount() {
  const session = useStore(sessionStore, (state) => state.session);
  const user = session.status === 'authenticated' ? session.user : null;
  const names = useMemo(() => [user?.username ?? '', user?.displayName ?? ''], [user?.username, user?.displayName]);
  return { account: sessionIdentityKey(session), names, sendPasswordLink };
}
