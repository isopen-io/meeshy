import { lazy } from 'react';

import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { loadKernelCatalog } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { keepInKernel, kernelOffer } from '@/lib/kernel/kernel-offer';
import { openInChats } from '@/lib/kernel/kernel-open-chats';
import { fetchPiece } from '@/lib/media/save-piece';

import OwnMediaPanel, { type OwnMediaDeps, type OwnMediaPanelProps } from './composer-own-media-panel';
import { useCurrentKernelText } from './kernel/use-current-kernel-text';

const LazyKernelPage = lazy(async () => {
  const [{ default: Page }, { kernelSession }, { useKernelAccount }] = await Promise.all([import('./composer-kernel-page'), import('@/lib/kernel/kernel'), import('./kernel/use-kernel-account')]);
  return {
    default: function AccountKernelPage(props: Omit<Parameters<typeof Page>[0], 'session' | 'names' | 'sendPasswordLink'>) {
      const { names, sendPasswordLink } = useKernelAccount();
      return <Page {...props} session={kernelSession} names={names} sendPasswordLink={sendPasswordLink} />;
    },
  };
});

const deps: OwnMediaDeps = { client: appQueryClient, transport: apiDeps.transport, fetchPiece, kernel: { ...kernelOffer, keep: (asked) => keepInKernel(asked).catch(() => undefined), openConversation: openInChats, Page: LazyKernelPage } };

export const prepareOwnMedia = (): Promise<unknown> => loadKernelCatalog(currentInterfaceLanguage());

/** Le panneau « Meeshy » du compte ouvert : ses lectures, son Kernel, et ses phrases dans la langue du moment. */
export default function AccountOwnMedia(props: Omit<OwnMediaPanelProps, 'deps' | 'text'>) {
  return <OwnMediaPanel {...props} deps={deps} text={useCurrentKernelText()} />;
}
